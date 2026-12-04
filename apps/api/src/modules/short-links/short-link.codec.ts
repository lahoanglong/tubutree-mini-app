import { randomInt } from 'node:crypto';

/** Bảng chữ 30 ký tự, bỏ I, L, O, U, 0, 1 để khỏi đọc nhầm. Khớp CHECK `short_links_code_chk` trong migration. */
export const SHORT_LINK_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export const SHORT_LINK_CODE_SHAPE = /^[A-HJKMNP-TV-Z2-9]{8,16}$/;
export const SHORT_CODE_LENGTH = 8;
/** Link có khoá (mã đưa khách để mở một trang riêng): ≥ 12 ký tự ≈ 58 bit, không dò được bằng vét cạn. */
export const KEYED_CODE_LENGTH = 12;

/** Mã ngẫu nhiên bằng CSPRNG (`crypto.randomInt` không lệch modulo). */
export function generateShortCode(keyed: boolean): string {
  const len = keyed ? KEYED_CODE_LENGTH : SHORT_CODE_LENGTH;
  let out = '';
  for (let i = 0; i < len; i++) out += SHORT_LINK_ALPHABET[randomInt(SHORT_LINK_ALPHABET.length)];
  return out;
}

/** Chuẩn hoá trước khi tra: hoa hoá, bỏ khoảng trắng hai đầu. Sai dạng thì null (không chạm DB). */
export function normalizeShortCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return SHORT_LINK_CODE_SHAPE.test(code) ? code : null;
}
