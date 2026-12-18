import { safeErrorText } from '../../../common/prisma-log-safe';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { computeMssSignature } from '../mss/mss-signer';
import { buildPartnerB2cOrderBody, type PartnerOrderSource } from './chodeli-partner-order.body';
import { readChodeliPartnerOrderEnv, type ChodeliPartnerOrderEnv } from './chodeli-partner-order.config';

export const CHODELI_PARTNER_ORDER_ENV_READER = Symbol('CHODELI_PARTNER_ORDER_ENV_READER');
export const CHODELI_PARTNER_ORDER_FETCH = Symbol('CHODELI_PARTNER_ORDER_FETCH');
export const PARTNER_B2C_CANCEL_SCHEMA = 'partner_b2c.cancel.v1';
export const PARTNER_B2C_KEY_ID = 'b2c-1';
const KEY_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
/** Mã khoá gửi ở header; đặt `PARTNER_B2C_ORDER_WEBHOOK_KEY_ID` khi xoay khoá (b2c-2…). */
export const partnerKeyId = (env: NodeJS.ProcessEnv = process.env): string => (KEY_ID_RE.test(env.PARTNER_B2C_ORDER_WEBHOOK_KEY_ID?.trim() ?? '') ? env.PARTNER_B2C_ORDER_WEBHOOK_KEY_ID!.trim() : PARTNER_B2C_KEY_ID);
export const CHODELI_PARTNER_ORDER_TIMEOUT_MS = 10_000;
/** Sau một lần tạo lỗi tạm (ERP có thể vẫn đang ghi đơn), lệnh huỷ chờ chừng này trước khi hỏi ERP. */
export const CHODELI_PARTNER_ORDER_INFLIGHT_GRACE_MS = 5 * 60_000;
/** ERP chắc chắn chưa tạo đơn: 400/403/404/422 và 3xx, hoặc quá giờ chốt. 409 conflict_payload nghĩa là ERP ĐÃ có đơn nên không nằm trong đây. */
export const isDefiniteNotCreated = (message: string): boolean => /^chodeli_http_(400|403|404|422|3\d\d)(_|$)/.test(message) || /^chodeli_http_409_past_cutoff$/.test(message);

export type ChodeliPartnerOrderOutcome = 'sent' | 'not_found' | 'nothing_to_send' | 'cancelled_before_send' | 'nothing_to_cancel' | 'cancel_unknown_ref' | 'erp_already_cancelled';
type PostResult = { status: number; reason: string | null };
type ResponseLike = { status: number; text?: () => Promise<string>; body?: { getReader?: () => { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<unknown> } } | null };
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; redirect: 'manual'; signal: AbortSignal }) => Promise<ResponseLike>;
/** Thân trả lời hợp đồng mục A chỉ vài trăm byte. Quá trần này thì bỏ không đọc tiếp: ERP hỏng không được bơm dữ liệu vào bộ nhớ API trong 10 giây chờ. */
export const CHODELI_PARTNER_ORDER_MAX_RESPONSE_BYTES = 64 * 1024;

/** Thân trả lời, tối đa `CHODELI_PARTNER_ORDER_MAX_RESPONSE_BYTES`; quá trần hoặc không đọc được thì chuỗi rỗng (mã lỗi ngắn coi như không có). */
async function cappedText(res: ResponseLike): Promise<string> {
  try {
    const reader = res.body?.getReader?.();
    if (!reader) return ((await res.text?.()) ?? '').slice(0, CHODELI_PARTNER_ORDER_MAX_RESPONSE_BYTES);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      size += value.byteLength;
      if (size > CHODELI_PARTNER_ORDER_MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        return '';
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch {
    return '';
  }
}

/** Mã HTTP đáng thử lại: lỗi máy chủ, hết hạn, quá tần suất, 401 (có thể lệch giờ máy; hợp đồng mục A). Các 4xx còn lại là ERP từ chối dứt khoát. */
export const isRetryableStatus = (status: number): boolean => status >= 500 || status === 401 || status === 408 || status === 425 || status === 429;

/** Số cảnh báo ERP kèm trong 201 (`warnings[]`, vd price_mismatch): đơn vẫn được tạo, nhân viên ERP kiểm giá. Chỉ đếm, không ghi nội dung. */
function warningCountIn(text: string): number {
  try {
    const parsed: unknown = JSON.parse(text);
    const w = parsed && typeof parsed === 'object' ? (parsed as { warnings?: unknown }).warnings : null;
    return Array.isArray(w) ? w.length : 0;
  } catch {
    return 0;
  }
}

/** `status` ngắn ERP trả trong thân 2xx (`cancelled`, `already_cancelled`...); chỉ nhận dạng mã. */
function statusIn(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    const v = parsed && typeof parsed === 'object' ? (parsed as { status?: unknown }).status : null;
    return typeof v === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Mã lỗi ngắn ERP trả (`{"error":"price_mismatch"}`); chỉ nhận chuỗi dạng mã, không nhận văn bản tự do (không để lọt SĐT/địa chỉ vào log). */
async function reasonOf(res: ResponseLike): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await cappedText(res));
    const e = parsed && typeof parsed === 'object' ? (parsed as { error?: unknown }).error : null;
    return typeof e === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(e) ? e : null;
  } catch {
    return null;
  }
}

