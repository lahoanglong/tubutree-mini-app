import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * UX-28 và UX-29: trang có thanh dính đáy chừa đáy theo chiều cao thật của thanh (`--sticky-bar-h`, do StickyActionBar đo, đã gồm vùng an toàn),
 * không phải một số cứng. Thanh cao hơn 96px (lời báo hiện thêm, vùng an toàn của iPhone có thanh Home) thì dòng cuối không còn nằm dưới thanh.
 */
const read = (file: string) => readFileSync(resolve(__dirname, file), 'utf8');

describe('đáy trang theo --sticky-bar-h', () => {
  it('trang sản phẩm: đệm đáy là chiều cao thanh cộng một bậc khoảng cách 8px (chưa đo thì 96px), không còn 96 cứng', () => {
    const src = read('product-detail.tsx');
    expect(src).toContain("paddingBottom: 'calc(var(--sticky-bar-h, 96px) + var(--space-stack-sm))'");
    expect(src).not.toMatch(/page page-bleed[^\n]*paddingBottom: 96\b/);
  });

  it('trang thanh toán: đệm đáy là chiều cao thanh cộng 8px (chưa đo thì 96px + vùng an toàn)', () => {
    expect(read('checkout.tsx')).toContain("paddingBottom: 'calc(var(--sticky-bar-h, calc(96px + var(--safe-bottom))) + var(--space-stack-sm))'");
  });

  it('Đổi rác khi chưa đăng nhập hoặc chưa có SĐT: hai dòng quà cuối trang không nằm dưới thanh đăng nhập', () => {
    expect(read('recycle.tsx')).toContain("paddingBottom: bar ? 'calc(var(--sticky-bar-h, 9rem) + var(--space-gutter))'");
  });

  it('giỏ: thanh Hoàn tác đứng trên chân giỏ theo --sticky-bar-h (giỏ trống vẫn 80)', () => {
    const src = read('cart.tsx');
    expect(src).toContain("bottom: empty ? 80 : 'calc(var(--sticky-bar-h, 224px) + var(--space-inline-md))'");
    expect(src).not.toMatch(/bottom: empty \? 80 : 236/);
  });
});
