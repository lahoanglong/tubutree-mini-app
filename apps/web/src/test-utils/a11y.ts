/**
 * Kiểm tra truy cập tối thiểu trên DOM đã render (jsdom), thay cho axe vì máy không chạy Playwright:
 * điều khiển phải có tên (luật axe `button-name`/`label`/`select-name`/`link-name`) và thứ tự heading
 * (luật `page-has-heading-one`/`heading-order`). CHỈ dùng trong *.spec.tsx.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CONTROLS = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="switch"], [role="radio"], [role="checkbox"]';

function visibleText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof HTMLElement)) return '';
  if (node.getAttribute('aria-hidden') === 'true') return '';
  if (node instanceof HTMLImageElement) return node.alt;
  return Array.from(node.childNodes).map(visibleText).join(' ');
}

/** Tên truy cập của phần tử, theo thứ tự ưu tiên của accname (placeholder KHÔNG được tính là tên). */
export function accessibleName(el: Element): string {
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim();
    if (text) return text;
  }
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria;

  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
    const fromLabels = Array.from(el.labels ?? [])
      .map((l) => visibleText(l).replace(/\s+/g, ' ').trim())
      .join(' ')
      .trim();
    if (fromLabels) return fromLabels;
  } else {
    const text = visibleText(el).replace(/\s+/g, ' ').trim();
    if (text) return text;
  }
  return el.getAttribute('title')?.trim() ?? '';
}

/** Mô tả các điều khiển thiếu tên truy cập (rỗng = đạt). */
export function unnamedControls(root: ParentNode): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>(CONTROLS))
    .filter((el) => el.getAttribute('aria-hidden') !== 'true')
    .filter((el) => !accessibleName(el))
    .map((el) => `<${el.tagName.toLowerCase()}${el.getAttribute('type') ? ` type=${el.getAttribute('type')}` : ''}> ${el.outerHTML.slice(0, 120)}`);
}

const VIETNAMESE_LETTER = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

/**
 * Nút, liên kết và hình trạng thái (`role="img"`) chỉ có biểu tượng, không có chữ nhìn thấy, phải có `aria-label` tiếng Việt
 * (có ít nhất một chữ có dấu); thiếu hoặc ghi tiếng Anh ("Close") là lỗi. Điều khiển `aria-hidden` và biểu tượng thuần trang trí bỏ qua. Rỗng = đạt.
 */
export function iconOnlyControlProblems(root: ParentNode): string[] {
  const hasVietnameseLabel = (el: Element) => VIETNAMESE_LETTER.test(el.getAttribute('aria-label') ?? '');
  const controls = Array.from(root.querySelectorAll<HTMLElement>('button, a[href], [role="button"]'))
    .filter((el) => el.getAttribute('aria-hidden') !== 'true')
    .filter((el) => visibleText(el).trim() === '')
    .filter((el) => !hasVietnameseLabel(el));
  const images = Array.from(root.querySelectorAll<SVGElement>('svg[role="img"]')).filter((el) => el.getAttribute('aria-hidden') !== 'true' && !hasVietnameseLabel(el));
  return [...controls, ...images].map((el) => el.outerHTML.slice(0, 120));
}

/** Danh sách cấp heading theo thứ tự tài liệu. */
export function headingLevels(root: ParentNode): number[] {
  return Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, [role="heading"]')).map((h) =>
    h.getAttribute('aria-level') ? Number(h.getAttribute('aria-level')) : Number(h.tagName.slice(1)),
  );
}

/** Lỗi thứ tự heading: không đúng một h1, hoặc nhảy cấp (vd h1 → h3). Rỗng = đạt. */
export function headingProblems(root: ParentNode): string[] {
  const levels = headingLevels(root);
  const problems: string[] = [];
  const h1s = levels.filter((l) => l === 1).length;
  if (h1s !== 1) problems.push(`cần đúng 1 h1, có ${h1s}`);
  let prev = 0;
  for (const level of levels) {
    if (prev > 0 && level > prev + 1) problems.push(`nhảy cấp h${prev} -> h${level}`);
    prev = level;
  }
  return problems;
}

const px44 = (value: string) => /^\d+(?:\.\d+)?px$/.test(value) && parseFloat(value) >= 44;

