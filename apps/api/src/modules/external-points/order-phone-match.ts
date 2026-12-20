import { parseTypedVnPhone } from '../../common/phone';

/**
 * SĐT người mua trên đơn sàn để đối chiếu với SĐT Zalo của khách gửi mã (W42). Sàn thường che số (`098*****26`, `******26`,
 * `+84******26`, `09*****126`); `buyerPhone()` chỉ nhận số đầy đủ nên trước W42 mọi đơn che số mất SĐT và luật đối chiếu bị bỏ qua.
 *
 * - FULL: số đầy đủ 0xxxxxxxxx, so bằng tuyệt đối.
 * - MASK: các chữ số nhìn thấy. `lead` là cụm số trước dấu `*` đầu, `tail` là cụm số sau dấu `*` cuối. `positional` chỉ có khi
 *   chuỗi sau chuẩn hoá dài đúng 10 ký tự và bắt đầu bằng 0 (biết chính xác vị trí từng số, gồm cả số nằm giữa hai cụm `*`).
 * - NONE: không có gì đủ tin để so (rỗng, che hết, đuôi < 2 số, ký tự lạ, nhiều số hơn một SĐT).
 */
export type OrderPhonePattern =
  | { kind: 'FULL'; phone: string }
  | { kind: 'MASK'; lead: string; tail: string; positional: string | null; mask: string }
  | { kind: 'NONE' };

export type OrderPhoneMatch = 'MATCH' | 'MISMATCH' | 'NO_DATA';

const VN_PHONE_LENGTH = 10;
/** Ít nhất 2 số cuối nhìn thấy mới so: 1 số cuối trùng ngẫu nhiên 1/10, không đủ để từ chối hay cho qua. */
const MIN_TAIL_DIGITS = 2;
/** Ký tự sàn dùng để che: `x`/`X`/`•`/`●` coi như `*`. */
const MASK_CHARS = /[xX•●]/g;

export function parseOrderPhoneForMatch(raw: unknown): OrderPhonePattern {
  if (typeof raw !== 'string') return { kind: 'NONE' };
  const compact = raw.replace(/[\s.\-()]/g, '').replace(MASK_CHARS, '*');
  if (!compact || !/^[0-9*+]+$/.test(compact)) return { kind: 'NONE' };
  if (!compact.includes('*')) {
    const phone = parseTypedVnPhone(compact);
    return phone ? { kind: 'FULL', phone } : { kind: 'NONE' };
  }
  // `+` chỉ hợp lệ ở đầu và chỉ cho +84. Chuẩn hoá tiền tố quốc gia về 0 để vị trí các số khớp dạng 0xxxxxxxxx.
  if (compact.lastIndexOf('+') > 0) return { kind: 'NONE' };
  let body = compact.startsWith('+') ? compact.slice(1) : compact;
  // `0084` (quay số quốc tế) luôn là mã nước: `0084*****789` thành `0*****789`. Không đổi thì cụm đầu `0084` được tin như đầu số và khách
  // số 09…789 bị chấm lệch.
  if (!compact.startsWith('+') && body.startsWith('0084')) body = `0${body.slice(4)}`;
  else {
    // `84` không có `+` chỉ là mã nước khi chuỗi dài đúng 84 + 9 ký tự; ngắn hơn có thể là số nội địa mất số 0 đầu (`843****26` của
    // 0843xxxx26). Khi đó cụm đầu không bắt đầu bằng 0 nên bên dưới chỉ tin đuôi.
    const countryCode = compact.startsWith('+') || body.length === VN_PHONE_LENGTH + 1;
    if (body.startsWith('84') && countryCode) body = `0${body.slice(2)}`;
    else if (compact.startsWith('+')) return { kind: 'NONE' };
  }
  const first = body.indexOf('*');
  const last = body.lastIndexOf('*');
  let lead = body.slice(0, first);
  const tail = body.slice(last + 1);
  // Cụm đầu không bắt đầu bằng 0 (sàn cắt mất phần đầu) thì không biết nó nằm ở vị trí nào: chỉ tin đuôi.
  const leadTrusted = lead === '' || lead.startsWith('0');
  if (!leadTrusted) lead = '';
  if (tail.length < MIN_TAIL_DIGITS || lead.length + tail.length > VN_PHONE_LENGTH) return { kind: 'NONE' };
  const positional = leadTrusted && body.length === VN_PHONE_LENGTH && body.startsWith('0') ? body : null;
  return { kind: 'MASK', lead, tail, positional, mask: positional ?? `${lead}*${tail}` };
}

/**
 * So SĐT Zalo của khách (dạng 0xxxxxxxxx) với SĐT trên đơn. MISMATCH chỉ khi có số nhìn thấy khác; thiếu dữ liệu ở một phía là NO_DATA
 * (luật đưa claim vào REVIEW thay vì từ chối). Không bao giờ trả lại chữ số của đơn.
 */
