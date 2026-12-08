/**
 * Che dữ liệu cá nhân trước khi ghi log máy chủ: log container được giữ và đọc qua GitHub Actions (logs.yml), nên
 * SĐT khách không được nằm nguyên văn ở đó. Cùng quy ước 3 số đầu + 3 số cuối với màn CTV/thành viên.
 */

/** 3 ký tự đầu + "****" + 3 ký tự cuối, KHÔNG chặn chuỗi ngắn (chuỗi <= 6 ký tự sẽ lộ gần hết). */
export function maskPhoneEnds(phone: string): string {
  return `${phone.slice(0, 3)}****${phone.slice(-3)}`;
}

/** Như `maskPhoneEnds` nhưng chuỗi <= 6 ký tự ra "***"; SĐT trống trả `null` (dùng trong payload API). */
export function maskPhoneOrNull(phone: string | null | undefined): string | null {
  if (!phone) return null;
  if (phone.length <= 6) return '***';
  return maskPhoneEnds(phone);
}

export function maskPhone(phone: string | null | undefined): string {
  return maskPhoneOrNull(phone) ?? '(không có SĐT)';
}

/** Chỉ giữ 3 số cuối, giữ độ dài: `0912345123` → `*******123`. Trống trả chuỗi rỗng. */
export function maskPhoneKeepLast3(phone: string | null | undefined): string {
  if (!phone) return '';
  return `${'*'.repeat(Math.max(phone.length - 3, 0))}${phone.slice(-3)}`;
}

/**
 * Dãy từ 8 chữ số trở lên, giữa hai chữ số liền nhau có tối đa 2 ký tự cách (khoảng trắng . , - _ / |): SĐT hay số tài khoản
 * viết tách (`0912-345-678`, `0912,345,678`, `0912|345|678`, `1903 1234 5678`). Kiểm trên chuỗi đã chuẩn hoá NFKC.
 */
export const PHONE_LIKE_RUN = /\p{Nd}(?:[\s.,\-_/|]{0,2}\p{Nd}){7,}/u;

const PHONE_LIKE_RUN_ALL = new RegExp(PHONE_LIKE_RUN.source, 'gu');

/** Che mọi chữ số của một dãy, trừ 3 chữ số cuối; ký tự cách giữ nguyên. */
function keepLast3Digits(run: string): string {
  let keep = 3;
  return [...run]
    .reverse()
    .map((ch) => (/\p{Nd}/u.test(ch) ? (keep-- > 0 ? ch : '*') : ch))
    .reverse()
    .join('');
}

/**
 * Ngày đủ năm (`01/12/2026`, `05.01.2027`, `31-12-2026`, `2026-12-01`), không dính nhóm số khác (liền nhau hay qua một dấu . / -): SĐT viết như
 * `0912.01.2026` không bị coi là ngày. Ngày không phải SĐT hay số tài khoản, nhưng chữ số của nó cộng với số tiền đứng sau (`DT 01/12/2026 125.000`)
 * đủ dài để bị che nhầm.
 */
const FULL_DATE = new RegExp(
  String.raw`(?<!\p{Nd}[./\-]?)(?:(?:0?[1-9]|[12]\d|3[01])([./\-])(?:0?[1-9]|1[0-2])\1(?:19|20)\d{2}|(?:19|20)\d{2}([./\-])(?:0?[1-9]|1[0-2])\2(?:0?[1-9]|[12]\d|3[01]))(?![./\-]?\p{Nd})`,
  'gu',
);
/** Ký tự dùng riêng (Unicode Co): không là chữ, chữ số hay ký tự cách, nên dãy số bị cắt đúng chỗ ngày đứng. */
const DATE_SLOT = '\uE000';
const DATE_SLOT_ALL = /\uE000/g;

/** Che `text` bằng `mask` nhưng giữ nguyên các ngày đủ năm. Chữ đã có sẵn ký tự giữ chỗ thì che như cũ (che thừa còn hơn đặt ngày sai chỗ). */
function maskKeepingDates(text: string, mask: (s: string) => string): string {
  if (text.includes(DATE_SLOT)) return mask(text);
  const dates: string[] = [];
  const hidden = text.replace(FULL_DATE, (date) => {
    dates.push(date);
    return DATE_SLOT;
  });
  if (dates.length === 0) return mask(text);
  let i = 0;
  return mask(hidden).replace(DATE_SLOT_ALL, () => dates[i++] ?? '');
}

/** Chữ tự do (ghi chú đơn): mỗi dãy giống SĐT / số tài khoản chỉ giữ 3 chữ số cuối, ký tự cách giữ nguyên (`0912-345-678` → `****-***-678`). Ngày đủ năm giữ nguyên. */
export function maskPhoneLikeRuns(text: string): string {
  return maskKeepingDates(text.normalize('NFKC'), (t) => t.replace(PHONE_LIKE_RUN_ALL, keepLast3Digits));
}