let cssHitClasses: ReadonlySet<string> | null = null;
/**
 * Lớp `.tubu-*` mà mini.css (và game-hub.css của Vườn Xanh) tự khai vùng chạm 44px trong luật chỉ một lớp, vd `.tubu-consent-line`, `.tubu-cart-total`: cao (`height`/`min-height`)
 * ≥ 44px VÀ rộng (`width`/`min-width` ≥ 44px hoặc `width: 100%`), để nút chỉ có biểu tượng mà quên bề ngang không lọt. jsdom không nạp CSS nên
 * đọc thẳng file, như bộ kiểm vùng chạm của Mini App đọc declutter.css.
 */
function cssHit44Classes(): ReadonlySet<string> {
  if (cssHitClasses) return cssHitClasses;
  const css = ['../components/mini/mini.css', '../components/game/game-hub.css'].map((f) => readFileSync(resolve(__dirname, f), 'utf8')).join('\n');
  const found = new Set<string>();
  for (const m of css.matchAll(/(?:^|\n)\.([\w-]+)\s*\{([^}]*)\}/g)) {
    const h = /(?:^|[;\s])(?:min-)?height:\s*(\d+)px/.exec(m[2]!);
    const w = /(?:^|[;\s])(?:min-)?width:\s*(\d+)px/.exec(m[2]!);
    const wide = (w !== null && Number(w[1]) >= 44) || /(?:^|[;\s])width:\s*100%/.test(m[2]!);
    if (h && Number(h[1]) >= 44 && wide) found.add(m[1]!);
  }
  cssHitClasses = found;
  return found;
}

let overlayHitClasses: ReadonlySet<string> | null = null;
/**
 * Lớp có `::after` phủ kín cả thẻ (`position: absolute; inset: 0`), vd `.tubu-hub-hit` của thẻ Sảnh Game (game-hub.css), `.tubu-reward-hit` của
 * thẻ quà (member-polish.css): thẻ cao hơn 44px nên vùng chạm là cả thẻ. Đọc luật thật trong CSS: bỏ lớp phủ thì nút chỉ còn chữ tên và kiểm này đỏ.
 */
function cssOverlayHitClasses(): ReadonlySet<string> {
  if (overlayHitClasses) return overlayHitClasses;
  const css = ['../components/game/game-hub.css', '../components/loyalty/member-polish.css'].map((f) => readFileSync(resolve(__dirname, f), 'utf8')).join('\n');
  const found = new Set<string>();
  for (const m of css.matchAll(/(?:^|\n)\.([\w-]+)::after\s*\{([^}]*)\}/g)) {
    if (/(?:^|[;\s])position:\s*absolute\b/.test(m[2]!) && /(?:^|[;\s])inset:\s*0\b/.test(m[2]!)) found.add(m[1]!);
  }
  // Nút trong suốt phủ cả dải Miễn phí giao hàng (`.tubu-freeship-hit`): tự `position: absolute; inset: 0` trong dải `.tubu-freeship[data-cta='true']`
  // cao tối thiểu 44px, nên vùng chạm là cả dải. Cần cả hai luật: bỏ min-height của dải thì nút phủ một dải thấp và kiểm này đỏ.
  const miniCss = readFileSync(resolve(__dirname, '../components/mini/mini.css'), 'utf8');
  const stripRule = /\.tubu-freeship\[data-cta='true'\]\s*\{([^}]*)\}/.exec(miniCss);
  const stripMin = stripRule ? /(?:^|[;\s])min-height:\s*(\d+)px/.exec(stripRule[1]!) : null;
  const hitRule = /(?:^|\n)\.tubu-freeship-hit\s*\{([^}]*)\}/.exec(miniCss);
  if (stripMin && Number(stripMin[1]) >= 44 && hitRule && /(?:^|[;\s])position:\s*absolute\b/.test(hitRule[1]!) && /(?:^|[;\s])inset:\s*0\b/.test(hitRule[1]!)) found.add('tubu-freeship-hit');
  overlayHitClasses = found;
  return found;
}

const hasHit44 = (el: HTMLElement) =>
  Array.from(el.classList).some((c) => cssHit44Classes().has(c) || cssOverlayHitClasses().has(c)) ||
  el.classList.contains('tubu-hit-44-square') ||
  (el.classList.contains('tubu-hit-44') && (/\b(?:min-w-11|w-11)\b/.test(el.className) || px44(el.style.minWidth)));

