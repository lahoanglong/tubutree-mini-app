// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// ProductCard (client, nhiều hook) được thay bằng bản thử: spec này kiểm dữ liệu trang đưa cho thẻ, không kiểm thẻ.
vi.mock('@/components/mini/product-card', () => ({
  PRIORITY_CARDS: 4,
  ProductCard: ({ product, note, priority, shelf, position }: { product: { slug: string; name: string; basePrice: number; salePrice: number | null; inStock: boolean }; note?: string; priority?: boolean; shelf?: string; position?: number }) => (
    <a href={`/san-pham/${product.slug}`} data-card="" data-priority={String(Boolean(priority))} data-shelf={shelf} data-position={position}>
      {product.name}|{product.basePrice}|{product.salePrice}|{String(product.inStock)}
      <span data-partner-badge="">{note}</span>
    </a>
  ),
}));

import { FoodZoneView } from './food-zone-view';

const doc = (el: ReactElement) => new DOMParser().parseFromString(renderToStaticMarkup(el), 'text/html');
const zone = { slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: '10:00' };
const P = (id: string, name: string, basePrice: number, salePrice: number | null = null) => ({ id, slug: id, name, brand: 'Chodeli', thumbnail: null, basePrice, salePrice });
const products = [P('a', 'Cà chua 500g', 9500), P('b', 'Rau muống 1kg', 19000, 15000)];

describe('FoodZoneView (/thuc-pham)', () => {
  it('giao diện chợ tươi, tiêu đề, nhãn đối tác ở đầu trang và trên mọi thẻ món của Chợ Deli', () => {
    const container = doc(<FoodZoneView zone={zone} products={products} now={new Date('2026-12-07T01:00:00Z')} />);
    expect(container.querySelector('[data-zone-theme="fresh-market"]')).not.toBeNull();
    expect(container.querySelector('h1')!.textContent).toBe('Thực phẩm Chợ Deli');
    const badges = Array.from(container.querySelectorAll('[data-partner-badge]')).map((e) => e.textContent);
    expect(badges).toEqual(['Giao bởi Chợ Deli', 'Giao bởi Chợ Deli', 'Giao bởi Chợ Deli']);
    expect(container.querySelectorAll('[data-zone-market] li')).toHaveLength(2);
  });

  it('nhãn chỉ trên món của Chợ Deli: món thương hiệu khác trong cùng khu không mang nhãn', () => {
    const mixed = [...products, { ...P('c', 'Mật ong Linh', 90000), brand: 'Mật ong Linh' }];
    const container = doc(<FoodZoneView zone={zone} products={mixed} now={new Date('2026-12-07T01:00:00Z')} />);
    const cardBadges = Array.from(container.querySelectorAll('[data-zone-market] [data-partner-badge]')).map((e) => e.textContent);
    expect(cardBadges).toEqual(['Giao bởi Chợ Deli', 'Giao bởi Chợ Deli', '']);
    expect(container.querySelectorAll('[data-zone-market] li')).toHaveLength(3);
  });

  it('thẻ nhận đúng dữ liệu: tên, giá gốc, giá khuyến mãi, còn hàng; kệ và vị trí để đếm lượt chạm', () => {
    const container = doc(<FoodZoneView zone={zone} products={products} now={new Date('2026-12-07T01:00:00Z')} />);
    const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-card]'));
    expect(cards.map((c) => c.firstChild!.textContent)).toEqual(['Cà chua 500g|9500||true', 'Rau muống 1kg|19000|15000|true']);
    expect(cards.map((c) => [c.dataset.shelf, c.dataset.position])).toEqual([['foodZone', '1'], ['foodZone', '2']]);
    expect(cards[0]!.getAttribute('href')).toBe('/san-pham/a');
  });

  it('giờ chốt: 08:00 giờ Việt Nam còn mở (đếm ngược), 11:00 đã đóng (giao ngày kia); chưa cấu hình giờ chốt thì dùng 21:00', () => {
    const open = doc(<FoodZoneView zone={zone} products={products} now={new Date('2026-12-07T01:00:00Z')} />);
    expect(open.querySelector('[data-zone-cutoff="open"]')!.textContent).toContain('Đặt trong');
    const closed = doc(<FoodZoneView zone={zone} products={products} now={new Date('2026-12-07T04:00:00Z')} />);
    expect(closed.querySelector('[data-zone-cutoff="closed"]')!.textContent).toContain('giao ngày kia');
    // PO chốt 09/12: giờ chốt Thực phẩm 21:00 khi cấu hình công khai không trả giờ nào.
    const none = doc(<FoodZoneView zone={{ ...zone, cutoff: null }} products={products} now={new Date('2026-12-07T01:00:00Z')} />);
    expect(none.querySelector('[data-zone-cutoff="open"]')!.textContent).toContain('chốt 21:00');
  });

  it('chưa có món: vẫn có đầu trang và nhãn, không lưới', () => {
    const container = doc(<FoodZoneView zone={zone} products={[]} now={new Date()} />);
    expect(container.querySelector('[data-fresh-market-hero]')).not.toBeNull();
    expect(container.querySelector('[data-zone-market]')).toBeNull();
  });

  it('thanh chip: Tất cả + 5 danh mục con, có số món; chip đang chọn có aria-current, bấm lại để bỏ lọc', () => {
    const items = [P('a', 'Cà chua 500g', 9500), P('b', 'Cá hồi 300g', 99000), P('c', 'Trứng gà 10 quả', 35000), P('d', 'Muối biển', 5000)];
    const container = doc(<FoodZoneView zone={zone} products={items} now={new Date()} filter={{ group: 'hai-san' }} />);
    const links = Array.from(container.querySelectorAll('[data-testid="food-filters"] a'));
    expect(links.map((a) => a.textContent)).toEqual(['Tất cả', 'Trứng (1)', 'Hải sản (1)', 'Thịt tươi (0)', 'Trái cây (0)', 'Rau củ (1)']);
    const on = container.querySelector('[data-testid="food-filters"] [aria-current="true"]')!;
    expect(on.textContent).toBe('Hải sản (1)');
    expect(on.getAttribute('href')).toBe('/thuc-pham');
    expect(links[1]!.getAttribute('href')).toBe('/thuc-pham?nhom=trung');
    expect(Array.from(container.querySelectorAll('[data-card]')).map((c) => c.firstChild!.textContent)).toEqual(['Cá hồi 300g|99000||true']);
  });

  it('nhóm không có món: câu riêng của nhóm, vẫn còn thanh chip để đổi mục', () => {
    const container = doc(<FoodZoneView zone={zone} products={products} now={new Date()} filter={{ group: 'trai-cay' }} />);
    expect(container.querySelector('[data-zone-market]')).toBeNull();
    expect(container.body.textContent).toContain('Chưa có món trái cây hôm nay');
    expect(container.querySelector('[data-testid="food-filters"]')).not.toBeNull();
  });
});