export function phoneMatchesOrderMask(userPhone: string | null | undefined, p: OrderPhonePattern): OrderPhoneMatch {
  if (p.kind === 'NONE') return 'NO_DATA';
  const user = typeof userPhone === 'string' ? parseTypedVnPhone(userPhone) : null;
  if (!user) return 'NO_DATA';
  if (p.kind === 'FULL') return p.phone === user ? 'MATCH' : 'MISMATCH';
  if (p.positional) {
    for (let i = 0; i < VN_PHONE_LENGTH; i++) {
      const c = p.positional[i]!;
      if (c !== '*' && c !== user[i]) return 'MISMATCH';
    }
    return 'MATCH';
  }
  if (p.lead && !user.startsWith(p.lead)) return 'MISMATCH';
  if (!user.endsWith(p.tail)) return 'MISMATCH';
  return 'MATCH';
}

/** Số chữ số nhìn thấy (để chọn mẫu tốt nhất khi đơn có nhiều nguồn SĐT). FULL luôn thắng MASK. */
export function visibleDigits(p: OrderPhonePattern): number {
  if (p.kind === 'FULL') return VN_PHONE_LENGTH + 1;
  if (p.kind === 'NONE') return 0;
  return p.positional ? p.positional.replace(/\*/g, '').length : p.lead.length + p.tail.length;
}

/**
 * Đối chiếu SĐT khách với dữ liệu đã lưu của đơn ngoài: số đầy đủ (`phone`) nếu có, không thì mẫu che (`phoneMask`). Số đầy đủ nằm trong
 * `phoneMask` chỉ đến từ hồ sơ khách trên Pancake (ingest, khi đơn che hết SĐT), không phải SĐT của chính đơn: khớp thì MATCH, lệch thì chưa
 * đủ để từ chối (hồ sơ có thể là số của người nhà) nên coi như không có dữ liệu, claim vào REVIEW như trước.
 */
/** Số chữ số nhìn thấy của SĐT đơn mà `orderPhoneMatch` dùng để so (11 = số đầy đủ): cho CSKH biết MATCH mạnh tới đâu (W45). */
export function orderPhoneVisibleDigits(order: { phone: string | null; phoneMask?: string | null }): number {
  return visibleDigits(parseOrderPhoneForMatch(order.phone !== null ? order.phone : (order.phoneMask ?? null)));
}

export function orderPhoneMatch(userPhone: string | null | undefined, order: { phone: string | null; phoneMask?: string | null }): OrderPhoneMatch {
  if (order.phone !== null) return phoneMatchesOrderMask(userPhone, parseOrderPhoneForMatch(order.phone));
  const stored = parseOrderPhoneForMatch(order.phoneMask ?? null);
  const match = phoneMatchesOrderMask(userPhone, stored);
  return stored.kind === 'FULL' && match === 'MISMATCH' ? 'NO_DATA' : match;
}

/** W46: số chữ số cuối của SĐT người nhận mà khách nhập để xác nhận đơn khi SĐT tài khoản khác SĐT trên đơn. */
export const RECIPIENT_LAST_DIGITS = 4;
const LAST4 = /^\d{4}$/;

/**
 * W66: trong 4 số cuối khách nhập, bao nhiêu chữ số thật sự được đem so với đơn (`recipientLast4MatchesOrder` bỏ qua chỗ bị che). Số đầy
 * đủ: 4. Mẫu che biết vị trí: số nhìn thấy nằm trong 4 vị trí cuối. Mẫu che chỉ có đuôi: độ dài đuôi, tối đa 4. Không có số để so: 0.
 * Mẫu che chỉ lộ 2 số cuối thì "nhập đúng 4 số" chỉ chứng minh 2 số, trùng ngẫu nhiên 1/100.
 * Như `recipientPhoneVerifiedDigits`, các số cuối mà gợi ý (`recipientPhoneHint`) đã lộ cho người nhập không tính là tự chứng minh: đơn
 * `09*****526` gợi ý `…26`, nhập `x526` chỉ chứng minh 1 số.
 */
export function recipientLast4VerifiedDigits(order: { phone: string | null; phoneMask?: string | null }): number {
  const p = parseOrderPhoneForMatch(order.phone !== null ? order.phone : (order.phoneMask ?? null));
  if (p.kind === 'NONE') return 0;
  const compared =
    p.kind === 'FULL'
      ? RECIPIENT_LAST_DIGITS
      : p.positional
        ? [...p.positional.slice(-RECIPIENT_LAST_DIGITS)].filter((c) => c !== '*').length
        : Math.min(p.tail.length, RECIPIENT_LAST_DIGITS);
  const hintedTail = [...(recipientPhoneHint(order) ?? '').replace(/\s/g, '').slice(-RECIPIENT_LAST_DIGITS)].filter((c) => /\d/.test(c)).length;
  return Math.max(0, compared - hintedTail);
}

