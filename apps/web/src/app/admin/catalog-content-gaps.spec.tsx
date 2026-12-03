// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CatalogAuditProductDto } from '@tubutree/shared-types';
import { click, render, type Rendered } from '@/test-utils/dom';

const dl = vi.hoisted(() => ({ csv: vi.fn() }));
vi.mock('./catalog-quality-api', () => ({ downloadCsvText: dl.csv }));

import { CatalogContentGaps } from './catalog-content-gaps';

const p = (over: Partial<CatalogAuditProductDto>): CatalogAuditProductDto => ({
  id: 'p', slug: 'sp', name: 'Sản phẩm 500ml', pancakeId: null, isActive: true, brand: null, thumbnail: 'https://cdn/a.jpg',
  description: '<p>Mô tả đủ dài để không bị coi là sơ sài, có cách dùng: thoa đều rồi xả sạch với nước mát.</p>', shortDesc: 'Ngắn', hasIngredients: true, inStock: true,
  variations: [], ...over,
});
const list = [
  p({ id: '1', slug: 'day-du', name: 'Đầy đủ 500ml' }),
  p({ id: '2', slug: 'thieu-anh', name: 'Thiếu ảnh 500ml', thumbnail: null }),
  p({ id: '3', slug: 'thieu-nhieu', name: 'Thiếu nhiều 500ml', thumbnail: null, hasIngredients: false, shortDesc: null }),
  p({ id: '4', slug: 'an', name: 'Ẩn 500ml', isActive: false, thumbnail: null }),
];

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  dl.csv.mockReset();
});
const mount = (products: readonly CatalogAuditProductDto[]) => {
  const r = render(<CatalogContentGaps products={products} />);
  mounted.push(r);
  return r.container;
};
const chip = (c: HTMLElement, text: string) => Array.from(c.querySelectorAll('button')).find((b) => b.textContent?.startsWith(text))!;

describe('CatalogContentGaps', () => {
  it('đếm theo loại trên sản phẩm đang bán (bỏ sản phẩm ẩn); thiếu nhiều nhất đứng trước', () => {
    const c = mount(list);
    expect(c.textContent).toContain('2 trên 3 sản phẩm đang bán');
    expect(chip(c, 'Thiếu ảnh').textContent).toContain('(2)');
    expect(chip(c, 'Thiếu thành phần').textContent).toContain('(1)');
    const names = Array.from(c.querySelectorAll('[role="listitem"]')).map((li) => li.textContent);
    expect(names[0]).toContain('Thiếu nhiều 500ml');
    expect(names[1]).toContain('Thiếu ảnh 500ml');
    expect(c.textContent).not.toContain('Ẩn 500ml');
  });

  it('lọc theo một mục chỉ giữ sản phẩm thiếu mục đó; xuất CSV đúng số dòng đang lọc', () => {
    const c = mount(list);
    click(chip(c, 'Thiếu thành phần'));
    expect(c.querySelectorAll('[role="listitem"]')).toHaveLength(1);
    click(chip(c, 'Xuất CSV cho chủ'));
    expect(dl.csv).toHaveBeenCalledTimes(1);
    const [csv, name] = dl.csv.mock.calls[0]!;
    expect(String(csv).replace(/^﻿/, '').split('\r\n')).toHaveLength(2);
    expect(String(name)).toMatch(/^tubutree-thieu-noi-dung-\d{8}\.csv$/);
  });

  it('mọi sản phẩm đủ nội dung: báo sạch, nút CSV khoá', () => {
    const c = mount([list[0]!]);
    expect(c.textContent).toContain('đã đủ ảnh, mô tả, thành phần');
    expect((chip(c, 'Xuất CSV cho chủ') as HTMLButtonElement).disabled).toBe(true);
    expect(c.querySelectorAll('[role="listitem"]')).toHaveLength(0);
  });
});
