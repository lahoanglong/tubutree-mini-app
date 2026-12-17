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

export type ChodeliPartnerOrderOutcome = 'sent' | 'not_found' | 'nothing_to_send' | 'cancelled_before_send' | 'nothing_to_cancel' | 'cancel_unknown_ref';
type PostResult = { status: number; reason: string | null };
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; redirect: 'manual'; signal: AbortSignal }) => Promise<{ status: number; text?: () => Promise<string> }>;

/** Mã HTTP đáng thử lại: lỗi máy chủ, hết hạn, quá tần suất, 401 (có thể lệch giờ máy; hợp đồng mục A). Các 4xx còn lại là ERP từ chối dứt khoát. */
export const isRetryableStatus = (status: number): boolean => status >= 500 || status === 401 || status === 408 || status === 425 || status === 429;

/** Số cảnh báo ERP kèm trong 201 (`warnings[]`, vd price_mismatch): đơn vẫn được tạo, nhân viên ERP kiểm giá. Chỉ đếm, không ghi nội dung. */
async function warningCountOf(res: { text?: () => Promise<string> }): Promise<number> {
  try {
    const parsed: unknown = JSON.parse((await res.text?.()) ?? '');
    const w = parsed && typeof parsed === 'object' ? (parsed as { warnings?: unknown }).warnings : null;
    return Array.isArray(w) ? w.length : 0;
  } catch {
    return 0;
  }
}

/** Mã lỗi ngắn ERP trả (`{"error":"price_mismatch"}`); chỉ nhận chuỗi dạng mã, không nhận văn bản tự do (không để lọt SĐT/địa chỉ vào log). */
async function reasonOf(res: { text?: () => Promise<string> }): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse((await res.text?.()) ?? '');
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

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(CHODELI_PARTNER_ORDER_ENV_READER) readEnv?: () => ChodeliPartnerOrderEnv,
    @Optional() @Inject(CHODELI_PARTNER_ORDER_FETCH) doFetch?: FetchLike,
  ) {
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

    const row = await this.prisma.partnerOrderPush.findUnique({ where: { orderCode: code } });
    if (row?.pushState === 'CONFIRMED') return 'sent';
    // Đơn đã huỷ (hoặc ý định huỷ đã ghi bền): không gửi lệnh tạo nữa. Nếu lần trước đã thử mà chưa rõ, lệnh huỷ theo mã đơn lo phần còn lại.
    if (order.status === 'CANCELLED' || row?.cancelRequestedAt) {
      if (row && order.status === 'CANCELLED' && !row.cancelRequestedAt) await this.prisma.partnerOrderPush.update({ where: { orderCode: code }, data: { cancelRequestedAt: new Date() } });
      this.logger.warn(`Chợ Deli ${code}: đơn đã huỷ trước khi gửi xong, không gửi lệnh tạo.`);
      return 'cancelled_before_send';
    }

    // Ghi bền TRƯỚC khi POST: từ đây "chưa rõ" (ERP có thể đã tạo) khác với "chưa từng gửi".
    await this.prisma.partnerOrderPush.upsert({
      where: { orderCode: code },
      create: { orderCode: code, pushState: 'UNKNOWN', pushAttempts: 1, pushInFlightUntil: new Date(Date.now() + CHODELI_PARTNER_ORDER_TIMEOUT_MS + 5_000) },
      update: { pushAttempts: { increment: 1 }, pushInFlightUntil: new Date(Date.now() + CHODELI_PARTNER_ORDER_TIMEOUT_MS + 5_000) },
    });
    try {
      await this.post(env, '', code, code, JSON.stringify(body), attempt);
    } catch (err) {
      // 4xx dứt khoát: ERP chắc chắn chưa tạo. Lỗi tạm (timeout, mạng, 5xx) giữ UNKNOWN.
      const definite = err instanceof UnrecoverableError;
      await this.prisma.partnerOrderPush.update({ where: { orderCode: code }, data: { pushInFlightUntil: null, ...(definite ? { pushState: 'REJECTED' } : {}) } }).catch(() => undefined);
      throw err;
    }
    await this.prisma.partnerOrderPush.update({ where: { orderCode: code }, data: { pushState: 'CONFIRMED', pushConfirmedAt: new Date(), pushInFlightUntil: null } });
    return 'sent';
  }

  /**
   * Báo ERP huỷ đơn theo mã đơn (hợp đồng v1.2 mục A.2), idempotent (`Idempotency-Key: cancel:<mã>`). Chỉ gửi khi DB nói đã thử gửi lệnh tạo (CONFIRMED hoặc UNKNOWN: lần timeout có thể ERP đã tạo).
   * 200 cancelled/already_cancelled và 404 unknown_ref (ERP không có đơn) đều là xong và được ghi vào DB; 409 too_late dừng và báo Admin. Lệnh tạo còn đang bay thì chờ (lỗi tạm) để không tới ERP trước lệnh tạo.
   */
  async deliverCancel(code: string, attempt = 1): Promise<ChodeliPartnerOrderOutcome> {
    const env = this.readEnv();
    if (!env.active || !env.url || !env.secret) {
      this.logger.warn(`Chợ Deli ${code}: cầu đang tắt hoặc thiếu cấu hình, thử lại sau.`);
      throw new Error('chodeli_disabled');
    }
    const row = await this.prisma.partnerOrderPush.findUnique({ where: { orderCode: code } });
    if (!row || row.pushState === 'REJECTED') {
      this.logger.log(`Chợ Deli ${code}: ERP chưa từng nhận đơn, không cần huỷ.`);
      return 'nothing_to_cancel';
    }
    if (row.cancelConfirmedAt) return 'sent';
    if (row.pushInFlightUntil && row.pushInFlightUntil.getTime() > Date.now()) throw new Error('chodeli_inflight');
    const res = await this.post(env, '/cancel', code, `cancel:${code}`, JSON.stringify({ schema: PARTNER_B2C_CANCEL_SCHEMA, external_ref: code, reason: 'cancelled' }), attempt, true);
    const unknownRef = res.status === 404;
    if (unknownRef) this.logger.warn(`Chợ Deli ${code}: ERP không có đơn này (unknown_ref), ghi nhận huỷ xong.`);
    await this.prisma.partnerOrderPush.update({ where: { orderCode: code }, data: { cancelConfirmedAt: new Date(), cancelResult: unknownRef ? 'unknown_ref' : 'cancelled', ...(row.cancelRequestedAt ? {} : { cancelRequestedAt: new Date() }) } });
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
        const warnings = await warningCountOf(res);
        this.logger.log(`Chợ Deli ${code}: đã ${op} (HTTP ${res.status}, ${ms} ms, lần ${attempt}${warnings > 0 ? `, ERP cảnh báo ${warnings} dòng lệch giá cần nhân viên kiểm` : ''}).`);
        return { status: res.status, reason: null };
      }
      if (acceptNotFound && res.status === 404) return { status: 404, reason: 'unknown_ref' };
      if (res.status >= 300 && res.status < 400) {
        this.logger.error(`Chợ Deli ${code}: ERP chuyển hướng HTTP ${res.status}, dừng (không theo chuyển hướng), cần xử lý tay.`);
        throw new UnrecoverableError(`chodeli_http_${res.status}`);
      }
      if (isRetryableStatus(res.status)) {
        this.logger.warn(`Chợ Deli ${code}: HTTP ${res.status} (${ms} ms, lần ${attempt}), sẽ thử lại.`);
        throw new Error(`chodeli_http_${res.status}`);
      }
      const reason = await reasonOf(res);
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