/**
 * W46: 4 số cuối khách nhập có khớp SĐT người nhận trên đơn không. Cùng nguồn số với `orderPhoneMatch` (`phone` nếu có, không thì
 * `phoneMask`):
 * - Số đầy đủ (Lazada, TikTok có số): khớp đủ 4 số cuối.
 * - Mẫu che biết vị trí (`0981234*26`): mọi chữ số nhìn thấy trong 4 vị trí cuối phải khớp.
 * - Mẫu che chỉ có đuôi (Shopee `0*26`, TikTok `******526`): khớp mọi chữ số đuôi nhìn thấy, tối đa 4 số cuối.
 * Không có số để so (rỗng, che hết) thì false. Hàm không bao giờ trả lại chữ số của đơn.
 */
export function recipientLast4MatchesOrder(last4: string, order: { phone: string | null; phoneMask?: string | null }): boolean {
  if (!LAST4.test(last4)) return false;
  const p = parseOrderPhoneForMatch(order.phone !== null ? order.phone : (order.phoneMask ?? null));
  if (p.kind === 'NONE') return false;
  if (p.kind === 'FULL') return p.phone.endsWith(last4);
  if (p.positional) {
    const end = p.positional.slice(-RECIPIENT_LAST_DIGITS);
    return [...end].every((c, i) => c === '*' || c === last4[i]);
  }
  return last4.endsWith(p.tail.slice(-RECIPIENT_LAST_DIGITS));
}

/** R52: số chữ số khách nhập để xác nhận SĐT người nhận: đủ một SĐT (thay 4 số cuối của W46). */
export const RECIPIENT_FULL_DIGITS = 10;

const orderPattern = (order: { phone: string | null; phoneMask?: string | null }): OrderPhonePattern =>
  parseOrderPhoneForMatch(order.phone !== null ? order.phone : (order.phoneMask ?? null));

/**
 * R52: SĐT đầy đủ khách nhập có khớp MỌI chữ số đơn sàn có không (số đầy đủ: bằng tuyệt đối; mẫu che: mọi số nhìn thấy đúng vị trí). Cùng nguồn
 * số với `recipientLast4MatchesOrder`. Không có số để so thì false.
 */
export function recipientPhoneMatchesOrder(fullPhone: string, order: { phone: string | null; phoneMask?: string | null }): boolean {
  const typed = parseTypedVnPhone(fullPhone);
  if (!typed) return false;
  return phoneMatchesOrderMask(typed, orderPattern(order)) === 'MATCH';
}

/**
 * R52: số chữ số SĐT đơn mà khách TỰ chứng minh khi nhập đủ 10 số, tức số chữ số được so trừ đi các số gợi ý che (`recipientPhoneHint`) đã lộ
 * cho chính người nhập. Đơn `098*****26` so 5 số nhưng gợi ý đã cho 4, người chỉ có mã đơn đoán số còn lại trúng 1/10: phải vào REVIEW như đơn
 * chỉ hiện 2 số cuối. Số đầy đủ: 10 − 4 = 6.
 */
export function recipientPhoneVerifiedDigits(order: { phone: string | null; phoneMask?: string | null }): number {
  const compared = Math.min(RECIPIENT_FULL_DIGITS, visibleDigits(orderPattern(order)));
  const hinted = (recipientPhoneHint(order) ?? '').replace(/\D/g, '').length;
  return Math.max(0, compared - hinted);
}

const HINT_DOT = '•';

/**
 * R52 (chủ chốt 12/12): gợi ý SĐT người nhận đã che cho khách nhập lại đủ 10 số, dạng `09•• ••• •12`. Chỉ lộ tối đa 2 số đầu (đầu số, chỉ khi
 * sàn cho biết đúng vị trí) và 2 số cuối mà đơn sàn có; số đầy đủ (Lazada, TikTok) cũng chỉ lộ chừng ấy, không bao giờ cả số. Đơn không có
 * số đủ tin để so thì null (không gợi ý).
 */
export function recipientPhoneHint(order: { phone: string | null; phoneMask?: string | null }): string | null {
  const p = orderPattern(order);
  if (p.kind === 'NONE') return null;
  const cells: string[] = Array.from({ length: RECIPIENT_FULL_DIGITS }, () => HINT_DOT);
  const digit = (c: string | undefined) => (c && /\d/.test(c) ? c : HINT_DOT);
  if (p.kind === 'FULL') {
    cells[0] = p.phone[0]!;
    cells[1] = p.phone[1]!;
    cells[8] = p.phone[8]!;
    cells[9] = p.phone[9]!;
  } else if (p.positional) {
    cells[0] = digit(p.positional[0]);
    cells[1] = digit(p.positional[1]);
    cells[8] = digit(p.positional[8]);
    cells[9] = digit(p.positional[9]);
  } else {
    if (p.lead) {
      cells[0] = digit(p.lead[0]);
      cells[1] = digit(p.lead[1]);
    }
    const t = p.tail.slice(-2);
    for (let i = 0; i < t.length; i++) cells[RECIPIENT_FULL_DIGITS - t.length + i] = digit(t[i]);
  }
  if (!cells.some((c) => c !== HINT_DOT)) return null;
  const s = cells.join('');
  return `${s.slice(0, 4)} ${s.slice(4, 7)} ${s.slice(7)}`;
}
