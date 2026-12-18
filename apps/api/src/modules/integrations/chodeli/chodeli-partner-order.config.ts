import { PARTNER_INBOUND_PATH } from './chodeli-partner-order.body';

/**
 * Cầu đẩy đơn `cho-deli` (Thực phẩm và Mua hộ giao D+1) sang ERP Chợ Deli. Đọc thẳng từ biến môi trường: thiếu biến hay cờ tắt thì không có lời
 * gọi nào ra ngoài và hành vi Tubu không đổi.
 *
 * - `PARTNER_B2C_ORDER_WEBHOOK_ENABLED`: đúng chuỗi `true` mới bật (mặc định tắt).
 * - `PARTNER_B2C_ORDER_WEBHOOK_URL`: URL đầy đủ của route có sẵn trên ERP, `https://<ERP>/api/partner/orders/inbound` (không query); ngoài production cho phép `http://localhost`.
 *   Đường dẫn khác (kể cả đường `/api/integrations/partner-b2c/orders` của hợp đồng cũ) là `invalid`: cầu không chạy thay vì gửi vào route không tồn tại.
 * - `PARTNER_B2C_ORDER_WEBHOOK_SECRET`: khoá HMAC-SHA256, tối thiểu 32 ký tự, cùng giá trị với `PARTNER_INBOUND_SECRET` của ERP.
 */
export const CHODELI_PARTNER_ORDER_SECRET_MIN_LENGTH = 32;

export type ChodeliPartnerOrderEnvState = 'ok' | 'missing' | 'invalid';

export interface ChodeliPartnerOrderEnv {
  /** Cờ bật và đủ URL + khoá hợp lệ: cron được xếp job, worker được gọi ra. */
  active: boolean;
  flagOn: boolean;
  url: string | null;
  secret: string | null;
  status: { URL: ChodeliPartnerOrderEnvState; SECRET: ChodeliPartnerOrderEnvState };
}

function parseUrl(raw: string, nodeEnv: string | undefined): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.hash || url.search) return null;
  // So đúng từng ký tự: dấu `/` cuối làm Next.js của ERP trả 308, đầu gửi coi 3xx là từ chối dứt khoát và mọi đơn bị REJECTED.
  if (url.pathname !== PARTNER_INBOUND_PATH) return null;
  const localHttp =
    url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if (url.protocol !== 'https:' && !(localHttp && nodeEnv !== 'production')) return null;
  return url.toString();
}

export function readChodeliPartnerOrderEnv(
  env: NodeJS.ProcessEnv = process.env,
): ChodeliPartnerOrderEnv {
  const flagOn = env.PARTNER_B2C_ORDER_WEBHOOK_ENABLED?.trim() === 'true';
  const rawUrl = env.PARTNER_B2C_ORDER_WEBHOOK_URL?.trim() ?? '';
  const rawSecret = env.PARTNER_B2C_ORDER_WEBHOOK_SECRET?.trim() ?? '';
  const url = rawUrl ? parseUrl(rawUrl, env.NODE_ENV) : null;
  const secret = rawSecret.length >= CHODELI_PARTNER_ORDER_SECRET_MIN_LENGTH ? rawSecret : null;
  return {
    active: flagOn && url !== null && secret !== null,
    flagOn,
    url,
    secret,
    status: {
      URL: !rawUrl ? 'missing' : url ? 'ok' : 'invalid',
      SECRET: !rawSecret ? 'missing' : secret ? 'ok' : 'invalid',
    },
  };
}
