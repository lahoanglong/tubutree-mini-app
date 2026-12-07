import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Vùng bấm tự làm (div/Box/Text có onClick) phải là control thật với bàn phím và trình đọc màn hình (D8-8): có role,
 * thành điểm dừng Tab và nhận Enter/Space. Ở web cách đúng là `<button>`/`<Link>`; nếu buộc phải dùng
 * phần tử chung thì role + tabIndex + onKeyDown. Quét cây JSX của các file tương ứng danh sách D8-8 của Mini App (chi tiết sản phẩm,
 * giờ vàng, giỏ, thanh toán, chi tiết đơn).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = [
  'components/home/flash-sale.tsx',
  'components/flash-price.tsx',
  'components/pdp-selection.tsx',
  'app/san-pham/[slug]/page.tsx',
  'app/san-pham/[slug]/pdp-extras.tsx',
  'app/san-pham/[slug]/pdp-sections.tsx',
  'app/gio-hang/cart-page.tsx',
  'app/thanh-toan/page.tsx',
  'app/tai-khoan/don-hang/[code]/page.tsx',
];

const GENERIC_TAGS = new Set(['div', 'span', 'p', 'li', 'tr', 'section', 'article', 'img']);

function weak(file: string): string[] {
  const src = fs.readFileSync(path.join(here, file), 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bad: string[] = [];
  const visit = (node: ts.Node) => {
    const opening = ts.isJsxSelfClosingElement(node) ? node : ts.isJsxOpeningElement(node) ? node : null;
    if (opening && GENERIC_TAGS.has(opening.tagName.getText(sf))) {
      const props = opening.attributes.properties;
      const names = props.filter(ts.isJsxAttribute).map((a) => a.name.getText(sf));
      const spreadsKeyboard = props.some((p) => ts.isJsxSpreadAttribute(p) && p.expression.getText(sf).includes('rowKeyboardProps'));
      // aria-hidden: lối tắt trang trí cho chuột, đã có control thật cùng đích ngay bên cạnh.
      if (names.includes('onClick') && !names.includes('aria-hidden')) {
        const hasRole = names.includes('role');
        const focusable = names.includes('tabIndex') || spreadsKeyboard;
        const keyed = names.includes('onKeyDown') || spreadsKeyboard;
        if (!hasRole || !focusable || !keyed) {
          const line = sf.getLineAndCharacterOfPosition(opening.getStart(sf)).line + 1;
          bad.push(`${file}:${line} <${opening.tagName.getText(sf)}> role=${hasRole} tab=${focusable} key=${keyed}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return bad;
}

describe('vùng bấm không phải <button> có role + bàn phím (D8-8)', () => {
  it.each(FILES)('%s', (file) => {
    expect(weak(file)).toEqual([]);
  });
});

describe('UX-10: link giữa câu ở /dang-nhap không làm câu vỡ dòng', () => {
  const src = fs.readFileSync(path.join(here, 'app/dang-nhap/page.tsx'), 'utf8');
  const sf = ts.createSourceFile('page.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const sentenceClass = /SENTENCE_LINK\s*=\s*'([^']*)'/.exec(src)?.[1] ?? '';

  /** Mọi <a>/<Link> nằm TRONG một <p> (link giữa câu) và lớp của nó. */
  function linksInParagraphs(): { tag: string; cls: string; text: string }[] {
    const out: { tag: string; cls: string; text: string }[] = [];
    const walk = (n: ts.Node, inP: boolean) => {
      const isP = ts.isJsxElement(n) && n.openingElement.tagName.getText(sf) === 'p';
      if (ts.isJsxElement(n) && inP && ['a', 'Link'].includes(n.openingElement.tagName.getText(sf))) {
        const cls = n.openingElement.attributes.properties.filter(ts.isJsxAttribute).find((a) => a.name.getText(sf) === 'className')?.initializer?.getText(sf) ?? '';
        out.push({ tag: n.openingElement.tagName.getText(sf), cls, text: n.children.map((c) => c.getText(sf)).join('').trim() });
      }
      ts.forEachChild(n, (c) => walk(c, inP || isP));
    };
    walk(sf, false);
    return out;
  }

  it('lớp link giữa câu: inline thường + tubu-hit-44, KHÔNG inline-flex / min-h-11 (làm "Chính sách bảo mật." rớt xuống dòng riêng)', () => {
    expect(sentenceClass).toContain('tubu-hit-44');
    expect(sentenceClass).not.toMatch(/inline-flex|min-h-|\bflex\b|block/);
  });

  it('mọi link trong câu (Mở trên Zalo, Điều khoản, Chính sách bảo mật) dùng SENTENCE_LINK; INLINE_LINK chỉ còn cho nút đứng riêng', () => {
    const links = linksInParagraphs();
    expect(links.map((l) => l.text)).toEqual(expect.arrayContaining(['Mở trên Zalo', 'Điều khoản', 'Chính sách bảo mật']));
    for (const l of links) expect([l.text, l.cls]).toEqual([l.text, '{SENTENCE_LINK}']);
    const uses: string[] = [];
    const visit = (n: ts.Node) => {
      const opening = ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n) ? n : null;
      const cls = opening?.attributes.properties.filter(ts.isJsxAttribute).find((x) => x.name.getText(sf) === 'className')?.initializer?.getText(sf) ?? '';
      if (opening && /\bINLINE_LINK\b/.test(cls)) uses.push(opening.tagName.getText(sf));
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.every((t) => t === 'button')).toBe(true);
  });
});
