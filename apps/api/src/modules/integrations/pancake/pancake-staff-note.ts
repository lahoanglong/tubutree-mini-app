import { maskKnownPhoneInText, maskVnPhonesInText } from '../../../common/mask-pii';
import { foldKeepLength, sanitizeCustomerText } from './pancake-order-body';

/**
 * Cờ đưa ghi chú nội bộ cho kho (order_staff_notes, CSKH/Admin ghi ở chi tiết đơn) vào ô ghi chú của đơn Pancake. Mặc định tắt: ô ghi chú
 * Pancake có thể được chép sang phiếu vận chuyển, nên chủ kiểm trên Pancake trước khi bật. Chỉ đúng boolean `true` là bật.
 */
export const PANCAKE_STAFF_NOTE_ENABLED_KEY = 'pancake.staff_note_enabled';

/** Bằng ORDER_STAFF_NOTE_MAX: ghi chú dài nhất CSKH lưu được vẫn lên Pancake trọn vẹn. */
const PANCAKE_STAFF_NOTE_MAX = 500;

export async function pancakeStaffNoteEnabled(config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined): Promise<boolean> {
  if (!config) return false;
  try {
    return (await config.get<unknown>(PANCAKE_STAFF_NOTE_ENABLED_KEY, false)) === true;
  } catch {
    return false;
  }
}

/** Tên, SĐT, địa chỉ của khách trên đơn (người nhận và chủ tài khoản đặt) cần che trong ghi chú kho trước khi sang Pancake. */
export interface StaffNoteCustomer {
  names: readonly (string | null | undefined)[];
  phones: readonly (string | null | undefined)[];
  /** Dòng số nhà, tên đường của địa chỉ giao. Phường/quận/tỉnh không che: một mình chúng không chỉ ra ai. */
  addresses: readonly (string | null | undefined)[];
}

const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Lấy thông tin cần che từ đơn: `shippingAddress` (JSON snapshot lúc đặt) và tài khoản đặt hàng. Trường thiếu hay sai kiểu thì bỏ. */
export function staffNoteCustomerOf(
  order: { shippingAddress?: unknown; user?: { fullName?: string | null; phone?: string | null } | null } | null,
): StaffNoteCustomer {
  const snap = order?.shippingAddress && typeof order.shippingAddress === 'object' ? (order.shippingAddress as Record<string, unknown>) : {};
  const pick = (...vs: unknown[]) => vs.map(textOf).filter((v): v is string => v !== null);
  return {
    names: pick(snap.recipient, order?.user?.fullName),
    phones: pick(snap.phone, order?.user?.phone),
    addresses: pick(snap.street),
  };
}

const NOT_WORD = /[^\p{L}\p{M}\p{N}]+/u;
const BRACKETED = /[([{][^)\]}]*[)\]}]/gu;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Một cụm (họ tên, địa chỉ) trong ghi chú: các từ đúng thứ tự, giữa hai từ là 1–3 ký tự không phải chữ/số (dấu cách, phẩy, gạch). */
const phrasePattern = (words: readonly string[]) => words.map((w) => escapeRe(foldKeepLength(w))).join('[^\\p{L}\\p{M}\\p{N}]{1,3}');

/**
 * Thay mọi chỗ khớp `pattern` bằng `mask(chữ gốc)`. So trên bản gấp không dấu, chữ thường (nên "tran thi lan" khớp "Trần Thị Lan"), chỉ khớp cả từ.
 * `accept` lọc thêm theo chữ gốc và vị trí của nó.
 */
