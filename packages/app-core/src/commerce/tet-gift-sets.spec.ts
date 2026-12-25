import { describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '../api/catalog';
import type { HttpClient } from '../http';
import { fetchTetGiftSets, tetGiftGroups, tetGiftProducts, type TetGiftSetDTO } from './tet-gift-sets';

const NOW = Date.parse('2027-01-05T03:00:00Z');
const product = (id: string, price: number): ProductCard =>
  ({ id, slug: `sp-${id}`, name: `Món ${id}`, thumbnail: null, basePrice: price, salePrice: null, inStock: true }) as ProductCard;
const line = (id: string, price: number, quantity = 1) => ({ productId: id, variationId: `v-${id}`, quantity, product: product(id, price) });
const set = (over: Partial<TetGiftSetDTO> = {}): TetGiftSetDTO => ({
  id: 'under500k-partner',
  recipient: 'partner',
  budget: 'under500k',
  items: [line('a', 100_000), line('b', 80_000, 2)],
  total: 260_000,
  ...over,
});
const title = (r: string) => `Bộ ${r}`;

describe('tetGiftGroups', () => {
  const reply = {
    enabled: true,
    sets: [set({ id: 'x', budget: '500k-1m', recipient: 'family', total: 600_000 }), set(), set({ id: 'under500k-family', recipient: 'family' })],
  };

  it('nhóm theo mức tiền từ thấp lên cao, giữ đúng dòng giỏ và tổng', () => {
    const groups = tetGiftGroups(reply, null, NOW, title);
    expect(groups.map((g) => [g.budget, g.sets.length])).toEqual([['under500k', 2], ['500k-1m', 1]]);
    const first = groups[0]!.sets[0]!;
    expect(first).toMatchObject({ id: 'under500k-partner', title: 'Bộ partner', total: 260_000 });
    expect(first.lines).toEqual([{ variationId: 'v-a', quantity: 1 }, { variationId: 'v-b', quantity: 2 }]);
    expect(first.items[1]!.name).toBe('Món b × 2');
  });

  it('lọc theo người nhận; mức không còn bộ nào thì không có nhóm', () => {
    expect(tetGiftGroups(reply, 'partner', NOW, title).map((g) => g.budget)).toEqual(['under500k']);
  });

  it('cờ tắt, chưa có dữ liệu hay bộ hỏng: không vẽ gì', () => {
    expect(tetGiftGroups(undefined, null, NOW, title)).toEqual([]);
    expect(tetGiftGroups({ ...reply, enabled: false }, null, NOW, title)).toEqual([]);
    expect(tetGiftGroups({ enabled: true, sets: [set({ items: [line('a', 1000)] })] }, null, NOW, title)).toEqual([]);
  });

  it('danh sách cho Google: mỗi món một lần, tên gốc không kèm số lượng', () => {
    expect(tetGiftProducts(reply)).toEqual([{ slug: 'sp-a', name: 'Món a' }, { slug: 'sp-b', name: 'Món b' }]);
    expect(tetGiftProducts({ ...reply, enabled: false })).toEqual([]);
  });
});

it('gọi đúng đường dẫn, không kèm phiên khách', async () => {
  const get = vi.fn().mockResolvedValue({ enabled: false, sets: [] });
  await fetchTetGiftSets({ get } as unknown as HttpClient);
  expect(get).toHaveBeenCalledWith('/bundles/tet-gift-sets', { anonymous: true });
});
