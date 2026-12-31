import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { productCardView, type CardVariant } from '@tubutree/app-core/commerce/product-card-view';
import { tileBodyHeight, TILE_METRICS } from '@tubutree/app-core/commerce/tile-metrics';

vi.mock('zmp-ui', async (orig) => ({ ...(await orig<Record<string, unknown>>()), useNavigate: () => vi.fn() }));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

import { ProductTile } from './product-tile';

const NOW = Date.parse('2026-11-01T05:00:00Z');
const NAME = 'Nước ngâm rửa thực phẩm Fuwa3e 3,8L';
const PRODUCT: ProductCard = {
  id: 'p1', slug: 'x', name: NAME, brand: 'Tubu', thumbnail: null,
  basePrice: 280_000, salePrice: 245_000, isFeatured: false, inStock: true, reviewCount: 0, ratingAvg: undefined, sold: 5_700,
};
const tile = (variant: CardVariant, over: Partial<ProductCard> = {}) =>
  render(<ProductTile view={productCardView({ product: { ...PRODUCT, ...over }, variant, now: NOW })} variant={variant} href="/product/x" />).container;
const part = (c: HTMLElement, name: string) => c.querySelector(`[data-ds-part="${name}"]`) as HTMLElement;
const slot = (c: HTMLElement) => c.querySelector('.tubu-tile-size');
const ghost = (c: HTMLElement) => c.querySelector('.tubu-tile-size-name') as HTMLElement;

describe('ProductTile Mini: dung tích hiện lại khi tên bị cắt', () => {
  it('thẻ lưới: nằm ở dòng "Đã bán", không ở dòng giá; chữ của dòng meta giữ nguyên', () => {
    const c = tile('grid');
    const meta = part(c, 'meta');
    expect(meta.hasAttribute('data-sized')).toBe(true);
    expect(meta.querySelector('.tubu-tile-size')?.getAttribute('data-size')).toBe('3,8L');
    expect(meta.textContent).toBe('Đã bán 5,7k+');
    expect(part(c, 'price').querySelector('.tubu-tile-size')).toBeNull();
    expect(ghost(c).getAttribute('data-name')).toBe(NAME);
    expect(ghost(c).getAttribute('data-size')).toBe('3,8L');
  });

  it.each([
    ['rail-sm', TILE_METRICS.nameCaption],
    ['rail-md', TILE_METRICS.name],
    ['rank', TILE_METRICS.name],
    ['flash', TILE_METRICS.nameFlash],
  ] as const)('%s: nằm cạnh giá gạch; chỉ hiện khi tên cao quá %ipx', (variant, cut) => {
    const c = tile(variant);
    const row = part(c, 'price').querySelector('.tubu-tile-size-row') as HTMLElement;
    expect(row.getAttribute('data-compare')).toBe('280.000đ');
    expect(row.querySelector('.tubu-tile-size')?.getAttribute('data-size')).toBe('3,8L');
    expect(ghost(c).style.getPropertyValue('--tile-size-cut')).toBe(`${cut}px`);
    expect(part(c, 'price').hasAttribute('data-sized')).toBe(true);
    expect(part(c, 'body').style.minHeight).toBe(`${tileBodyHeight(variant, { brand: variant === 'rail-md' })}px`);
  });

  it('không giảm giá thì dòng giá gạch trống, không chừa chỗ cho số gạch', () => {
    const c = tile('flash', { salePrice: null });
    expect(c.querySelector('.tubu-tile-size-row')?.hasAttribute('data-compare')).toBe(false);
  });

  it('nhãn đầu tên cũng nằm trong bản sao (nó chiếm chỗ của tên), mà không thêm chữ vào trang', () => {
    const c = tile('grid', { isFeatured: true });
    const texts = [...ghost(c).querySelectorAll('.tubu-tile-size-text')].map((e) => e.getAttribute('data-text'));
    expect(texts).toEqual(['Tubu chọn', NAME]);
    expect(ghost(c).hasAttribute('data-name')).toBe(false);
    expect(ghost(c).textContent!.trim()).toBe('');
  });

  it('kiểu chữ của bản sao trùng kiểu chữ của tên, để hai bên xuống dòng như nhau', () => {
    for (const variant of ['grid', 'flash'] as const) {
      const c = tile(variant);
      const name = c.querySelector('button.tubu-tile-link > span') as HTMLElement;
      for (const key of ['fontSize', 'fontWeight', 'fontFamily', 'lineHeight'] as const) {
        expect(ghost(c).style[key], `${variant} ${key}`).toBe(name.style[key]);
      }
    }
  });

  it('chỉ để mắt nhìn: trình đọc màn hình đã có đủ tên', () => {
    expect(slot(tile('flash'))?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(slot(tile('grid'))?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('tên không có dung tích, và thẻ dòng 56px: không thêm nút nào', () => {
    expect(slot(tile('grid', { name: 'Son dưỡng có màu' }))).toBeNull();
    expect(slot(tile('flash', { name: 'Son dưỡng có màu' }))).toBeNull();
    expect(slot(tile('line'))).toBeNull();
  });

  it('CSS: ô chữ cao 0 khi tên vừa chỗ, không đủ chỗ thì rớt hẳn, máy không hiểu cqw thì không hiện', () => {
    const css = readFileSync(resolve(__dirname, '../../css/tokens.css'), 'utf8');
    expect(css).toMatch(/\.tubu-tile-size\s*\{\s*display:\s*none;/);
    expect(css).toMatch(/@supports \(width: 1cqw\)/);
    expect(css).toMatch(/\.tubu-tile-size-name::after\s*\{[^}]*content:\s*attr\(data-size\);[^}]*top:\s*var\(--tile-size-cut\);[^}]*bottom:\s*0;[^}]*overflow:\s*hidden;/);
    expect(css).toMatch(/\.tubu-tile-size-row,\s*\.tubu-tile-meta\[data-sized\]\s*\{[^}]*flex-wrap:\s*wrap;[^}]*overflow:\s*hidden;[^}]*pointer-events:\s*none;/);
  });
});
