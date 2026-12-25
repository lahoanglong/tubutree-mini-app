import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '../http';
import { discoverQuery, discoverSeeAll, discoverTitle, normalizeDiscover } from './discover';
import { SHOP_COPY } from '../shop-copy';

const card = (id: string) => ({ id, slug: id, name: id, thumbnail: null, basePrice: 1000, salePrice: null, inStock: true });

describe('Kệ liên khu ở trang kết quả tìm (app-core)', () => {
  it('normalizeDiscover: giữ kệ đúng khuôn, bỏ khu lạ, kệ rỗng, kệ trùng khu; tối đa 3 kệ', () => {
    const out = normalizeDiscover({
      intent: 'birthday',
      rails: [
        { zone: 'flower', storefrontSlug: 'la-vie', items: [card('a')] },
        { zone: 'spa', storefrontSlug: null, items: [card('x')] },
        { zone: 'food', storefrontSlug: null, items: [] },
        { zone: 'flower', storefrontSlug: 'la-vie', items: [card('b')] },
        { zone: 'gift', storefrontSlug: 'bad', items: [card('c')] },
      ],
    });
    expect(out.intent).toBe('birthday');
    expect(out.rails.map((r) => [r.zone, r.storefrontSlug, r.items.map((c) => c.id)])).toEqual([
      ['flower', 'la-vie', ['a']],
      ['gift', null, ['c']],
    ]);
  });

  it('normalizeDiscover: API cũ, phản hồi hỏng hay null đều ra rỗng (không vẽ gì, không lỗi)', () => {
    for (const body of [null, undefined, [], 'x', { rails: 'x' }, { intent: 5, rails: [{ zone: 'flower', items: 'x' }] }]) {
      expect(normalizeDiscover(body)).toEqual({ intent: null, rails: [] });
    }
  });

  it('discoverSeeAll: Mini dẫn về gian hàng khu (/s/<slug>) và combo quà; web về trang khu khi trang đó đang mở', () => {
    expect(discoverSeeAll({ zone: 'flower', storefrontSlug: 'la-vie' }, 'miniapp')).toBe('/s/la-vie');
    expect(discoverSeeAll({ zone: 'food', storefrontSlug: 'cho deli' }, 'miniapp')).toBe('/s/cho%20deli');
    expect(discoverSeeAll({ zone: 'food', storefrontSlug: null }, 'miniapp')).toBeNull();
    expect(discoverSeeAll({ zone: 'gift', storefrontSlug: null }, 'miniapp')).toBe('/gift-combos');
    const open = { food: true, flower: true };
    expect(discoverSeeAll({ zone: 'flower', storefrontSlug: null }, 'web', open)).toBe('/hoa-tuoi');
    expect(discoverSeeAll({ zone: 'food', storefrontSlug: 'x' }, 'web', open)).toBe('/thuc-pham');
    expect(discoverSeeAll({ zone: 'gift', storefrontSlug: null }, 'web')).toBe('/bo-qua-tang');
  });

  it('discoverSeeAll web: trang /thuc-pham hay /hoa-tuoi đang 404 (thiếu foodZone, cờ hoa tắt) thì không có nút, kệ vẫn hiện', () => {
    expect(discoverSeeAll({ zone: 'food', storefrontSlug: 'cho-deli' }, 'web')).toBeNull();
    expect(discoverSeeAll({ zone: 'food', storefrontSlug: 'cho-deli' }, 'web', { food: false, flower: true })).toBeNull();
    expect(discoverSeeAll({ zone: 'flower', storefrontSlug: 'la-vie' }, 'web', { food: true, flower: false })).toBeNull();
  });

  it('tiêu đề kệ lấy từ shop-copy, mỗi khu một khoá có chữ', () => {
    expect(discoverTitle('flower')).toBe(SHOP_COPY['discover.flower']);
    expect(discoverTitle('food')).toBe(SHOP_COPY['zone.freshTitle']);
    expect(discoverTitle('gift')).toBe('Hộp quà xanh');
  });

  it('discoverQuery: chỉ chạy khi từ khoá ≥ 2 ký tự, khoá theo từ khoá đã cắt khoảng trắng, gọi /search/discover không kèm đăng nhập', async () => {
    const get = vi.fn().mockResolvedValue({ intent: null, rails: [] });
    const http = { get } as unknown as HttpClient;
    expect(discoverQuery(http, ' a ').enabled).toBe(false);
    const q = discoverQuery(http, '  quà sinh nhật ');
    expect(q.enabled).toBe(true);
    expect(q.queryKey).toEqual(['search-discover', 'quà sinh nhật']);
    await q.queryFn();
    expect(get).toHaveBeenCalledWith('/search/discover', { query: { q: 'quà sinh nhật' }, anonymous: true });
  });
});
