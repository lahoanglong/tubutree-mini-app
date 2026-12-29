// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompareItem } from '@tubutree/app-core/api/product-compare';
import { BrandGrid } from '@/components/catalog/brand-grid';
import { render, type Rendered } from '@/test-utils/dom';
import { PdpCompare } from './pdp-compare';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const item = (slug: string, name: string): CompareItem =>
  ({ productId: slug, slug, name, brand: 'Tubu', thumbnail: null, price: 100_000, variationName: '1L', size: null, unitPrice: null, keyIngredients: [] }) as CompareItem;

describe('Tên món đọc được', () => {
  it('bảng so sánh: hai món chỉ khác dung tích ở cuối tên hiện đủ, không cắt ba chấm', () => {
    const names = ['Nước ngâm rửa thực phẩm Fuwa3e 3,8L', 'Nước ngâm rửa thực phẩm Fuwa3e 1L'];
    mounted = render(<PdpCompare data={{ current: item('a', 'a'), others: names.map((n, i) => item(`o${i}`, n)) }} />);
    const heads = [...mounted.container.querySelectorAll('th[scope="col"] span')].slice(1);
    expect(heads.map((h) => h.textContent)).toEqual(names);
    for (const h of heads) expect(h.className).not.toContain('line-clamp');
  });

  it('Mua kèm: tên món được xuống ba dòng ở cả hai app', () => {
    for (const css of ['../../../components/mini/mini.css', '../../../../../miniapp/src/css/add-on-row.css']) {
      const rule = /\.tubu-addon-tile-name \{[^}]*\}/.exec(readFileSync(resolve(__dirname, css), 'utf8'))![0];
      expect(rule).toContain('-webkit-line-clamp: 3;');
    }
  });

  it('chip thương hiệu: "Le Plateau Coffee" được ba dòng', () => {
    const brands = [{ brand: 'Le Plateau Coffee', count: 2 }, ...[1, 2, 3, 4].map((n) => ({ brand: `Nhãn ${n}`, count: n }))];
    mounted = render(<BrandGrid brands={brands} onSelect={vi.fn()} />);
    const label = [...mounted.container.querySelectorAll<HTMLElement>('[data-brand-label]')].find((e) => e.textContent === 'Le Plateau Coffee')!;
    expect(label.style.getPropertyValue('-webkit-line-clamp')).toBe('3');
  });
});
