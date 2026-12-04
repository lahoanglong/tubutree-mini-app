import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// W227: nút của "Hữu ích" và phản hồi của shop (W208) khai vùng chạm trong CSS (bánh cóc px chỉ đếm TSX), nên khoá ở đây: sửa số đo xuống dưới 44px thì đỏ.
const css = readFileSync(resolve(__dirname, 'review-gallery.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (cls: string): string => {
  const m = new RegExp(`(?:^|\\n)\\.${cls}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`thiếu luật .${cls} trong review-gallery.css`);
  return m[1]!;
};
const minHeight = (body: string): number => Number(/(?:^|[;\s])min-height:\s*(\d+)px/.exec(body)?.[1] ?? 0);

describe('review-gallery.css: vùng chạm 44px (W208)', () => {
  it.each(['tubu-review-helpful', 'tubu-review-reply-more'])('.%s cao tối thiểu 44px', (cls) => {
    expect(minHeight(rule(cls))).toBeGreaterThanOrEqual(44);
  });
  it('trạng thái "đã bấm" chỉ đổi chữ (đậm, màu chủ đạo), không đổi kích thước', () => {
    const pressed = rule("tubu-review-helpful[aria-pressed='true']".replace(/[[\]'=]/g, (c) => `\\${c}`));
    expect(pressed).toMatch(/font-weight:\s*700/);
    expect(pressed).not.toMatch(/(?:^|[;\s])(?:min-)?(?:width|height):/);
  });
  it('ô Sắp xếp (W162) vẫn cao tối thiểu 44px', () => {
    expect(minHeight(rule('tubu-review-sort select'.replace(/\s/g, '\\s+')))).toBeGreaterThanOrEqual(44);
  });
});
