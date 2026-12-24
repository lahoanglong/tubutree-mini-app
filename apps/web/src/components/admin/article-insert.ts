/** Khối người viết chèn được bằng nút; đều nằm trong danh sách thẻ máy chủ giữ lại. */
export type InsertKind = 'h2' | 'h3' | 'p' | 'ul' | 'ol';

/** Thay `[from, to)` bằng `text`, rồi đặt vùng chọn (tính trên chuỗi mới). */
export interface TextEdit {
  from: number;
  to: number;
  text: string;
  selStart: number;
  selEnd: number;
}

interface El {
  tag: string;
  from: number;
  to: number;
  innerFrom: number;
  innerTo: number;
  closed: boolean;
  parent: El | null;
}

/** `el` null là một dòng chữ nằm ngoài mọi thẻ khối. */
interface Unit {
  from: number;
  to: number;
  el: El | null;
}

const BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'figure', 'figcaption', 'blockquote', 'div', 'section']);
const CLOSES_P = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'figure', 'blockquote', 'div', 'section']);
const TEXT_BLOCK = /^(?:p|h[1-6])$/;
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9]*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
/** Thẻ sản phẩm, thẻ địa điểm và ảnh phải đứng riêng một đoạn: đổi loại đoạn là mất chúng. */
const FIXED = /\{\{|<img\b/i;

function scan(html: string): El[] {
  const all: El[] = [];
  const open: El[] = [];
  const closeFrom = (index: number, innerTo: number, to: number, closed: boolean) => {
    for (const el of open.splice(index)) {
      el.innerTo = innerTo;
      el.to = to;
      el.closed = closed;
    }
  };
  for (const m of html.matchAll(TAG)) {
    const tag = m[2]?.toLowerCase();
    if (!tag || !BLOCK.has(tag)) continue;
    const end = m.index + m[0].length;
    if (m[1]) {
      const index = open.map((el) => el.tag).lastIndexOf(tag);
      if (index >= 0) closeFrom(index, m.index, end, true);
      continue;
    }
    if (CLOSES_P.has(tag) && open.at(-1)?.tag === 'p') closeFrom(open.length - 1, m.index, m.index, false);
    const el: El = { tag, from: m.index, to: html.length, innerFrom: end, innerTo: html.length, closed: false, parent: open.at(-1) ?? null };
    all.push(el);
    open.push(el);
  }
  return all;
}

/** Các khối ở gốc bài và từng dòng chữ nằm ngoài khối, theo thứ tự. */
function unitsOf(html: string, els: readonly El[]): Unit[] {
  const units: Unit[] = [];
  const loose = (from: number, to: number) => {
    const chunk = html.slice(from, to);
    // Có thẻ hay ghi chú thì chúng có thể trải nhiều dòng: coi cả cụm là một, tách theo dòng sẽ cắt đôi thẻ.
    for (const line of chunk.matchAll(chunk.includes('<') ? /^[\s\S]+$/g : /[^\n]+/g)) {
      const text = line[0].trim();
      if (text === '') continue;
      const start = from + line.index + line[0].indexOf(text);
      units.push({ from: start, to: start + text.length, el: null });
    }
  };
  let pos = 0;
  for (const el of els) {
    if (el.parent) continue;
    loose(pos, el.from);
    units.push({ from: el.from, to: el.to, el });
    pos = el.to;
  }
  loose(pos, html.length);
  return units;
}

const innerOf = (html: string, el: El) => html.slice(el.innerFrom, el.innerTo);

/** Nội dung từng dòng của khối khi đổi sang loại khác; null là khối không đổi được. */
function linesOf(html: string, unit: Unit, els: readonly El[]): string[] | null {
  const { el } = unit;
  if (FIXED.test(html.slice(unit.from, unit.to))) return null;
  if (!el) return [html.slice(unit.from, unit.to)];
  if (!el.closed) return null;
  if (TEXT_BLOCK.test(el.tag)) return [innerOf(html, el).trim()];
  if (el.tag !== 'ul' && el.tag !== 'ol') return null;
  const inside = els.filter((x) => x !== el && x.from >= el.from && x.to <= el.to);
  if (inside.some((x) => x.tag !== 'li' || x.parent !== el)) return null;
  const between = inside.map((li, i) => html.slice(i === 0 ? el.innerFrom : inside[i - 1]!.to, li.from)).join('') + html.slice(inside.at(-1)?.to ?? el.innerFrom, el.innerTo);
  if (between.trim() !== '') return null;
  return inside.map((li) => innerOf(html, li).trim());
}

const listOf = (kind: 'ul' | 'ol', lines: readonly string[]) => `<${kind}>\n${lines.map((l) => `  <li>${l}</li>`).join('\n')}\n</${kind}>`;
const render = (kind: InsertKind, lines: readonly string[]) => (kind === 'ul' || kind === 'ol' ? listOf(kind, lines) : lines.map((l) => `<${kind}>${l}</${kind}>`).join('\n'));

/** Đặt `block` thành khối riêng sau khối đang chứa con trỏ; khối đang trống thì thay luôn. */
function place(html: string, caret: number, els: readonly El[], block: string, caretIn: number): TextEdit {
  const unit = unitsOf(html, els).find((u) => u.from < caret && caret <= u.to);
  const at = (from: number, to: number, text: string, lead: number): TextEdit => ({ from, to, text, selStart: from + lead + caretIn, selEnd: from + lead + caretIn });
  if (unit?.el?.closed && TEXT_BLOCK.test(unit.el.tag) && innerOf(html, unit.el).trim() === '') return at(unit.from, unit.to, block, 0);
  const pos = unit ? unit.to : caret;
  const before = pos > 0 && html[pos - 1] !== '\n' ? '\n' : '';
  const after = pos < html.length && html[pos] !== '\n' ? '\n' : '';
  return at(pos, pos, `${before}${block}${after}`, before.length);
}

/** Con trỏ đang ở một dòng của danh sách cùng loại: thêm dòng ngay dưới. */
function nextItem(html: string, caret: number, els: readonly El[], kind: InsertKind): TextEdit | null {
  const li = els.filter((el) => el.tag === 'li' && el.closed && el.from < caret && caret <= el.to).at(-1);
  if (!li || li.parent?.tag !== kind) return null;
  const text = '\n  <li></li>';
  const sel = li.to + text.length - '</li>'.length;
  return { from: li.to, to: li.to, text, selStart: sel, selEnd: sel };
}

/**
 * Nút định dạng của ô HTML. Không chọn chữ: thêm khối trống sau khối đang đứng, con trỏ nằm trong thẻ. Có chọn chữ: đổi loại cả các đoạn chứa vùng chọn.
 * Luôn làm trên nguyên khối ở gốc bài nên không cắt đôi thẻ; khối không đổi được (bảng, ảnh, thẻ sản phẩm) thì giữ nguyên và thêm khối trống phía sau.
 */
export function insertBlock(html: string, start: number, end: number, kind: InsertKind): TextEdit {
  const els = scan(html);
  if (end > start) {
    const hit = unitsOf(html, els).filter((u) => u.from < end && u.to > start);
    const lines = hit.map((u) => linesOf(html, u, els));
    const first = hit[0];
    const last = hit.at(-1);
    const kept = lines.flatMap((l) => l ?? []).filter((l) => l !== '');
    if (first && last && kept.length > 0 && lines.every((l) => l !== null)) {
      const text = render(kind, kept);
      return { from: first.from, to: last.to, text, selStart: first.from, selEnd: first.from + text.length };
    }
  }
  const item = nextItem(html, end, els, kind);
  if (item) return item;
  const block = render(kind, ['']);
  return place(html, end, els, block, block.indexOf('></') + 1);
}

/** Danh sách chèn rồi bỏ trống: máy chủ tự bỏ đoạn và tiêu đề rỗng nhưng giữ `<ul></ul>`, khách sẽ thấy khoảng hở. */
export const dropEmptyLists = (html: string): string => html.replace(/<(ul|ol)>\s*(?:<li>\s*<\/li>\s*)*<\/\1>/g, '');

/** Thẻ sản phẩm giữa bài: phải là một đoạn riêng ở gốc bài, nếu không trang khách in nguyên chữ `{{product:…}}`. */
export function insertProduct(html: string, caret: number, slug: string): TextEdit {
  const block = `<p>{{product:${slug}}}</p>`;
  return place(html, caret, scan(html), block, block.length);
}
