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

/** Chữ tự do (ghi chú đơn): mỗi dãy giống SĐT / số tài khoản chỉ giữ 3 chữ số cuối, ký tự cách giữ nguyên (`0912-345-678` → `****-***-678`). */
export function maskPhoneLikeRuns(text: string): string {
  return text.normalize('NFKC').replace(PHONE_LIKE_RUN_ALL, (run) => {
    let keep = 3;
    return [...run]
      .reverse()
      .map((ch) => (/\p{Nd}/u.test(ch) ? (keep-- > 0 ? ch : '*') : ch))
      .reverse()
      .join('');
  });
}

/**
 * Nhãn SĐT khách hay viết dính liền số (`sdt0912…`, `ĐTDĐ0912…`, `số0912…`, `Zalo0912…`, `gọi0912…`). Nhãn phải đứng đầu từ: đuôi mã vận đơn hay mã
 * hàng trùng nhãn (`VNLH0912…`) không được tính. `so` không dấu không là nhãn: trùng mã đơn bán `SO0912…`.
 */
const PHONE_LABEL = String.raw`(?:s[dđ]t|s[oố][dđ]t|số|[dđ]t[dđ][dđ]|[dđ][dđ]|[dđ]th?|tel|phone|mobile|hotline|zalo|lh|gọi|goi|call)`;

/** Ký tự cách giữa các nhóm số: . , - _ / ( ) | \ · • và U+00AD (gạch mềm, NFKC không bỏ). */
const VN_PHONE_SEP = String.raw`[\s.,\-_/()|\\\u00B7\u2022\u00AD]`;

/**
 * SĐT Việt Nam viết trong chữ tự do: đầu 0 / 84 / +84 / 0084 rồi 8–10 chữ số, giữa các chữ số cho tối đa 3 ký tự cách (VN_PHONE_SEP). Không che khi
 * liền sau chữ hoặc chữ số (mã vận đơn `SPXVN0123456789`, `GHN0912…`), trừ khi phần chữ đó là nhãn SĐT (PHONE_LABEL); `GHN 0912…` có dấu cách nên vẫn
 * che. Không che số không đầu 0 (`901 234 567`): trùng số tiền. Mã số thuế 10 số đầu 0 bị che nhầm là chấp nhận được. Hẹp hơn `maskPhoneLikeRuns`
 * có chủ ý: màn kế toán phải còn đọc được mã giao dịch ngân hàng (FT26270…), số tiền và mã đơn để đối soát.
 */
const VN_PHONE_IN_TEXT = new RegExp(
  String.raw`(?:(?<![\p{L}\p{Nd}])|(?<=(?<![\p{L}\p{Nd}])${PHONE_LABEL}))(?:\+?84|0084|0)(?:${VN_PHONE_SEP}{0,3}\p{Nd}){8,10}(?!\p{Nd})`,
  'giu',
);

/** Che SĐT VN trong chữ tự do, giữ 3 chữ số cuối và ký tự cách. */
export function maskVnPhonesInText(text: string): string {
  return text.normalize('NFKC').replace(VN_PHONE_IN_TEXT, (run) => {
    let keep = 3;
    return [...run]
      .reverse()
      .map((ch) => (/\p{Nd}/u.test(ch) ? (keep-- > 0 ? ch : '*') : ch))
      .reverse()
      .join('');
  });
}
