/**
 * Bộ dò tĩnh cho khuôn "sáng và không tràn" ở trang mua sắm công khai (điện thoại 375px). Đọc chữ của tệp .tsx, không chạy trình duyệt: chặn lỗi hay gặp nhất
 * ngay lúc viết (bề rộng cố định quá khổ, mảng nền tối đặc, lớp phủ tối nặng). Đo thật (cuộn ngang, tương phản vẽ ra) vẫn do e2e.
 */

/** 375px trừ đệm hai bên 16px. Phần tử cố định rộng hơn thế thì gây cuộn ngang trừ khi nằm trong vùng cuộn. */
export const MAX_FIXED_WIDTH_PX = 343;

export interface Hit {
  line: number;
  text: string;
}

const lines = (src: string) => src.split('\n');
const collect = (src: string, re: RegExp, keep: (m: RegExpExecArray) => boolean = () => true): Hit[] => {
  const out: Hit[] = [];
  lines(src).forEach((l, i) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(l))) if (keep(m)) out.push({ line: i + 1, text: m[0].trim() });
  });
  return out;
};

/** `w-screen`, hoặc `w-[Npx]` / `min-w-[Npx]` với N lớn hơn bề rộng điện thoại. */
export function oversizedWidths(src: string): Hit[] {
  return [
    ...collect(src, /(?:^|[\s"'`])w-screen\b/g),
    ...collect(src, /(?:^|[\s"'`])(?:min-)?w-\[(\d{3,4})px\]/g, (m) => Number(m[1]) > MAX_FIXED_WIDTH_PX),
  ].sort((a, b) => a.line - b.line);
};

/** Nền tối ĐẶC (không độ trong suốt): bg-black, bg-stone-900/950, bg-slate/gray/zinc/neutral-900, nền hex rất tối. */
export function darkSolidSurfaces(src: string): Hit[] {
  return collect(src, /(?:^|[\s"'`])(?:bg-black|bg-(?:stone|slate|gray|zinc|neutral)-(?:900|950)|bg-\[#(?:0|1)[0-9a-fA-F]{5}\]|bg-\[(?:color:)?var\(--color-bg-inverse\)\])(?![\w/-])/g);
}

/** Lớp phủ tối nặng: nền đen/xám đậm với độ đục từ 60% trở lên, kể cả token phủ tối của tokens.css (scrim 60%, sheet-scrim 70%, lightbox 90%). */
export function heavyDarkOverlays(src: string): Hit[] {
  return [
    ...collect(src, /(?:^|[\s"'`])bg-(?:black|stone-900|stone-950)\/(\d{2,3})\b/g, (m) => Number(m[1]) >= 60),
    ...collect(src, /(?:^|[\s"'`])bg-\[(?:color:)?var\(--color-bg-(?:scrim|sheet-scrim|lightbox)\)\]/g),
  ].sort((a, b) => a.line - b.line);
}