/**
 * Nhãn SĐT khách hay viết dính liền số (`sdt0912…`, `ĐTDĐ0912…`, `số0912…`, `Zalo0912…`, `gọi0912…`). Nhãn phải là cả một từ: đuôi mã vận đơn hay mã
 * hàng trùng nhãn (`VNLH0912…`) không được tính. `so` không dấu không là nhãn: trùng mã đơn bán `SO0912…`.
 */
const PHONE_LABEL_WORD = /^(?:s[dđ]t|s[oố][dđ]t|số|[dđ]t[dđ][dđ]|[dđ][dđ]|[dđ]th?|tel|phone|mobile|hotline|zalo|lh|gọi|goi|call)$/iu;

/** Tên người viết hoa chữ đầu (`Lan`, `Đức`): mã vận đơn, mã đơn viết hoa toàn bộ (`GHN`, `SPXVN`, `SO`) nên không trùng. Không dùng cờ `i`: với `u`, `\p{Lu}` sẽ khớp cả chữ thường. */
const TITLE_CASE_WORD = /^\p{Lu}[\p{Ll}\p{M}]+$/u;
const LOWER_CASE_WORD = /^[\p{Ll}\p{M}]+$/u;

/** Cách gọi đứng trước tên viết thường (`chị lan0912…`, `a minh0912…`, `c.lan0912…`). */
const HONORIFIC_BEFORE = /(?<![\p{L}\p{M}\p{Nd}])(?:chị|chi|anh|em|cô|co|chú|chu|bác|bac|ông|ong|bà|ba|dì|di|cậu|cau|c|a|e)[\s.]+$/iu;

/** Cách gọi hay người thân viết dính ngay số (`chồng0912…`, `anh0912…`, `a0912…`): chính từ đó là nhãn của SĐT. */
const KIN_WORD = /^(?:chị|chi|anh|em|cô|co|chú|chu|bác|bac|ông|ong|bà|dì|di|cậu|cau|mợ|thím|chồng|chong|vợ|vo|mẹ|me|bố|bo|má|con|c|a|e)$/u;

/** Chữ viết hoa toàn bộ từ 2 chữ cái: đầu mã vận đơn, mã đơn (`GHN`, `SPXVN`, `SO`). */
const CODE_PREFIX_WORD = /^\p{Lu}{2,}$/u;

const TRAILING_WORD = /[\p{L}\p{M}]+$/u;

/** Ký tự cách giữa các nhóm số: . , - _ / ( ) | \ · • và U+00AD (gạch mềm, NFKC không bỏ). */
const VN_PHONE_SEP = String.raw`[\s.,\-_/()|\\\u00B7\u2022\u00AD]`;

/**
 * Ứng viên SĐT Việt Nam trong chữ tự do: đầu 0 / 84 / +84 / 0084 rồi 8–10 chữ số, giữa các chữ số cho tối đa 3 ký tự cách (VN_PHONE_SEP), không dính
 * chữ số trước hay sau, không bắt đầu giữa một số tiền (`125.000 | 300.000` không cho SĐT bắt đầu ở "000"). Ô "0 |" của bảng tiền do `zeroCellIsPhone`
 * xét, chữ đứng liền trước do `phoneAfterLetters` xét. Không che số không đầu 0 (`901 234 567`): trùng số tiền. Mã số thuế 10 số đầu 0 bị che nhầm là chấp nhận được. Hẹp hơn
 * `maskPhoneLikeRuns` có chủ ý: màn kế toán phải còn đọc được mã giao dịch ngân hàng (FT26270…), số tiền và mã đơn để đối soát.
 */
const VN_PHONE_IN_TEXT = new RegExp(String.raw`(?<!\p{Nd}|\p{Nd}[.,])(?:\+?84|0084|0)(?:${VN_PHONE_SEP}{0,3}\p{Nd}){8,10}(?!\p{Nd})`, 'gu');

/** Số 0 đứng riêng rồi dấu "|": thường là ô bảng tiền (`SL 0 | 12.500.000đ`, `CK 0 | 125.000 | 30.000`). */
const ZERO_CELL = /^0\s*\|/u;
const DIGITS_GO_ON = new RegExp(String.raw`^${VN_PHONE_SEP}{1,3}\p{Nd}`, 'u');

/** Dãy bắt đầu bằng ô "0 |" chỉ là SĐT khi đúng 10 chữ số như SĐT di động và dãy số không còn nối tiếp phía sau (bảng tiền nhiều cột). */
function zeroCellIsPhone(run: string, after: string): boolean {
  return run.replace(/\D/g, '').length === 10 && !DIGITS_GO_ON.test(after);
}

/**
 * SĐT dính liền sau chữ (`before` là phần chữ đứng trước) có phải SĐT không. Che khi chữ liền trước là: nhãn SĐT (`sdt`, `Zalo`…), tên viết hoa chữ
 * đầu (`chị Lan0912…`), cách gọi hay người thân (`chồng0912…`), hoặc từ viết thường ngay sau cách gọi (`chị lan0912…`). Giữ khi là chữ viết hoa toàn
 * bộ (`GHN0912…`, `SPXVN84…`, `SO0912…`) hay chữ thường khác (`abcsdt0912…`), và khi từ đó dính chữ số phía trước (`1Lan0912…`): không phân biệt được
 * với mã vận đơn, mã đơn. `strict`: chỉ giữ chữ viết hoa toàn bộ từ 2 chữ cái.
 */
