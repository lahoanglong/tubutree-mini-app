// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { productCardView } from '@tubutree/app-core/commerce/product-card-view';
import { click } from '@/test-utils/dom';
import { mount } from './harness';
import { ComboCard, type ComboCardItem } from './combo-card';
import { PdpRefillOffer } from './pdp-refill-offer';
import { ProductTile } from './product-tile';

const view = productCardView({
  product: { id: 'p1', slug: 's', name: 'Serum', brand: 'Tubu', thumbnail: null, basePrice: 52_000, salePrice: null, isFeatured: false, inStock: true, reviewCount: 0, ratingAvg: 0, sold: 0 },
  variant: 'line',
  now: 0,
});
const item = (i: number): ComboCardItem => ({
  id: `p${i}`, slug: `sp-${i}`, name: `Sản phẩm số ${i}`, brandLine: null, price: 100000, compareAt: null, discountPct: 0,
  isFlash: false, isDeal: false, imageBadge: null, label: null, meta: null, stock: 'in', stockText: null, rank: null,
  spoken: { price: 'Giá 100.000đ', stock: null, badges: null }, thumbnail: null,
});
const q = (id: string) => document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => document.body.replaceChildren());

describe('một kiểu dòng món (web)', () => {
  it('thẻ line: nút nằm ở hàng giá dưới tên, không chiếm cột cạnh tên', () => {
    for (const props of [{ action: <button type="button">Mua ngay</button> }, { onAdd: () => {} }]) {
      const c = mount(<ProductTile view={view} variant="line" href="/san-pham/s" {...props} />).container;
      const foot = c.querySelector('[data-ds-part="foot"]')!;
      expect(c.querySelector('[data-ds-part="body"]')!.contains(foot)).toBe(true);
      expect(foot.querySelector('button')).not.toBeNull();
      expect(foot.querySelector('[data-ds-part="price"]')).not.toBeNull();
      document.body.replaceChildren();
    }
  });

  it('thẻ Refill có ảnh: tên chiếm hết bề ngang, nút cùng hàng giá', () => {
    const offer = { slug: 'tui', productId: 'r', variationId: 'v', name: 'Túi Refill', price: 200000, title: 'Chọn túi', meta: '200.000đ', addAria: '+ Thêm Túi', comparison: null };
    const c = mount(<PdpRefillOffer view={offer} surface="landing" busy={false} onAdd={() => {}} thumbnail="chai.jpg" compactLine={{ title: 'Refill Nước rửa chén', saving: null, bottle: 'Thay cho Nước rửa chén', price: '200.000đ' }} />).container;
    expect(c.querySelector('img')).not.toBeNull();
    const foot = c.querySelector('.tubu-refill-offer-foot')!;
    expect(foot.querySelector('[data-testid="pdp-refill-add"]')).not.toBeNull();
    expect(foot.querySelector('[data-testid="pdp-refill-line-price"]')).not.toBeNull();
    expect(foot.querySelector('[data-testid="pdp-refill-line-bottle"]')).toBeNull();
  });

  it('combo itemRows: mỗi món có ảnh, tên 2 dòng, giá; cả khi không giảm; chạm món gọi onItemOpen', () => {
    const onItemOpen = vi.fn();
    const items = [1, 2, 3, 4].map(item);
    mount(<ComboCard title="Bộ Tết" items={items} pct={0} total={400000} comboTotal={400000} onAddAll={() => {}} itemRows onItemOpen={onItemOpen} />);
    expect(q('combo-item-price')).toHaveLength(4);
    expect(q('combo-thumb')).toHaveLength(4);
    expect(q('combo-summary')).toHaveLength(0);
    const name = q('combo-item-name')[0]!;
    expect(name.style.whiteSpace).not.toBe('nowrap');
    expect(name.style.webkitLineClamp).toBe('2');
    click(q('combo-item-price')[0]!.querySelector('button')!);
    expect(onItemOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
  });
});