function replaceFolded(
  note: string,
  pattern: string,
  mask: (orig: string) => string,
  accept: (orig: string, index: number) => boolean = () => true,
): string {
  const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${pattern})(?![\\p{L}\\p{M}\\p{N}])`, 'gu');
  let out = '';
  let last = 0;
  for (const m of foldKeepLength(note).matchAll(re)) {
    const orig = note.slice(m.index, m.index + m[0].length);
    if (!accept(orig, m.index)) continue;
    out += note.slice(last, m.index) + mask(orig);
    last = m.index + m[0].length;
  }
  return out + note.slice(last);
}

/** Mỗi từ của tên chỉ còn chữ cái đầu: "Trần Thị Lan" → "T*** T*** L***". */
const maskNameWords = (orig: string) => orig.replace(/[\p{L}\p{M}]+/gu, (w) => `${[...w][0]}***`);
const ADDRESS_HIDDEN = '(địa chỉ khách)';
/**
 * Tên gọi đứng riêng chỉ là tên khi có cách gọi đứng ngay trước ("chị Hà", "khách Thu", "gọi Anh", "giao cho Mai"): không có thì "Hà Nội", "Mai giao
 * sớm", "Thu COD" là địa danh, chữ thường ngày.
 */
const NAME_CUE_BEFORE = /(?<![\p{L}\p{M}\p{N}])(?:chị|chi|anh|em|cô|co|chú|chu|bác|bac|ông|ong|bà|dì|di|cậu|cau|mợ|bạn|khách|kh|gọi|goi|gặp|gap|nhắn|nhan|cho|c|a|e)[\s.]+$/iu;
const givenNameAt = (note: string) => (orig: string, index: number) =>
  /^\p{Lu}/u.test(orig) && NAME_CUE_BEFORE.test(note.slice(Math.max(0, index - 16), index));

/**
 * Che tên, địa chỉ của khách trên đơn trong ghi chú kho. Địa chỉ trước (cụm dài nhất), rồi họ tên đầy đủ (không phân biệt hoa thường), rồi tên gọi
 * (từ cuối của tên) khi viết hoa chữ đầu và đứng sau cách gọi (`givenNameAt`). Tên dưới 2 ký tự chữ/số, địa chỉ không có chữ cái (chỉ "12") thì bỏ
 * qua (khớp nhầm quá nhiều). Chỉ che được thông tin có trên đơn: tên hay địa chỉ khác CSKH tự gõ thì không nhận ra.
 */
function maskCustomer(note: string, customer: StaffNoteCustomer): string {
  let out = note.normalize('NFC');
  const wordsOf = (v: string | null | undefined) =>
    (v ?? '').normalize('NFC').replace(BRACKETED, ' ').split(NOT_WORD).filter(Boolean);
  const long = (words: string[]) => words.join('').length >= 2;

  for (const address of customer.addresses) {
    const words = wordsOf(address);
    if (long(words) && /\p{L}/u.test(words.join(''))) out = replaceFolded(out, phrasePattern(words), () => ADDRESS_HIDDEN);
  }
  const given = new Set<string>();
  for (const name of customer.names) {
    const words = wordsOf(name).filter((w) => !/\p{N}/u.test(w));
    if (!long(words)) continue;
    if (words.length > 1) out = replaceFolded(out, phrasePattern(words), maskNameWords);
    const last = words[words.length - 1]!;
    if ([...last].length >= 2) given.add(last);
  }
  for (const name of given) out = replaceFolded(out, phrasePattern([name]), maskNameWords, givenNameAt(out));
  return out;
}

/**
 * Đoạn "Ghi chú kho: …" của ghi chú Pancake: tên, SĐT, địa chỉ của khách trên đơn (`customer`) đã che, mọi SĐT trong chữ đã che (chặt hơn phiếu soạn
 * hàng: Pancake là hệ thống ngoài, SĐT dính chữ nào cũng che trừ đầu mã viết hoa), rồi qua cùng bộ lọc với lời khách (một dòng, không mạo được "Order code:" hay dấu hệ thống trong ngoặc vuông, không có chỉ dẫn thu tiền).
 * Rỗng → null.
 */
export function pancakeStaffNoteSegment(note: string | null | undefined, customer?: StaffNoteCustomer): string | null {
  if (!note) return null;
  // Ký tự ẩn (U+200B…) và ký tự điều khiển giữa các số: bộ lọc sau biến ký tự điều khiển thành dấu cách, nên phải làm trước khi che.
  const plain = note.replace(/\p{Cf}/gu, '').replace(/\p{Cc}/gu, ' ');
  let masked = maskVnPhonesInText(customer ? maskCustomer(plain, customer) : plain, { strict: true });
  for (const phone of customer?.phones ?? []) masked = maskKnownPhoneInText(masked, phone);
  const clean = sanitizeCustomerText(masked, PANCAKE_STAFF_NOTE_MAX);
  return clean ? `Ghi chú kho: ${clean}` : null;
}
