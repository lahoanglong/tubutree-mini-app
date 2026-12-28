import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SHELVES, applyShelfDedupe, shelf } from './shelves';

const routeMap = JSON.parse(readFileSync(fileURLToPath(new URL('../route-map.json', import.meta.url)), 'utf8')) as {
  routes: { items: { miniapp: string }[] }[];
};
const MINIAPP_ROUTES = new Set(routeMap.routes.flatMap((g) => g.items.map((i) => i.miniapp)));

const LAYOUT_CAP = { rail: 10, line: 10, grid: 12, feed: 100 } as const;

const items = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (list: { id: string }[]) => list.map((x) => x.id);
const many = (prefix: string, n: number) => items(...Array.from({ length: n }, (_, i) => `${prefix}${i}`));

describe('SHELVES: luật của sổ kệ', () => {
  it('Trang chủ không có danh sách dài: mỗi kệ sản phẩm tối đa 8 món (6 với lưới Gợi ý) và có lối "Xem tất cả"', () => {
    const home = SHELVES.filter((s) => s.screen === 'home');
    expect(home.length).toBeGreaterThan(0);
    for (const s of home) {
      expect(s.maxItems, `${s.id} trần`).toBeLessThanOrEqual(8);
      expect(s.seeAllRoute, `${s.id} Xem tất cả`).not.toBeNull();
    }
    expect(shelf('home.suggest').maxItems).toBeLessThanOrEqual(6);
  });

  it('mọi kệ có maxItems và minItems hợp lệ, trong trần của bố cục', () => {
    for (const s of SHELVES) {
      expect(Number.isInteger(s.maxItems) && s.maxItems > 0, `${s.id} maxItems`).toBe(true);
      expect(Number.isInteger(s.minItems) && s.minItems > 0, `${s.id} minItems`).toBe(true);
      expect(s.minItems, `${s.id} min<=max`).toBeLessThanOrEqual(s.maxItems);
      expect(s.maxItems, `${s.id} trần ${s.layout}`).toBeLessThanOrEqual(LAYOUT_CAP[s.layout]);
    }
  });

  it('id duy nhất; shelf(id) trả đúng kệ; id lạ ném lỗi', () => {
    expect(new Set(SHELVES.map((s) => s.id)).size).toBe(SHELVES.length);
    for (const s of SHELVES) expect(shelf(s.id)).toBe(s);
    expect(() => shelf('home.khong-co')).toThrow(/home\.khong-co/);
  });

  it('seeAllRoute có trong route-map.json (trừ route gói sau sẽ tạo)', () => {
    for (const s of SHELVES) {
      if (s.seeAllRoute === null) continue;
      expect(MINIAPP_ROUTES.has(s.seeAllRoute), `${s.id} → ${s.seeAllRoute}`).toBe(true);
    }
  });

  it('không màn nào có hai kệ cùng ý định', () => {
    const seen = new Set<string>();
    for (const s of SHELVES) {
      const key = `${s.screen}|${s.intent}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it('Trang chủ không có khối cuộn vô tận: mọi kệ, kể cả lưới Gợi ý, dừng ở tối đa 12 món và có lối "Xem tất cả"', () => {
    for (const s of SHELVES.filter((x) => x.screen === 'home')) {
      expect(s.maxItems, s.id).toBeLessThanOrEqual(12);
      expect(s.seeAllRoute, s.id).not.toBeNull();
    }
  });

  it('Trang chủ có tối đa 5 kệ hàng (không tính lưới vô tận; khách mới không có Mua lại)', () => {
    const rows = (kind: 'returning' | 'new') =>
      SHELVES.filter((s) => s.screen === 'home' && s.layout !== 'feed' && !(kind === 'new' && s.id === 'home.purchased'));
    expect(rows('returning').length).toBeLessThanOrEqual(5);
    expect(rows('new').length).toBeLessThanOrEqual(5);
    expect(shelf('home.refill')).toMatchObject({ layout: 'rail', maxItems: 6, minItems: 4, dedupeRank: null, seeAllRoute: '/browse' });
  });

  it('khai đúng các kệ Trang chủ theo kế hoạch', () => {
    const row = (id: string) => {
      const s = shelf(id);
      return [s.layout, s.maxItems, s.minItems, s.dedupeRank, s.seeAllRoute];
    };
    expect(row('home.flash')).toEqual(['rail', 8, 3, 1, '/flash-sale']);
    expect(row('home.purchased')).toEqual(['rail', 8, 1, 2, '/orders']);
    expect(row('home.combos')).toEqual(['rail', 4, 2, 3, '/gift-combos']);
    expect(row('home.bestSellers')).toEqual(['rail', 8, 3, 4, '/best-sellers']);
    expect(row('home.suggest')).toEqual(['feed', 6, 4, 6, '/browse']);
    expect(shelf('offers.flash').maxItems).toBe(4);
    expect(shelf('pdp.combos').maxItems).toBe(2);
    expect(shelf('pdp.addons').maxItems).toBe(3);
    expect(shelf('pdp.frequentlyBought')).toMatchObject({ layout: 'line', maxItems: 2, minItems: 1, dedupeRank: null, seeAllRoute: null });
  });
});

describe('applyShelfDedupe', () => {
  it('kệ hạng cao chiếm món trước dù đứng sau trong mảng đầu vào; kết quả giữ thứ tự đầu vào', () => {
    const out = applyShelfDedupe([
      { id: 'home.suggest', items: items('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j') },
      { id: 'home.flash', items: items('a', 'b', 'c') },
      { id: 'home.bestSellers', items: items('b', 'c', 'd', 'e', 'f') },
    ]);
    expect(out.map((s) => s.id)).toEqual(['home.suggest', 'home.flash', 'home.bestSellers']);
    expect(ids(out[1]!.items)).toEqual(['a', 'b', 'c']);
    expect(ids(out[2]!.items)).toEqual(['d', 'e', 'f']);
    expect(ids(out[0]!.items)).toEqual(['g', 'h', 'i', 'j']);
  });

  it('cắt theo maxItems sau khi loại trùng, nên món bị loại không làm kệ hụt', () => {
    const out = applyShelfDedupe([
      { id: 'home.flash', items: items('a', 'b', 'c') },
      { id: 'home.bestSellers', items: [...items('a', 'b'), ...many('x', 12)] },
    ]);
    expect(out[1]!.items).toHaveLength(8);
    expect(ids(out[1]!.items)[0]).toBe('x0');
    expect(applyShelfDedupe([{ id: 'home.flash', items: many('f', 12) }])[0]!.items).toHaveLength(8);
  });

  it('id lặp trong chính một kệ chỉ giữ một', () => {
    const out = applyShelfDedupe([{ id: 'home.bestSellers', items: items('b', 'b', 'c', 'd', 'e') }]);
    expect(ids(out[0]!.items)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('kệ dưới minItems trả [] và KHÔNG giữ món: kệ xếp sau vẫn hiện các món đó', () => {
    const out = applyShelfDedupe([
      { id: 'home.flash', items: items('a', 'b') },
      { id: 'home.bestSellers', items: items('a', 'b', 'c', 'd') },
    ]);
    expect(out[0]!.items).toEqual([]);
    expect(ids(out[1]!.items)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('kệ chỉ còn dưới minItems vì bị loại trùng cũng về []', () => {
    const out = applyShelfDedupe([
      { id: 'home.flash', items: items('a', 'b', 'c') },
      { id: 'home.bestSellers', items: items('a', 'b', 'c', 'd', 'e') },
    ]);
    expect(out[1]!.items).toEqual([]);
  });

  it('kệ không có hạng (dedupeRank null) không loại, không chiếm, chỉ bị cắt maxItems', () => {
    const out = applyShelfDedupe([
      { id: 'pdp.boughtTogether', items: items('a', 'b', 'c', 'd') },
      { id: 'pdp.addons', items: items('a', 'b', 'c', 'd', 'e') },
    ]);
    expect(ids(out[0]!.items)).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(out[1]!.items)).toEqual(['a', 'b', 'c']);
  });

  it('mảng rỗng và kệ rỗng không ném lỗi', () => {
    expect(applyShelfDedupe([])).toEqual([]);
    expect(applyShelfDedupe([{ id: 'home.flash', items: [] }])).toEqual([{ id: 'home.flash', items: [] }]);
  });

  it('id không có trong sổ kệ thì ném lỗi to', () => {
    expect(() => applyShelfDedupe([{ id: 'flash', items: items('a') }])).toThrow(/flash/);
  });

  it('không đổi mảng vào', () => {
    const input = [{ id: 'home.flash', items: items('a', 'b', 'c') }, { id: 'home.bestSellers', items: items('a', 'b', 'c', 'd') }];
    const copy = JSON.parse(JSON.stringify(input));
    applyShelfDedupe(input);
    expect(input).toEqual(copy);
  });

  describe('khoá phụ `also` (combo chiếm các món của nó)', () => {
    const entry = (id: string, ...also: string[]) => ({ id, also });

    it('kệ sau bỏ món mà combo đã chiếm qua `also`; hai combo chung một món không loại nhau (cùng kệ)', () => {
      const out = applyShelfDedupe([
        { id: 'home.bestSellers', items: items('p1', 'p2', 'p3', 'p4', 'p5', 'p6') },
        { id: 'home.combos', items: [entry('c1', 'p1', 'p2'), entry('c2', 'p2')] },
      ]);
      expect(ids(out[1]!.items)).toEqual(['c1', 'c2']);
      expect(ids(out[0]!.items)).toEqual(['p3', 'p4', 'p5', 'p6']);
    });

    it('combo chỉ chiếm xuống dưới: kệ hạng cao giữ món trùng nhưng không loại combo (Mua lại về sau không làm kệ combo biến mất)', () => {
      const out = applyShelfDedupe([
        { id: 'home.flash', items: items('p1', 'p7', 'p8') },
        { id: 'home.purchased', items: items('p3', 'p4', 'p5') },
        { id: 'home.combos', items: [entry('c1', 'p1', 'p2'), entry('c2', 'p3', 'p4')] },
        { id: 'home.bestSellers', items: items('p1', 'p2', 'p3', 'p4', 'p9', 'p10', 'p11') },
      ]);
      expect(ids(out[0]!.items)).toEqual(['p1', 'p7', 'p8']);
      expect(ids(out[1]!.items)).toEqual(['p3', 'p4', 'p5']);
      expect(ids(out[2]!.items)).toEqual(['c1', 'c2']);
      expect(ids(out[3]!.items)).toEqual(['p9', 'p10', 'p11']);
    });

    it('kệ combo dưới `minItems` thì ẩn và không chiếm món của kệ dưới', () => {
      const out = applyShelfDedupe([
        { id: 'home.combos', items: [entry('c1', 'p1', 'p2')] },
        { id: 'home.bestSellers', items: items('p1', 'p2', 'p3', 'p4') },
      ]);
      expect(out[0]!.items).toEqual([]);
      expect(ids(out[1]!.items)).toEqual(['p1', 'p2', 'p3', 'p4']);
    });

    it('món của combo không lọt sang kệ Gợi ý hôm nay (hạng thấp hơn)', () => {
      const out = applyShelfDedupe([
        { id: 'home.combos', items: [entry('c1', 'p1', 'p2'), entry('c2', 'p3', 'p4')] },
        { id: 'home.suggest', items: items('p1', 'p3', 'p5', 'p6', 'p7', 'p8') },
      ]);
      expect(ids(out[1]!.items)).toEqual(['p5', 'p6', 'p7', 'p8']);
    });
  });
});
