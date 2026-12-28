import { describe, expect, it, vi } from 'vitest';
import { fetchRestockAlternatives } from '../api/restock-guest';
import type { HttpClient } from '../http';
import { rankRestockAlternatives } from './restock-alternatives';

describe('fetchRestockAlternatives', () => {
  it('lấy cả nhóm, không chỉ vài món bán chạy: món cùng loại bán chậm vẫn về tới nơi xếp', async () => {
    const get = vi.fn().mockResolvedValue({ data: [] });
    await fetchRestockAlternatives({ get } as unknown as HttpClient, 'cat-la');
    expect(get).toHaveBeenCalledWith('/products', expect.objectContaining({ query: expect.objectContaining({ category: 'cat-la', limit: 100 }) }));
  });
});

const card = (name: string, brand = 'Fuwa3e') => ({ name, brand });
const names = (list: { name: string }[]) => list.map((p) => p.name);

describe('rankRestockAlternatives', () => {
  it('nước rửa tay 2L hết hàng: ba món đầu là nước rửa tay, dù món khác bán chạy hơn', () => {
    const bestSeller = [
      card('Nước ngâm rửa thực phẩm Fuwa3e 1L'),
      card('Nước rửa chén Fuwa3e 500ml'),
      card('Nước rửa chén Fuwa3e 3,8L'),
      card('Nước rửa tay dạng Bọt Fuwa3e 300ml'),
      card('Combo 3 chai Nước rửa tay dạng Gel Fuwa3e 300ml'),
      card('Refill Nước rửa tay dạng Bọt Fuwa3e 10L'),
    ];
    expect(names(rankRestockAlternatives(bestSeller, card('Nước rửa tay Fuwa3e 2L')))).toEqual([
      'Nước rửa tay dạng Bọt Fuwa3e 300ml',
      'Combo 3 chai Nước rửa tay dạng Gel Fuwa3e 300ml',
      'Refill Nước rửa tay dạng Bọt Fuwa3e 10L',
      'Nước ngâm rửa thực phẩm Fuwa3e 1L',
      'Nước rửa chén Fuwa3e 500ml',
      'Nước rửa chén Fuwa3e 3,8L',
    ]);
  });

  it('cùng loại: cùng nhãn trước, rồi theo thứ tự bán chạy', () => {
    const list = [card('Dầu xả Fuselab 500g', 'FUSE Lab'), card('Dầu gội thảo dược PƠ LANG 300g', 'Pơ Lang'), card('Dầu gội Fuselab 50g', 'FUSE Lab')];
    expect(names(rankRestockAlternatives(list, card('Dầu gội Fuselab 500g', 'FUSE Lab')))).toEqual([
      'Dầu gội Fuselab 50g',
      'Dầu gội thảo dược PƠ LANG 300g',
      'Dầu xả Fuselab 500g',
    ]);
  });

  it('không có món cùng loại hoặc không biết tên: giữ nguyên thứ tự bán chạy', () => {
    const list = [card('Muối rửa chén cho máy 2kg'), card('Nước lau sàn Quế 1L')];
    expect(rankRestockAlternatives(list, card('Nước lau bàn thờ 500ml', 'Khác'))).toEqual(list);
    expect(rankRestockAlternatives(list, card('', ''))).toEqual(list);
  });
});
