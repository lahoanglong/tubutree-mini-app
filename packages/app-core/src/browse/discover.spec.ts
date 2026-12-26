import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '../http';
import { discoverPlacement, discoverQuery, discoverSeeAll, discoverTitle, normalizeDiscover, zoneSearchTerm } from './discover';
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

  it('discoverSeeAll mang từ khoá sang trang khu khi trong khu có món khớp đúng chữ khách gõ; kệ quà không mang', () => {
    const open = { food: true, flower: true };
    const food = { zone: 'food', storefrontSlug: 'cho-deli', queryHit: true } as const;
    expect(discoverSeeAll(food, 'web', open, ' thịt bò ')).toBe('/thuc-pham?q=th%E1%BB%8Bt%20b%C3%B2');
    expect(discoverSeeAll(food, 'miniapp', undefined, 'thịt bò')).toBe('/s/cho-deli?q=th%E1%BB%8Bt%20b%C3%B2');
    expect(discoverSeeAll({ zone: 'flower', storefrontSlug: 'la-vie', queryHit: true }, 'web', open, 'hoa & lá')).toBe('/hoa-tuoi?q=hoa%20%26%20l%C3%A1');
    expect(discoverSeeAll({ zone: 'gift', storefrontSlug: null, queryHit: true }, 'web', open, 'hộp quà')).toBe('/bo-qua-tang');
    expect(discoverSeeAll({ zone: 'gift', storefrontSlug: null, queryHit: true }, 'miniapp', undefined, 'hộp quà')).toBe('/gift-combos');
  });

  it('discoverSeeAll: kệ chỉ ra từ bảng nhu cầu ("bữa tối nhanh") hay API cũ thì mở cả khu, không dẫn vào trang tìm rỗng', () => {
    const open = { food: true, flower: true };
    expect(discoverSeeAll({ zone: 'food', storefrontSlug: 'cho-deli', queryHit: false }, 'web', open, 'bữa tối nhanh')).toBe('/thuc-pham');
    expect(discoverSeeAll({ zone: 'food', storefrontSlug: 'cho-deli' }, 'miniapp', undefined, 'bữa tối nhanh')).toBe('/s/cho-deli');
  });

  it('normalizeDiscover giữ queryHit chỉ khi là boolean true', () => {
    const hit = (queryHit: unknown) => normalizeDiscover({ intent: null, rails: [{ zone: 'food', storefrontSlug: 'x', items: [card('a')], queryHit }] }).rails[0]!.queryHit;
    expect([hit(true), hit(false), hit('true'), hit(undefined)]).toEqual([true, false, false, false]);
  });

  it('zoneSearchTerm: đọc ?q= của trang khu, cắt trắng, tối đa 100 ký tự, dưới 2 ký tự là không tìm', () => {
    expect(zoneSearchTerm(' thịt bò ')).toBe('thịt bò');
    expect(zoneSearchTerm(['cá', 'x'])).toBe('cá');
    expect(zoneSearchTerm('a'.repeat(150))).toHaveLength(100);
    // Cắt ngang emoji để lại nửa ký tự thì encodeURIComponent ném lỗi.
    expect(() => encodeURIComponent(zoneSearchTerm(`${'a'.repeat(99)}🌸🌸`)!)).not.toThrow();
    for (const v of [undefined, null, '', ' a ', []]) expect(zoneSearchTerm(v)).toBeNull();
  });

  it('discoverPlacement: kệ về kịp đứng trên lưới, về sau khi lưới đã vẽ thì đứng dưới, không đổi chỗ nữa', () => {
    const at = (o: Partial<Parameters<typeof discoverPlacement>[1]>) => ({ key: 'q=a', gridReady: true, railsPending: false, hasRails: false, timedOut: false, ...o });
    expect(discoverPlacement(null, at({ gridReady: false, railsPending: true }))).toBeNull();
    expect(discoverPlacement(null, at({ railsPending: true }))).toBeNull();
    expect(discoverPlacement(null, at({ hasRails: true }))).toEqual({ key: 'q=a', place: 'top' });
    const late = discoverPlacement(null, at({ railsPending: true, timedOut: true }));
    expect(late).toEqual({ key: 'q=a', place: 'bottom' });
    // Kệ về muộn, hay làm mới nền đổi rỗng thành có kệ: giữ nguyên chỗ đã chốt.
    expect(discoverPlacement(late, at({ hasRails: true }))).toBe(late);
    expect(discoverPlacement(discoverPlacement(null, at({})), at({ hasRails: true }))?.place).toBe('bottom');
    // Từ khoá mới thì chốt lại từ đầu.
    expect(discoverPlacement(late, at({ key: 'q=b', gridReady: false }))).toBeNull();
    expect(discoverPlacement(late, at({ key: 'q=b', hasRails: true }))).toEqual({ key: 'q=b', place: 'top' });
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
