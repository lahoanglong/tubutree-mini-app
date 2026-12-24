import type { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { createHmac } from 'node:crypto';
import { safeEqualStrings } from '../../../common/safe-equal';
import type { Env } from '../../../config/env.validation';

const API = 'https://payment-mini.zalo.me/api/transaction';
const TIMEOUT_MS = 12_000;

export interface ZaloStatusResponse {
  returnCode?: number;
  returnMessage?: string;
  isProcessing?: boolean;
  transId?: string;
  method?: string;
  amount?: number;
  extradata?: string;
}

/** Kết quả báo về Zalo cho đơn COD: 1 đã giao và thu tiền, -1 huỷ hoặc giao hỏng, 2 đã hoàn. */
export type ZaloCodResultCode = 1 | -1 | 2;

/** Chỉ mã giao dịch thật: Zalo bỏ trống, `null` hay chữ "null" đều coi là không có. */
export const realTransId = (v: unknown): string | undefined => {
  if (v === null || v === undefined) return undefined;
  const t = String(v).trim();
  return t && t !== 'null' && t !== 'undefined' ? t : undefined;
};

/** Mã lần thử máy chủ đã ký vào extradata lúc createOrder; null khi thiếu hay không đọc được. */
export function appTransIdOf(extradata: unknown): string | null {
  if (typeof extradata !== 'string' || !extradata) return null;
  let raw = extradata;
  try {
    raw = decodeURIComponent(extradata);
  } catch {
    // extradata chưa mã hoá: dùng nguyên chuỗi.
  }
  try {
    const t = (JSON.parse(raw) as { t?: unknown }).t;
    return typeof t === 'string' && t ? t : null;
  } catch {
    return null;
  }
}

const asRecord = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Chữ ký và lời gọi máy chủ tới Checkout SDK của Zalo. Khoá chỉ nằm ở đây; lỗi ném ra không kèm khoá, chữ ký hay thân yêu cầu. */
export class ZaloCheckoutClient {
  private readonly privateKey: string;
  readonly appId: string;
  readonly production: boolean;

  constructor(config: ConfigService<Env, true>) {
    this.privateKey = config.get('ZALO_CHECKOUT_PRIVATE_KEY', { infer: true });
    this.appId = config.get('ZALO_MINIAPP_ID', { infer: true });
    this.production = config.get('NODE_ENV', { infer: true }) === 'production';
  }

  get configured(): boolean {
    return Boolean(this.privateKey && this.appId);
  }

  hmac(data: string): string {
    return createHmac('sha256', this.privateKey).update(data).digest('hex');
  }

  verify(data: string, mac: string): boolean {
    return safeEqualStrings(this.hmac(data), mac);
  }

  /** COD thật. Bản *_SANDBOX chỉ tính khi không chạy production. */
  isCod(method: string | undefined): boolean {
    const m = (method ?? '').trim().toUpperCase();
    return m === 'COD' || (!this.production && m === 'COD_SANDBOX');
  }

  /**
   * GET get-status của Zalo; mac = HMAC-SHA256(PrivateKey, "appId=..&orderId=..&privateKey=..").
   * Chịu được cả hai dạng phản hồi: phẳng, hoặc bọc `{ error, msg, data: {...} }` (khi bọc thì lấy `data`, và `error` khác 0 là lỗi truy vấn, không phải "chưa có kết quả").
   */
  async getStatus(orderId: string): Promise<ZaloStatusResponse> {
    const mac = this.hmac(`appId=${this.appId}&orderId=${orderId}&privateKey=${this.privateKey}`);
    const { data } = await axios.get<unknown>(`${API}/get-status`, { params: { appId: this.appId, orderId, mac }, timeout: TIMEOUT_MS });
    const body = asRecord(data) ?? {};
    if (typeof body.error === 'number' && body.error !== 0) throw new Error(`get-status trả lỗi ${body.error}: ${String(body.msg ?? '').slice(0, 100)}`);
    // Có lớp `data` thì chỉ đọc trong đó: `returnCode` ở vỏ ngoài có thể chỉ nghĩa là "truy vấn được".
    const out = { ...(asRecord(body.data) ?? body) } as ZaloStatusResponse;
    if (typeof out.amount === 'string' && /^\d+$/.test(out.amount)) out.amount = Number(out.amount);
    out.transId = realTransId(out.transId);
    if (typeof out.method !== 'string' || !out.method) out.method = undefined;
    return out;
  }

  /** updateOrderStatus của đơn COD. Ném khi Zalo không xác nhận đã nhận (kể cả phản hồi không đọc được). */
  async updateCodOrderStatus(orderId: string, resultCode: ZaloCodResultCode): Promise<void> {
    const mac = this.hmac(`appId=${this.appId}&orderId=${orderId}&resultCode=${resultCode}&privateKey=${this.privateKey}`);
    const { data } = await axios.post<unknown>(
      `${API}/${this.appId}/cod-callback-payment`,
      { appId: this.appId, orderId, resultCode, mac },
      { timeout: TIMEOUT_MS },
    );
    const body = asRecord(data) ?? {};
    const code = body.err ?? body.error;
    if (code === 0) return;
    throw new Error(`updateOrderStatus: Zalo trả ${typeof code === 'number' ? code : 'phản hồi không đọc được'} ${String(body.msg ?? '').slice(0, 100)}`.trim());
  }
}
