import { safeErrorText } from '../../../common/prisma-log-safe';
import { createHmac } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { isChodeliMuaHoSku, isChodeliSku } from '@tubutree/shared-types';
import { legacyChodeliSuffix } from '../partner-catalog-sync/partner-sync.plan';
import { ChodeliPartnerOrderAlertService } from './chodeli-partner-order.alert.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { CHODELI_STOREFRONT_ID_KEY } from './chodeli-flags';
import {
  buildPartnerInboundOrderBody,
  type PartnerOrderSource,
} from './chodeli-partner-order.body';
import {
  chodeliPartnerOrderEnvProblem,
  readChodeliPartnerOrderEnv,
  type ChodeliPartnerOrderEnv,
} from './chodeli-partner-order.config';

export const CHODELI_PARTNER_ORDER_ENV_READER = Symbol('CHODELI_PARTNER_ORDER_ENV_READER');
export const CHODELI_PARTNER_ORDER_FETCH = Symbol('CHODELI_PARTNER_ORDER_FETCH');
/** Header chữ ký ERP đọc (`PARTNER_SIGNATURE_HEADER` trong src/lib/partner/auth.ts của ERP). */
export const PARTNER_SIGNATURE_HEADER = 'x-partner-signature';
export const CHODELI_PARTNER_ORDER_TIMEOUT_MS = 10_000;
/** Sau một lần tạo lỗi tạm (ERP có thể vẫn đang ghi đơn), việc huỷ chờ chừng này trước khi kết luận ERP đã có đơn hay chưa. */
export const CHODELI_PARTNER_ORDER_INFLIGHT_GRACE_MS = 5 * 60_000;
/** ERP chưa có lệnh huỷ qua API: đơn đã gửi mà bị huỷ thì Admin từ chối nháp đơn trên ERP. Lý do job hỏng mang mã này. */
export const CHODELI_CANCEL_MANUAL = 'chodeli_cancel_manual';

/**
 * ERP chắc chắn chưa ghi đơn: 400 (INVALID_JSON, VALIDATION kể cả ngày giao), 404 (BRANCH_NOT_FOUND hoặc sai route), 409 ITEM_UNAVAILABLE, 413 TOO_LARGE và 3xx.
 * 409 PAYLOAD_MISMATCH nghĩa là ERP ĐÃ có nháp mang mã đơn này nên không nằm trong đây.
 */
export const isDefiniteNotCreated = (message: string): boolean =>
  /^chodeli_http_(400|404|413|3\d\d)(_|$)/.test(message) ||
  message === 'chodeli_http_409_item_unavailable';

export type ChodeliPartnerOrderOutcome =
  | 'sent'
  | 'not_found'
  | 'nothing_to_send'
  | 'refused'
  | 'cancelled_before_send'
  | 'nothing_to_cancel';

/** Gian hàng nhận hàng Chợ Deli (`food.chodeli_storefront_id`); chưa đặt thì null và không đơn nào được đẩy. */
export async function readChodeliStorefrontId(
  prisma: Pick<PrismaService, 'systemConfig'>,
): Promise<string | null> {
  const row = await prisma.systemConfig.findUnique({
    where: { key: CHODELI_STOREFRONT_ID_KEY },
    select: { value: true },
  });
  const v = row?.value;
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}
type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    redirect: 'manual';
    signal: AbortSignal;
  },
) => Promise<ResponseLike>;
type ResponseLike = {
  status: number;
  text?: () => Promise<string>;
  body?: {
    getReader?: () => {
      read(): Promise<{ done: boolean; value?: Uint8Array }>;
      cancel(): Promise<unknown>;
    };
  } | null;
};
/** Thân trả lời hợp đồng mục A chỉ vài trăm byte. Quá trần này thì bỏ không đọc tiếp: ERP hỏng không được bơm dữ liệu vào bộ nhớ API trong 10 giây chờ. */
export const CHODELI_PARTNER_ORDER_MAX_RESPONSE_BYTES = 64 * 1024;

