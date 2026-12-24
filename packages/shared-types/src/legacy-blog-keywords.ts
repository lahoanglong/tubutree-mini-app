/**
 * Từ khoá chính của các bài blog cũ (blog.tubutree.com) còn được Google tính, để admin được cảnh báo khi soạn bài Cẩm nang trùng chủ đề và hai bài
 * giành từ khoá của nhau. Nguồn: docs/2026-11-30-seo/bao-cao.md và chien-luoc.md (mục 4, giai đoạn 1–3). Sau khi blog cũ dời về Cẩm nang (đợt 3) thì bỏ danh sách này.
 *
 * Gói này vào bundle Mini (WebView cũ): không dùng lookbehind trong regex.
 */
export const LEGACY_BLOG_KEYWORDS: readonly string[] = [
  'nước rửa chén an toàn cho da tay',
  'nước rửa chén sinh học',
  'nước rửa chén hữu cơ',
  'rửa chén bằng máy',
  'gel rửa chén cho máy',
  'nước rửa chén dùng cho máy rửa chén',
  'ngâm rửa rau củ',
  'nước ngâm rau củ quả',
  'nước ngâm rửa rau củ quả',
  'nước ngâm rau an toàn',
  'cách vệ sinh bồn cầu bị ố vàng',
  'sai lầm khi cọ rửa nhà tắm',
  'cách chọn nước lau sàn gỗ',
  'nước lau sàn an toàn cho bé',
  'nước giặt cho máy giặt cửa trước',
  'cách lau bàn thờ ngày tết',
  'dọn nhà đón tết theo 4 tuần',
  'giặt chăn màn cuối năm',
  'quà tết cho bố mẹ',
  'quà tết cà phê',
];

/** Số từ liền nhau chung tối thiểu để coi hai cụm là trùng chủ đề. */
export const LEGACY_OVERLAP_MIN_WORDS = 3;

/** Chữ thường, bỏ dấu ("đ" thành "d"), mỗi cụm ký tự không phải chữ-số là một khoảng cách. */
export function wordsOf(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Có đoạn từ liền nhau dài ít nhất `min` mà cả hai danh sách cùng có. */
function shareRun(a: readonly string[], b: readonly string[], min: number): boolean {
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      let n = 0;
      while (i + n < a.length && j + n < b.length && a[i + n] === b[j + n]) n++;
      if (n >= min) return true;
    }
  }
  return false;
}

/** Các từ khoá blog cũ trùng với `focusKeyword` (so sau khi bỏ dấu và chữ thường; trùng khi có ít nhất 3 từ liền nhau chung). Rỗng nghĩa là không tranh từ khoá. */
export function legacyKeywordOverlap(focusKeyword: string): string[] {
  const focus = wordsOf(focusKeyword);
  if (focus.length < LEGACY_OVERLAP_MIN_WORDS) return [];
  return LEGACY_BLOG_KEYWORDS.filter((k) => shareRun(focus, wordsOf(k), LEGACY_OVERLAP_MIN_WORDS));
}
