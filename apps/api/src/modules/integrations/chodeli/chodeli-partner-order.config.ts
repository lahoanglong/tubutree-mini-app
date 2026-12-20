import { PARTNER_INBOUND_PATH } from './chodeli-partner-order.body';

/**
 * Cầu đẩy đơn `cho-deli` (Thực phẩm và Mua hộ giao D+1) sang ERP Chợ Deli. Đọc thẳng từ biến môi trường: thiếu biến hay cờ tắt thì không có lời
 * gọi nào ra ngoài và hành vi Tubu không đổi.
 *
 * - `PARTNER_B2C_ORDER_WEBHOOK_ENABLED`: đúng chuỗi `true` mới bật (mặc định tắt).
 * - `PARTNER_B2C_ORDER_WEBHOOK_URL`: URL đầy đủ của route có sẵn trên ERP, `https://<ERP>/api/partner/orders/inbound` (không query); ngoài production cho phép `http://localhost`.
 *   Đường dẫn khác (kể cả đường `/api/integrations/partner-b2c/orders` của hợp đồng cũ) là `invalid`: cầu không chạy thay vì gửi vào route không tồn tại.
 * - `PARTNER_B2C_ORDER_WEBHOOK_SECRET`: khoá HMAC-SHA256, tối thiểu 32 ký tự, cùng giá trị với `PARTNER_INBOUND_SECRET` của ERP.
 *   Có khoảng trắng ở đầu/cuối là `padded`: ERP ký bằng đúng chuỗi trong env của nó, không cắt, nên cắt ở đây chỉ đổi lỗi cấu hình thành vòng 401.
 */
export const CHODELI_PARTNER_ORDER_SECRET_MIN_LENGTH = 32;

export type ChodeliPartnerOrderEnvState = 'ok' | 'missing' | 'invalid' | 'padded';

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
  // `url.search` rỗng với dấu `?` trần ở cuối, nên kiểm cả chuỗi gốc.
  if (url.username || url.password || url.hash || url.search || raw.includes('?')) return null;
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
  const fullSecret = env.PARTNER_B2C_ORDER_WEBHOOK_SECRET ?? '';
  const rawSecret = fullSecret.trim();
  const padded = rawSecret !== '' && rawSecret !== fullSecret;
  const url = rawUrl ? parseUrl(rawUrl, env.NODE_ENV) : null;
  const secret =
    !padded && rawSecret.length >= CHODELI_PARTNER_ORDER_SECRET_MIN_LENGTH ? rawSecret : null;
  return {
    active: flagOn && url !== null && secret !== null,
    flagOn,
    url,
    secret,
    status: {
      URL: !rawUrl ? 'missing' : url ? 'ok' : 'invalid',
      SECRET: !rawSecret ? 'missing' : padded ? 'padded' : secret ? 'ok' : 'invalid',
    },
  };
}

const SECRET_PROBLEM: Record<Exclude<ChodeliPartnerOrderEnvState, 'ok'>, string> = {
  missing: 'thiếu khoá PARTNER_B2C_ORDER_WEBHOOK_SECRET',
  invalid: `khoá PARTNER_B2C_ORDER_WEBHOOK_SECRET ngắn hơn ${CHODELI_PARTNER_ORDER_SECRET_MIN_LENGTH} ký tự`,
  padded: 'khoá PARTNER_B2C_ORDER_WEBHOOK_SECRET có khoảng trắng thừa ở đầu hoặc cuối',
};
const URL_PROBLEM: Record<Exclude<ChodeliPartnerOrderEnvState, 'ok'>, string> = {
  missing: 'thiếu PARTNER_B2C_ORDER_WEBHOOK_URL',
  invalid: `PARTNER_B2C_ORDER_WEBHOOK_URL sai (cần https://<ERP>${PARTNER_INBOUND_PATH})`,
  padded: 'PARTNER_B2C_ORDER_WEBHOOK_URL sai',
};

/** Câu nói rõ vì sao cầu không chạy dù cờ bật (cho log và màn sẵn sàng); null khi cờ tắt hoặc cấu hình đủ. Không chứa giá trị khoá. */
export function chodeliPartnerOrderEnvProblem(env: ChodeliPartnerOrderEnv): string | null {
  if (!env.flagOn || env.active) return null;
  const parts = [
    env.status.URL === 'ok' ? null : URL_PROBLEM[env.status.URL],
    env.status.SECRET === 'ok' ? null : SECRET_PROBLEM[env.status.SECRET],
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join('; ') : null;
}