function phoneAfterLetters(before: string, strict: boolean): boolean {
  const word = TRAILING_WORD.exec(before)?.[0];
  if (!word) return true;
  if (strict) return !CODE_PREFIX_WORD.test(word);
  const rest = before.slice(0, -word.length);
  if (/\p{Nd}$/u.test(rest)) return false;
  if (PHONE_LABEL_WORD.test(word) || TITLE_CASE_WORD.test(word)) return true;
  if (!LOWER_CASE_WORD.test(word)) return false;
  return KIN_WORD.test(word) || HONORIFIC_BEFORE.test(rest);
}

/** Đủ dài cho "cách gọi + tên + nhãn" đứng trước SĐT; xét cả chữ phía trước thì mỗi SĐT tốn công theo độ dài cả ghi chú. */
const BEFORE_WINDOW = 64;

/**
 * Che SĐT VN trong chữ tự do, giữ 3 chữ số cuối và ký tự cách. Ngày đủ năm giữ nguyên. `strict` cho chữ gửi ra hệ thống ngoài (ghi chú Pancake): SĐT
 * dính chữ nào cũng che, trừ chữ viết hoa toàn bộ từ 2 chữ cái (đầu mã vận đơn, mã đơn).
 */
export function maskVnPhonesInText(text: string, opts: { strict?: boolean } = {}): string {
  const strict = opts.strict === true;
  const normalized = text.normalize('NFKC');
  const masked = maskKeepingDates(normalized, (t) => {
    const re = new RegExp(VN_PHONE_IN_TEXT.source, VN_PHONE_IN_TEXT.flags);
    let out = '';
    let last = 0;
    for (let m = re.exec(t); m; m = re.exec(t)) {
      const run = m[0];
      const end = m.index + run.length;
      // Ô "0 |" của bảng tiền: bỏ số 0 đó, dò tiếp từ ký tự sau (SĐT có thể nằm ở ô kế: `CK 0 | 0912…`).
      if (ZERO_CELL.test(run) && !zeroCellIsPhone(run, t.slice(end))) {
        re.lastIndex = m.index + 1;
        continue;
      }
      if (!run.startsWith('+') && !phoneAfterLetters(t.slice(Math.max(0, m.index - BEFORE_WINDOW), m.index), strict)) continue;
      out += t.slice(last, m.index) + keepLast3Digits(run);
      last = end;
    }
    return out + t.slice(last);
  });
  // Không có số nào bị che thì trả CHÍNH chuỗi vào: chuẩn hoá NFKC chỉ để dò số, không được đổi chữ của người viết ("…" thành "...", "①" thành "1").
  return masked === normalized ? text : masked;
}

/**
 * Che một SĐT đã biết (của chính khách trên đơn) trong chữ tự do, kể cả khi viết thiếu số 0 / 84 đầu (`912 345 678`) mà `maskVnPhonesInText` bỏ qua
 * vì trùng số tiền. Giữ 3 chữ số cuối và ký tự cách. SĐT dưới 8 chữ số sau khi bỏ đầu số thì không che (dễ trùng số khác).
 */
export function maskKnownPhoneInText(text: string, phone: string | null | undefined): string {
  let digits = (phone ?? '').normalize('NFKC').replace(/\D/g, '');
  if (digits.startsWith('0084')) digits = digits.slice(4);
  else if (digits.startsWith('84') && digits.length >= 11) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < 8 || digits.length > 10) return text;
  const body = [...digits].join(`${VN_PHONE_SEP}{0,3}`);
  const re = new RegExp(String.raw`(?<!\p{Nd})(?:(?:\+?84|0084|0)${VN_PHONE_SEP}{0,3})?${body}(?!\p{Nd})`, 'gu');
  return text.normalize('NFKC').replace(re, keepLast3Digits);
}


/**
 * Ẩn lời chúc riêng tư trong dòng ghi chú đơn hoa (`composeFlowerNote`: `thiệp: «…»`). Chỉ trong MỘT dòng (không vượt qua xuống dòng): lời chúc đã bị
 * `composeFlowerNote` đổi \n thành " / " nên luôn nằm trên dòng đầu, còn ghi chú của khách nằm ở dòng sau và phải được giữ nguyên. Lazy tới dấu » đứng trước
 * `;` hoặc cuối dòng, nên lời chúc có dấu » (đơn cũ, trước khi `composeFlowerNote` đổi » thành ") cũng không lộ phần sau.
 * Dùng chung cho danh sách đơn và CSV xuất của vai trò bị giới hạn.
 */
export function hideFlowerCardInNote(note: string): string {
  return note.replace(/thiệp: «[^\n]*?»(?=;|$)/gm, 'thiệp: «đã ẩn»');
}