/**
 * Gửi một đơn sang ERP "Đối tác B2C" (hợp đồng waves/queue/hop-dong-tich-hop-17-12.md mục A): `POST <URL>` thân JSON, ký HMAC-SHA256
 * (`X-Partner-Key-Id`, `X-Partner-Timestamp`, `X-Partner-Signature: v1=<hex của "<ts>.<thân>">`) và `Idempotency-Key: <mã đơn>` để ERP bỏ qua lần gửi lặp. Mỗi lần thử ký lại với giờ mới. Lỗi tạm thì ném để BullMQ thử lại, lỗi dứt khoát
 * (`UnrecoverableError`) thì dừng. Mọi lần thử ghi một dòng log (không ghi thân, không ghi SĐT).
 */
@Injectable()
export class ChodeliPartnerOrderSender {
  private readonly logger = new Logger(ChodeliPartnerOrderSender.name);
  private readonly readEnv: () => ChodeliPartnerOrderEnv;
  private readonly doFetch: FetchLike;

  /** Mọi lỗi DB khi ghi trạng thái đẩy đơn thành lỗi tạm `chodeli_db`: job thử lại, bộ quét nhặt lại từ DB, không để lỗi Prisma lạ làm job hỏng im lặng. */
  private readonly store: PrismaService['partnerOrderPush'];

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(CHODELI_PARTNER_ORDER_ENV_READER) readEnv?: () => ChodeliPartnerOrderEnv,
    @Optional() @Inject(CHODELI_PARTNER_ORDER_FETCH) doFetch?: FetchLike,
  ) {
    this.store = new Proxy(this.prisma.partnerOrderPush, {
      get: (target, prop, receiver) => {
        const v = Reflect.get(target, prop, receiver) as unknown;
        if (typeof v !== 'function') return v;
        return (...args: unknown[]) =>
          (v as (...a: unknown[]) => Promise<unknown>).apply(target, args).catch((err: unknown) => {
            this.logger.error(`Chợ Deli: ghi/đọc bảng trạng thái đẩy đơn lỗi (${safeErrorText(err)}).`);
            throw new Error('chodeli_db');
          });
      },
    });
    this.readEnv = readEnv ?? (() => readChodeliPartnerOrderEnv());
    this.doFetch = doFetch ?? ((url, init) => fetch(url, init));
  }

  async deliver(code: string, attempt = 1): Promise<ChodeliPartnerOrderOutcome> {
    const env = this.readEnv();
    if (!env.active || !env.url || !env.secret) {
      // Ném để job thử lại sau khi bật cờ lại: hoàn tất job ở đây sẽ giữ jobId và đơn không bao giờ được xếp lại.
      this.logger.warn(`Chợ Deli ${code}: cầu đang tắt hoặc thiếu cấu hình, thử lại sau.`);
      throw new Error('chodeli_disabled');
    }
    const order = await this.load(code);
    if (!order) {
      this.logger.warn(`Chợ Deli ${code}: không tìm thấy đơn.`);
      return 'not_found';
    }
    const body = buildPartnerB2cOrderBody(order);
    if (!body) {
      this.logger.warn(`Chợ Deli ${code}: không có dòng Chợ Deli hoặc mã đơn không gửi được, bỏ qua.`);
      return 'nothing_to_send';
    }

    const row = await this.store.findUnique({ where: { orderCode: code } });
    if (row?.pushState === 'CONFIRMED') return 'sent';
    // Đơn đã huỷ (hoặc ý định huỷ đã ghi bền): không gửi lệnh tạo nữa. Nếu lần trước đã thử mà chưa rõ, lệnh huỷ theo mã đơn lo phần còn lại.
    if (order.status === 'CANCELLED' || row?.cancelRequestedAt) {
      if (row && order.status === 'CANCELLED' && !row.cancelRequestedAt) await this.store.update({ where: { orderCode: code }, data: { cancelRequestedAt: new Date() } });
      this.logger.warn(`Chợ Deli ${code}: đơn đã huỷ trước khi gửi xong, không gửi lệnh tạo.`);
      return 'cancelled_before_send';
    }

    // Ghi bền TRƯỚC khi POST và nhận lượt có điều kiện (chưa CONFIRMED, chưa có ý định huỷ): huỷ ghi xen giữa thì không POST, từ đây "chưa rõ" khác "chưa từng gửi".
    const holdUntil = new Date(Date.now() + CHODELI_PARTNER_ORDER_TIMEOUT_MS + 5_000);
    await this.store.upsert({ where: { orderCode: code }, create: { orderCode: code, pushState: 'UNKNOWN' }, update: {} });
    const claimed = await this.store.updateMany({
      where: { orderCode: code, cancelRequestedAt: null, pushState: { not: 'CONFIRMED' } },
      data: { pushState: 'UNKNOWN', pushAttempts: { increment: 1 }, pushInFlightUntil: holdUntil },
    });
    if (claimed.count === 0) {
      const now = await this.store.findUnique({ where: { orderCode: code } });
      return now?.pushState === 'CONFIRMED' ? 'sent' : 'cancelled_before_send';
    }
    try {
      await this.post(env, '', code, code, JSON.stringify(body), attempt);
    } catch (err) {
      // Hợp đồng v1.3: ERP đã giữ mốc huỷ của mã đơn này (lệnh huỷ tới trước) nên từ chối tạo bằng 409 already_cancelled: xong, không báo lỗi.
      if (err instanceof UnrecoverableError && err.message === 'chodeli_http_409_already_cancelled') {
        await this.store.update({ where: { orderCode: code }, data: { pushState: 'REJECTED', pushInFlightUntil: null, cancelConfirmedAt: new Date(), cancelResult: 'already_cancelled' } });
        // ERP nói đã huỷ mà đơn Tubu còn sống (ERP lỗi hoặc nhân viên ERP huỷ tay): không được im lặng, báo Admin qua lỗi dứt khoát.
        const fresh = await this.store.findUnique({ where: { orderCode: code } });
        if (!fresh?.cancelRequestedAt) throw new UnrecoverableError('chodeli_http_409_already_cancelled_live_order');
        this.logger.warn(`Chợ Deli ${code}: ERP đã có mốc huỷ cho đơn này, không tạo (xong).`);
        return 'erp_already_cancelled';
      }
      // Chắc chắn chưa tạo (4xx dứt khoát) thì REJECTED. Còn lại (timeout, mạng, 5xx, 409 conflict_payload) vẫn UNKNOWN và giữ mốc "đang bay" thêm vài phút: ERP chậm có thể còn đang ghi đơn.
      // Lần trước đã "chưa rõ" thì một lần từ chối dứt khoát KHÔNG xoá được nghi vấn ERP đã tạo từ lần trước: giữ UNKNOWN.
      const earlierUnknown = row?.pushState === 'UNKNOWN' && row.pushAttempts > 0;
      const definite = err instanceof UnrecoverableError && isDefiniteNotCreated(err.message) && !earlierUnknown;
      await this.prisma.partnerOrderPush
        .update({ where: { orderCode: code }, data: definite ? { pushState: 'REJECTED', pushInFlightUntil: null } : { pushInFlightUntil: new Date(Date.now() + CHODELI_PARTNER_ORDER_INFLIGHT_GRACE_MS) } })
        .catch(() => undefined);
      throw err;
    }
    await this.store.update({ where: { orderCode: code }, data: { pushState: 'CONFIRMED', pushConfirmedAt: new Date(), pushInFlightUntil: null } });
    return 'sent';
  }

  /**
   * Báo ERP huỷ đơn theo mã đơn (hợp đồng v1.2 mục A.2), idempotent (`Idempotency-Key: cancel:<mã>`). Chỉ gửi khi DB nói đã thử gửi lệnh tạo (CONFIRMED hoặc UNKNOWN: lần timeout có thể ERP đã tạo).
   * 200 cancelled/already_cancelled và 404 unknown_ref (ERP không có đơn, v1.3: ERP giữ mốc huỷ) đều là xong và được ghi vào DB; 409 too_late dừng và báo Admin. Lệnh tạo còn đang bay thì chờ (lỗi tạm) để không tới ERP trước lệnh tạo.
   */
  async deliverCancel(code: string, attempt = 1): Promise<ChodeliPartnerOrderOutcome> {
    const env = this.readEnv();
    if (!env.active || !env.url || !env.secret) {
      this.logger.warn(`Chợ Deli ${code}: cầu đang tắt hoặc thiếu cấu hình, thử lại sau.`);
      throw new Error('chodeli_disabled');
    }
    const row = await this.store.findUnique({ where: { orderCode: code } });
    if (!row || row.pushState === 'REJECTED') {
      this.logger.log(`Chợ Deli ${code}: ERP chưa từng nhận đơn, không cần huỷ.`);
      return 'nothing_to_cancel';
    }
    if (row.cancelConfirmedAt) return 'sent';
    if (row.pushInFlightUntil && row.pushInFlightUntil.getTime() > Date.now()) throw new Error('chodeli_inflight');
    let res: PostResult;
    try {
      res = await this.post(env, '/cancel', code, `cancel:${code}`, JSON.stringify({ schema: PARTNER_B2C_CANCEL_SCHEMA, external_ref: code, reason: 'cancelled' }), attempt, true);
    } catch (err) {
      // ERP từ chối dứt khoát lệnh huỷ (vd 409 too_late): ghi kết quả để bộ quét không báo lại mãi nhưng KHÔNG đóng dấu xong: Admin sửa nguyên nhân rồi bấm thử lại thì lệnh huỷ vẫn đi được.
      if (err instanceof UnrecoverableError) {
        await this.store.update({ where: { orderCode: code }, data: { cancelResult: err.message.startsWith('chodeli_http_409_too_late') ? 'too_late' : 'rejected' } }).catch(() => undefined);
      }
      throw err;
    }
    const unknownRef = res.status === 404;
    // ERP từng trả 201 cho đơn này mà nay nói không có: bất thường, không ghi "xong".
    if (unknownRef && row.pushState === 'CONFIRMED') throw new UnrecoverableError('chodeli_http_404_unknown_ref_after_confirmed');
    // v1.3: ERP lưu mốc huỷ khi nhận lệnh huỷ cho đơn chưa có và từ chối tạo sau đó (409 already_cancelled), nên 404 unknown_ref là xong.
    if (unknownRef) this.logger.warn(`Chợ Deli ${code}: ERP chưa có đơn này (unknown_ref), ERP giữ mốc huỷ, ghi nhận huỷ xong.`);
    await this.store.update({
      where: { orderCode: code },
      data: { cancelConfirmedAt: new Date(), cancelResult: unknownRef ? 'unknown_ref' : res.reason === 'already_cancelled' ? 'already_cancelled' : 'cancelled', ...(row.cancelRequestedAt ? {} : { cancelRequestedAt: new Date() }) },
    });
    return unknownRef ? 'cancel_unknown_ref' : 'sent';
  }

  private async post(env: ChodeliPartnerOrderEnv, suffix: string, code: string, idempotencyKey: string, raw: string, attempt: number, acceptNotFound = false): Promise<PostResult> {
    const url = suffix ? `${env.url!.replace(/\/+$/, '')}${suffix}` : env.url!;
    const ts = Math.floor(Date.now() / 1000);
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHODELI_PARTNER_ORDER_TIMEOUT_MS);
    try {
      const res = await this.doFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey, 'X-Partner-Key-Id': partnerKeyId(), 'X-Partner-Timestamp': String(ts), 'X-Partner-Signature': computeMssSignature(env.secret!, ts, raw) },
        body: raw,
        redirect: 'manual',
        signal: controller.signal,
      });
      const ms = Date.now() - started;
      const op = suffix ? 'huỷ' : 'gửi';
      if (res.status >= 200 && res.status < 300) {
        const bodyText = await cappedText(res);
        const warnings = warningCountIn(bodyText);
        const okStatus = statusIn(bodyText);
        this.logger.log(`Chợ Deli ${code}: đã ${op} (HTTP ${res.status}, ${ms} ms, lần ${attempt}${warnings > 0 ? `, ERP cảnh báo ${warnings} dòng lệch giá cần nhân viên kiểm` : ''}).`);
        return { status: res.status, reason: okStatus };
      }
      // Thân phản hồi chỉ đọc được một lần: đọc mã lỗi một chỗ rồi dùng lại.
      const earlyReason = acceptNotFound && res.status === 404 ? await reasonOf(res) : undefined;
      if (earlyReason === 'unknown_ref') return { status: 404, reason: 'unknown_ref' };
      if (res.status >= 300 && res.status < 400) {
        this.logger.error(`Chợ Deli ${code}: ERP chuyển hướng HTTP ${res.status}, dừng (không theo chuyển hướng), cần xử lý tay.`);
        throw new UnrecoverableError(`chodeli_http_${res.status}`);
      }
      if (isRetryableStatus(res.status)) {
        this.logger.warn(`Chợ Deli ${code}: HTTP ${res.status} (${ms} ms, lần ${attempt}), sẽ thử lại.`);
        throw new Error(`chodeli_http_${res.status}`);
      }
      const reason = earlyReason !== undefined ? earlyReason : await reasonOf(res);
      // 409 already_cancelled của lệnh tạo là kết quả bình thường của v1.3 (ERP giữ mốc huỷ), không phải lỗi.
      if (!acceptNotFound && res.status === 409 && reason === 'already_cancelled') {
        this.logger.log(`Chợ Deli ${code}: ERP trả 409 already_cancelled (mốc huỷ v1.3), coi là xong.`);
        throw new UnrecoverableError('chodeli_http_409_already_cancelled');
      }
      this.logger.error(`Chợ Deli ${code}: ERP từ chối HTTP ${res.status}${reason ? ` ${reason}` : ''} (lần ${attempt}), dừng, cần xử lý tay.`);
      throw new UnrecoverableError(`chodeli_http_${res.status}${reason ? `_${reason}` : ''}`);
    } catch (err) {
      if (err instanceof UnrecoverableError || (err instanceof Error && err.message.startsWith('chodeli_http_'))) throw err;
      const reason = err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network';
      this.logger.warn(`Chợ Deli ${code}: lỗi ${reason} (lần ${attempt}), sẽ thử lại.`);
      throw new Error(`chodeli_${reason}`);
    } finally {
      clearTimeout(timer);
    }
  }


  private async load(code: string): Promise<PartnerOrderSource | null> {
    try {
      return await this.loadRaw(code);
    } catch (err) {
      if (err instanceof UnrecoverableError) throw err;
      this.logger.error(`Chợ Deli ${code}: đọc đơn lỗi (${safeErrorText(err)}).`);
      throw new Error('chodeli_db');
    }
  }

  private async loadRaw(code: string): Promise<PartnerOrderSource | null> {
    const o = await this.prisma.order.findUnique({
      where: { code },
      select: {
        code: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        subtotal: true,
        discount: true,
        shippingFee: true,
        total: true,
        createdAt: true,
        note: true,
        shippingAddress: true,
        guestPhone: true,
        user: { select: { fullName: true, phone: true } },
        items: { select: { variationId: true, productName: true, variationName: true, unitPrice: true, quantity: true, total: true } },
      },
    });
    if (!o) return null;
    const variations = await this.prisma.variation.findMany({ where: { id: { in: o.items.map((i) => i.variationId) } }, select: { id: true, sku: true } });
    const skuOf = new Map(variations.map((v) => [v.id, v.sku]));
    return { ...o, items: o.items.map(({ variationId, ...i }) => ({ ...i, sku: skuOf.get(variationId) ?? '' })) };
  }
}