/** Thân trả lời, tối đa `CHODELI_PARTNER_ORDER_MAX_RESPONSE_BYTES`; quá trần hoặc không đọc được thì chuỗi rỗng (mã lỗi coi như không có). */
async function cappedText(res: ResponseLike): Promise<string> {
  try {
    const reader = res.body?.getReader?.();
    if (!reader)
      return ((await res.text?.()) ?? '').slice(0, CHODELI_PARTNER_ORDER_MAX_RESPONSE_BYTES);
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

/** Mã HTTP đáng thử lại: lỗi máy chủ, hết hạn, quá tần suất (ERP giới hạn 120 lần/phút/IP), 401 (khoá hai đầu đang đặt lệch). Các 4xx còn lại là ERP từ chối dứt khoát. */
export const isRetryableStatus = (status: number): boolean =>
  status >= 500 || status === 401 || status === 408 || status === 425 || status === 429;

/** "2 món (MH-a, MH-b)": số món và tối đa 3 mã ERP, không tên hàng hay dữ liệu khách. */
export const muaHoDetail = (lines: readonly { sku: string }[]): string =>
  `${lines.length} món (${lines
    .slice(0, 3)
    .map((i) => i.sku.replace(/^CDL-/, ''))
    .join(', ')}${lines.length > 3 ? '…' : ''})`;

/** `sha256=<hex HMAC-SHA256 của đúng byte thân gửi đi>`, khớp `signPartnerBody` của ERP. */
export const signPartnerInboundBody = (secret: string, rawBody: string): string =>
  `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;

function parse(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Mã lỗi ERP trả ở trường `code` (`ITEM_UNAVAILABLE`...), đổi về chữ thường; chỉ nhận chuỗi dạng mã, không nhận văn bản tự do (không để lọt SĐT/địa chỉ vào log). */
async function reasonOf(res: ResponseLike): Promise<string | null> {
  const code = parse(await cappedText(res))?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,39}$/.test(code)
    ? code.toLowerCase()
    : null;
}

/**
 * Gửi một đơn sang route có sẵn của ERP `POST /api/partner/orders/inbound` (hợp đồng waves/queue/hop-dong-tich-hop-17-12.md mục A, v2.0): thân JSON khuôn
 * `PartnerInboundOrderSchema`, ký `x-partner-signature: sha256=<HMAC thân>` bằng khoá chung. ERP chống gửi lặp theo `externalOrderId` (201 lần đầu, 200 `duplicate` các lần sau).
 * Lỗi tạm thì ném để BullMQ thử lại, lỗi dứt khoát (`UnrecoverableError`) thì dừng. Mọi lần thử ghi một dòng log (không ghi thân, không ghi SĐT).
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
    @Optional() private readonly alerts?: ChodeliPartnerOrderAlertService,
  ) {
    this.store = new Proxy(this.prisma.partnerOrderPush, {
      get: (target, prop, receiver) => {
        const v = Reflect.get(target, prop, receiver) as unknown;
        if (typeof v !== 'function') return v;
        return (...args: unknown[]) =>
          (v as (...a: unknown[]) => Promise<unknown>).apply(target, args).catch((err: unknown) => {
            this.logger.error(
              `Chợ Deli: ghi/đọc bảng trạng thái đẩy đơn lỗi (${safeErrorText(err)}).`,
            );
            throw new Error('chodeli_db');
          });
      },
    });
    this.readEnv = readEnv ?? (() => readChodeliPartnerOrderEnv());
    this.doFetch = doFetch ?? ((url, init) => fetch(url, init));
  }

  async deliver(code: string, attempt = 1): Promise<ChodeliPartnerOrderOutcome> {
    const order = await this.load(code);
    if (!order) {
      this.logger.warn(`Chợ Deli ${code}: không tìm thấy đơn.`);
      return 'not_found';
    }
    // Mua hộ không đi qua route ERP (hợp đồng v2.0): báo admin để KAM đặt tay, kể cả khi đơn chỉ có Mua hộ và không có gì để gửi. Một lần mỗi đơn.
    // Đứng trước chốt cờ cầu cho job đã xếp lúc cầu còn chạy mà tới lượt khi cầu đã tắt. Cầu không chạy thì không có job mới: đơn mới do lượt
    // báo Mua hộ của bộ quét (`muaHoOnlyPass`) báo.
    const muaHo = order.items.filter((i) => isChodeliMuaHoSku(i.sku));
    if (muaHo.length > 0 && order.status !== 'CANCELLED' && this.alerts)
      await this.alerts.alert(code, 'muaho_manual', muaHoDetail(muaHo));
    const env = this.readEnv();
    if (!env.active || !env.url || !env.secret) {
      // Ném để job thử lại sau khi bật cờ lại: hoàn tất job ở đây sẽ giữ jobId và đơn không bao giờ được xếp lại.
      const problem = chodeliPartnerOrderEnvProblem(env);
      this.logger.warn(
        `Chợ Deli ${code}: cầu đang tắt hoặc thiếu cấu hình${problem ? ` (${problem})` : ''}, thử lại sau.`,
      );
      throw new Error('chodeli_disabled');
    }
    if (!(await this.ofChodeliStorefront(order))) {
      this.logger.warn(`Chợ Deli ${code}: không phải đơn của gian hàng Chợ Deli, không gửi.`);
      return 'nothing_to_send';
    }
    const foreign = order.items.filter((i) => !isChodeliSku(i.sku)).length;
    if (foreign > 0 && order.status !== 'CANCELLED') return this.refuseMixed(code, foreign);
    const body = buildPartnerInboundOrderBody(order);
    if (!body) {
      this.logger.warn(
        `Chợ Deli ${code}: không có dòng Chợ Deli hoặc mã đơn không gửi được, bỏ qua.`,
      );
      return 'nothing_to_send';
    }

    const row = await this.store.findUnique({ where: { orderCode: code } });
    if (row?.pushState === 'CONFIRMED') return 'sent';
    // Đơn đã huỷ (hoặc ý định huỷ đã ghi bền): không gửi lệnh tạo nữa. Nếu lần trước đã thử mà chưa rõ, bước huỷ báo Admin từ chối nháp trên ERP.
    if (order.status === 'CANCELLED' || row?.cancelRequestedAt) {
      if (row && order.status === 'CANCELLED' && !row.cancelRequestedAt)
        await this.store.update({
          where: { orderCode: code },
          data: { cancelRequestedAt: new Date() },
        });
      this.logger.warn(`Chợ Deli ${code}: đơn đã huỷ trước khi gửi xong, không gửi lệnh tạo.`);
      return 'cancelled_before_send';
    }

    // Mã rút 8 ký tự: ERP chắc chắn từ chối cả đơn. Job hỏng để đơn nằm trong danh sách bị từ chối và thử lại được sau khi đổi mã.
    const shortCodes = order.items.filter((i) => legacyChodeliSuffix(i.sku) !== null);
    if (shortCodes.length > 0) {
      await this.store.upsert({
        where: { orderCode: code },
        create: { orderCode: code, pushState: 'REJECTED' },
        update: {},
      });
      this.logger.error(`Chợ Deli ${code}: chưa gửi, còn mã rút: ${muaHoDetail(shortCodes)}.`);
      throw new UnrecoverableError('chodeli_short_code');
    }

    // Ghi bền TRƯỚC khi POST và nhận lượt có điều kiện (chưa CONFIRMED, chưa có ý định huỷ): huỷ ghi xen giữa thì không POST, từ đây "chưa rõ" khác "chưa từng gửi".
    const holdUntil = new Date(Date.now() + CHODELI_PARTNER_ORDER_TIMEOUT_MS + 5_000);
    await this.store.upsert({
      where: { orderCode: code },
      create: { orderCode: code, pushState: 'UNKNOWN' },
      update: {},
    });
    const claimed = await this.store.updateMany({
      where: { orderCode: code, cancelRequestedAt: null, pushState: { not: 'CONFIRMED' } },
      data: { pushState: 'UNKNOWN', pushAttempts: { increment: 1 }, pushInFlightUntil: holdUntil },
    });
    if (claimed.count === 0) {
      const now = await this.store.findUnique({ where: { orderCode: code } });
      return now?.pushState === 'CONFIRMED' ? 'sent' : 'cancelled_before_send';
    }
    const soldTotal = order.items
      .filter((i) => isChodeliSku(i.sku) && !isChodeliMuaHoSku(i.sku))
      .reduce((n, i) => n + i.total, 0);
    try {
      await this.post(env, code, JSON.stringify(body), attempt, soldTotal);
    } catch (err) {
      // Chắc chắn chưa tạo (4xx dứt khoát) thì REJECTED. Còn lại (timeout, mạng, 5xx, 409 payload_mismatch) vẫn UNKNOWN và giữ mốc "đang bay" thêm vài phút: ERP chậm có thể còn đang ghi đơn.
      // Lần trước đã "chưa rõ" thì một lần từ chối dứt khoát KHÔNG xoá được nghi vấn ERP đã tạo từ lần trước: giữ UNKNOWN.
      const earlierUnknown = row?.pushState === 'UNKNOWN' && row.pushAttempts > 0;
      const definite =
        err instanceof UnrecoverableError && isDefiniteNotCreated(err.message) && !earlierUnknown;
      await this.prisma.partnerOrderPush
        .update({
          where: { orderCode: code },
          data: definite
            ? { pushState: 'REJECTED', pushInFlightUntil: null }
            : { pushInFlightUntil: new Date(Date.now() + CHODELI_PARTNER_ORDER_INFLIGHT_GRACE_MS) },
        })
        .catch(() => undefined);
      throw err;
    }
    await this.store.update({
      where: { orderCode: code },
      data: { pushState: 'CONFIRMED', pushConfirmedAt: new Date(), pushInFlightUntil: null },
    });
    return 'sent';
  }

  /**
   * Đơn đã thử gửi (CONFIRMED, hoặc UNKNOWN: lần timeout có thể ERP đã tạo) rồi bị huỷ. Route ERP có sẵn không có lệnh huỷ (chủ chốt 18/12 13:42: không thêm route bên ERP),
   * nên KHÔNG gọi ra ngoài: ghi bền ý định huỷ và kết quả `manual`, rồi dừng bằng lỗi dứt khoát để Admin được báo ngay và từ chối nháp đơn này trên ERP (nháp ERP ở trạng thái
   * PENDING, KAM duyệt tay). Admin bấm "Đã kiểm tay" sau khi xử lý. Lệnh tạo còn đang bay thì chờ (lỗi tạm) để biết ERP có nhận hay không.
   */
  async deliverCancel(code: string): Promise<ChodeliPartnerOrderOutcome> {
    const env = this.readEnv();
    if (!env.active) {
      this.logger.warn(`Chợ Deli ${code}: cầu đang tắt hoặc thiếu cấu hình, thử lại sau.`);
      throw new Error('chodeli_disabled');
    }
    const row = await this.store.findUnique({ where: { orderCode: code } });
    // pushAttempts = 0: dòng đã tạo nhưng chưa nhận được lượt POST (huỷ chen giữa, lỗi DB), ERP chưa từng nghe về đơn này.
    if (!row || row.pushState === 'REJECTED' || row.pushAttempts === 0) {
      this.logger.log(`Chợ Deli ${code}: ERP chưa từng nhận đơn, không cần huỷ.`);
      return 'nothing_to_cancel';
    }
    if (row.cancelConfirmedAt) return 'sent';
    if (row.pushInFlightUntil && row.pushInFlightUntil.getTime() > Date.now())
      throw new Error('chodeli_inflight');
    await this.store.update({
      where: { orderCode: code },
      data: {
        cancelResult: 'manual',
        ...(row.cancelRequestedAt ? {} : { cancelRequestedAt: new Date() }),
      },
    });
    this.logger.warn(
      `Chợ Deli ${code}: đơn đã gửi ERP rồi bị huỷ, ERP chưa có lệnh huỷ qua API: cần từ chối nháp đơn trên ERP.`,
    );
    throw new UnrecoverableError(CHODELI_CANCEL_MANUAL);
  }

  private async post(
    env: ChodeliPartnerOrderEnv,
    code: string,
    raw: string,
    attempt: number,
    soldTotal: number,
  ): Promise<void> {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHODELI_PARTNER_ORDER_TIMEOUT_MS);
    try {
      const res = await this.doFetch(env.url!, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [PARTNER_SIGNATURE_HEADER]: signPartnerInboundBody(env.secret!, raw),
        },
        body: raw,
        redirect: 'manual',
        signal: controller.signal,
      });
      const ms = Date.now() - started;
      if (res.status >= 200 && res.status < 300) {
        const ok = parse(await cappedText(res));
        const erpSubtotal = typeof ok?.subtotal === 'number' ? ok.subtotal : null;
        const priceGap = erpSubtotal !== null && erpSubtotal !== soldTotal;
        this.logger.log(
          `Chợ Deli ${code}: đã gửi (HTTP ${res.status}${ok?.duplicate === true ? ', ERP đã có nháp từ lần trước' : ''}, ${ms} ms, lần ${attempt}${priceGap ? `, ERP tính ${erpSubtotal} khác giá đã bán ${soldTotal}: KAM kiểm giá khi duyệt` : ''}).`,
        );
        return;
      }
      if (res.status >= 300 && res.status < 400) {
        this.logger.error(
          `Chợ Deli ${code}: ERP chuyển hướng HTTP ${res.status}, dừng (không theo chuyển hướng), cần xử lý tay.`,
        );
        throw new UnrecoverableError(`chodeli_http_${res.status}`);
      }
      if (isRetryableStatus(res.status)) {
        this.logger.warn(
          `Chợ Deli ${code}: HTTP ${res.status} (${ms} ms, lần ${attempt}), sẽ thử lại.`,
        );
        throw new Error(`chodeli_http_${res.status}`);
      }
      const reason = await reasonOf(res);
      this.logger.error(
        `Chợ Deli ${code}: ERP từ chối HTTP ${res.status}${reason ? ` ${reason}` : ''} (lần ${attempt}), dừng, cần xử lý tay.`,
      );
      throw new UnrecoverableError(`chodeli_http_${res.status}${reason ? `_${reason}` : ''}`);
    } catch (err) {
      if (
        err instanceof UnrecoverableError ||
        (err instanceof Error && err.message.startsWith('chodeli_http_'))
      )
        throw err;
      const reason = err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network';
      this.logger.warn(`Chợ Deli ${code}: lỗi ${reason} (lần ${attempt}), sẽ thử lại.`);
      throw new Error(`chodeli_${reason}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Hợp đồng C.6: chỉ đơn do gian hàng Chợ Deli giao. Dòng `CDL-` nằm trong kiện Tubu thì kho Tubu giao, gửi sang ERP là giao hai lần. */
  private async ofChodeliStorefront(order: PartnerOrderSource): Promise<boolean> {
    let storefrontId: string | null;
    try {
      storefrontId = await readChodeliStorefrontId(this.prisma);
    } catch (err) {
      this.logger.error(
        `Chợ Deli ${order.code}: đọc gian hàng Chợ Deli lỗi (${safeErrorText(err)}).`,
      );
      throw new Error('chodeli_db');
    }
    return (
      storefrontId !== null &&
      order.fulfiller === 'MERCHANT' &&
      order.fulfillerStorefrontId === storefrontId
    );
  }

  /**
   * Đơn gian hàng Chợ Deli lẫn món không mang mã Chợ Deli: không gửi nửa đơn (ERP thu thiếu tiền, mất món). Ghi REJECTED để bộ quét thôi xếp lại
   * và việc huỷ biết ERP chưa từng nhận; dòng đã có (từng thử gửi) thì giữ nguyên. Báo Admin xử lý tay.
   */
  private async refuseMixed(code: string, foreign: number): Promise<ChodeliPartnerOrderOutcome> {
    await this.store.upsert({
      where: { orderCode: code },
      create: { orderCode: code, pushState: 'REJECTED' },
      update: {},
    });
    this.logger.error(
      `Chợ Deli ${code}: đơn gian hàng Chợ Deli có ${foreign} món không mang mã Chợ Deli, không gửi nửa đơn, cần xử lý tay.`,
    );
    await this.alerts?.alert(
      code,
      'mixed_lines',
      `${foreign} món không có mã Chợ Deli, không gửi nửa đơn`,
    );
    return 'refused';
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
        fulfiller: true,
        fulfillerStorefrontId: true,
        source: true,
        user: { select: { fullName: true, phone: true } },
        items: {
          select: {
            variationId: true,
            productName: true,
            variationName: true,
            unitPrice: true,
            quantity: true,
            total: true,
          },
        },
      },
    });
    if (!o) return null;
    const variations = await this.prisma.variation.findMany({
      where: { id: { in: o.items.map((i) => i.variationId) } },
      select: { id: true, sku: true },
    });
    const skuOf = new Map(variations.map((v) => [v.id, v.sku]));
    return {
      ...o,
      items: o.items.map(({ variationId, ...i }) => ({ ...i, sku: skuOf.get(variationId) ?? '' })),
    };
  }
}