/**
 * Nút/ô nhập chưa khai vùng chạm 44px (`min-h-11`/`h-11`, `tubu-hit-44-square` vẽ vùng chạm vuông 44px bằng ::after, hoặc `tubu-hit-44` kèm
 * chiều rộng tối thiểu 44px như Chip: ::after của `tubu-hit-44` chỉ giãn theo chiều dọc). jsdom không dàn trang nên kiểm theo lớp Tailwind
 * và style nội tuyến; radio/checkbox bỏ qua vì nhãn bao quanh mới là vùng chạm, liên kết trong đoạn văn bỏ qua (ngoại lệ inline của WCAG 2.5.8).
 * `{ links: true }` quét thêm mọi `a[href]` của gốc: chỉ dùng cho khối mà liên kết là vùng bấm chính (hàng danh sách, nút dạng liên kết), không dùng cho gốc có chữ liên kết trong đoạn văn.
 */
export function smallTouchTargets(root: ParentNode, options: { links?: boolean } = {}): string[] {
  const selector = `button, input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]), select, textarea${options.links ? ', a[href]' : ''}`;
  return Array.from(root.querySelectorAll<HTMLElement>(selector))
    // Ô ẩn khỏi người dùng (vd `<input type="file">` chỉ mở bằng nút khác) không phải vùng chạm.
    .filter((el) => !el.hidden && el.getAttribute('aria-hidden') !== 'true')
    .filter((el) => !/\b(?:min-h-11|h-11)\b/.test(el.className) && !px44(el.style.minHeight) && !hasHit44(el))
    .map((el) => el.outerHTML.slice(0, 120));
}

const FIELDS = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea';

/**
 * Ô nhập/select thiếu nhãn theo đúng luật axe `label` và `select-name`: tên lấy từ <label>, aria-label,
 * aria-labelledby hoặc title; `placeholder` chỉ được axe chấp nhận cho ô chữ (input/textarea), KHÔNG cho select
 * và không có tác dụng với ô ngày giờ (trình duyệt không hiện placeholder). Dùng cho màn admin/merchant, nơi
 * nhiều ô chữ chỉ có placeholder (axe cho qua); khác với `unnamedControls` chặt hơn của web khách.
 */
export function unlabeledFields(root: ParentNode): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FIELDS))
    .filter((el) => el.getAttribute('aria-hidden') !== 'true')
    .filter((el) => {
      if (accessibleName(el)) return false;
      const type = el.getAttribute('type');
      const placeholderCounts = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !/^(date|datetime-local|time|month|week|color|file|range)$/.test(type ?? ''));
      return !(placeholderCounts && el.getAttribute('placeholder')?.trim());
    })
    .map((el) => `<${el.tagName.toLowerCase()}${el.getAttribute('type') ? ` type=${el.getAttribute('type')}` : ''}> ${el.outerHTML.slice(0, 120)}`);
}

/**
 * Khung cuộn ngang bọc bảng phải focus được bằng bàn phím (axe `scrollable-region-focusable`): `tabindex="0"`,
 * kèm `role="region"` + `aria-label` để người dùng đọc màn hình biết đang đứng trong bảng nào. Rỗng = đạt.
 */
export function scrollRegionProblems(root: ParentNode): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>('table'))
    .map((t) => t.parentElement!)
    .filter((box) => /\boverflow-(?:x-)?auto\b/.test(box.className))
    .filter((box) => box.getAttribute('tabindex') !== '0' || box.getAttribute('role') !== 'region' || !box.getAttribute('aria-label')?.trim())
    .map((box) => box.outerHTML.slice(0, 120));
}

/**
 * Điều khiển cùng loại trùng tên truy cập trong một danh sách (WCAG 2.4.6 / 2.5.3): chục nút "Giảm số lượng" y hệt khiến người dùng
 * trình đọc màn hình không biết nút nào của món nào. Chỉ xét nút/liên kết/ô nhập có tên; trả về danh sách tên bị trùng (rỗng = đạt).
 */
export function duplicateControlNames(root: ParentNode): string[] {
  const seen = new Map<string, number>();
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(CONTROLS))) {
    if (el.getAttribute('aria-hidden') === 'true') continue;
    const name = accessibleName(el).replace(/\s+/g, ' ').trim();
    if (name) seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  return Array.from(seen).filter(([, n]) => n > 1).map(([name, n]) => `${name} (x${n})`);
}
