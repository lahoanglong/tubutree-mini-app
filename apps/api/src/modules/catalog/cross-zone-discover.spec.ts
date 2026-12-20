import { DISCOVER_INTENTS, DISCOVER_RAIL_LIMIT, detectIntent, discoverPlan, pickRails } from './cross-zone-discover';
import { foldVietnamese } from './search-text';

const both = new Set(['flower', 'food'] as const);

describe('Tìm theo nhu cầu liên khu: nhận nhu cầu', () => {
  it('"quà sinh nhật" là sinh nhật: Hoa trước, rồi Hộp quà xanh; không có Thực phẩm', () => {
    const plan = discoverPlan('quà sinh nhật', both);
    expect(plan.intent).toBe('birthday');
    expect(plan.groups.map((g) => g.zone)).toEqual(['flower', 'gift']);
  });

  it('"bữa tối nhanh" chỉ ra Thực phẩm, nhiều từ khoá món để kệ đa dạng', () => {
    const plan = discoverPlan('Bữa tối nhanh', both);
    expect(plan.intent).toBe('quick_dinner');
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]!.zone).toBe('food');
    expect(plan.groups[0]!.terms.length).toBeGreaterThan(2);
  });

  it('gõ không dấu và hoa thường vẫn nhận: "QUA SINH NHAT", "bua toi"', () => {
    expect(detectIntent(foldVietnamese('QUA SINH NHAT'))?.key).toBe('birthday');
    expect(detectIntent(foldVietnamese('bua toi'))?.key).toBe('quick_dinner');
  });

  it('khớp theo từ nguyên vẹn: "nước lau sàn" không phải nhu cầu lẩu, "quả cam" không phải quà', () => {
    expect(detectIntent(foldVietnamese('nước lau sàn'))).toBeNull();
    expect(detectIntent(foldVietnamese('quả cam'))).toBeNull();
    expect(detectIntent(foldVietnamese('hoa quả'))).toBeNull();
  });

  it('nhu cầu cụ thể thắng nhu cầu chung: "quà tặng sinh nhật" là sinh nhật', () => {
    expect(detectIntent(foldVietnamese('quà tặng sinh nhật'))?.key).toBe('birthday');
  });

  it('không có nhu cầu: tìm đúng chữ khách gõ trong từng khu đang mở, Hoa rồi Thực phẩm', () => {
    const plan = discoverPlan('hoa hồng', both);
    expect(plan.intent).toBeNull();
    expect(plan.groups).toEqual([
      { zone: 'flower', terms: ['hoa hồng'] },
      { zone: 'food', terms: ['hoa hồng'] },
    ]);
  });

  it('khu đang đóng công khai không có nhóm; Hộp quà xanh (hàng Tubu) không phụ thuộc cờ khu', () => {
    expect(discoverPlan('quà sinh nhật', new Set(['food'] as const)).groups.map((g) => g.zone)).toEqual(['gift']);
    expect(discoverPlan('bữa tối nhanh', new Set(['flower'] as const)).groups).toEqual([]);
    expect(discoverPlan('hoa hồng', new Set()).groups).toEqual([]);
  });

  it('từ khoá ngắn hơn 2 ký tự sau khi gấp dấu: không tìm gì', () => {
    expect(discoverPlan(' a ', both).groups).toEqual([]);
    expect(discoverPlan('', both).groups).toEqual([]);
  });

  it('bảng nhu cầu: khoá không trùng, mỗi nhu cầu có ít nhất một nhóm và từ khoá không rỗng, cụm khớp đã gấp dấu', () => {
    const keys = DISCOVER_INTENTS.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of DISCOVER_INTENTS) {
      expect(r.groups.length).toBeGreaterThan(0);
      for (const g of r.groups) expect(g.terms.every((t) => t.trim().length >= 2)).toBe(true);
      for (const p of r.match) expect(p).toBe(foldVietnamese(p));
    }
  });
});

describe('Tìm theo nhu cầu liên khu: chọn thẻ cho từng kệ', () => {
  const FLOWER = 'sf-flower';
  const FOOD = 'sf-food';
  const zoneOf = new Map<string, 'flower' | 'food'>([
    [FLOWER, 'flower'],
    [FOOD, 'food'],
  ]);

  it('mỗi kệ chỉ lấy hàng của đúng khu; hàng Tubu (không gian hàng) và gian hàng thường vào Hộp quà xanh', () => {
    const storefrontOf = new Map<string, string | null>([
      ['f1', FLOWER],
      ['d1', FOOD],
      ['t1', null],
      ['m1', 'sf-merchant'],
    ]);
    const ids = ['f1', 'd1', 't1', 'm1'];
    const rails = pickRails(
      [
        { zone: 'flower', terms: ['x'] },
        { zone: 'food', terms: ['x'] },
        { zone: 'gift', terms: ['x'] },
      ],
      new Map([['x', ids]]),
      storefrontOf,
      zoneOf,
    );
    expect(rails).toEqual([
      { zone: 'flower', ids: ['f1'] },
      { zone: 'food', ids: ['d1'] },
      { zone: 'gift', ids: ['t1', 'm1'] },
    ]);
  });

  it('gian hàng khu đang ẩn (vd khu quà "gifts") không lọt vào Hộp quà xanh', () => {
    const [rail] = pickRails([{ zone: 'gift', terms: ['x'] }], new Map([['x', ['g1', 't1']]]), new Map([['g1', 'sf-gifts'], ['t1', null]]), zoneOf, new Set(['sf-gifts']));
    expect(rail!.ids).toEqual(['t1']);
  });

  it('nhiều từ khoá: lấy xen kẽ từng từ (kệ đa dạng), không trùng món, tối đa DISCOVER_RAIL_LIMIT', () => {
    const a = Array.from({ length: 10 }, (_, i) => `a${i}`);
    const b = ['a0', 'b1', 'b2'];
    const storefrontOf = new Map<string, string | null>([...a, ...b].map((id) => [id, FOOD]));
    const [rail] = pickRails([{ zone: 'food', terms: ['A', 'B'] }], new Map([['A', a], ['B', b]]), storefrontOf, zoneOf);
    expect(rail!.ids.slice(0, 4)).toEqual(['a0', 'b1', 'a1', 'b2']);
    expect(rail!.ids).toHaveLength(DISCOVER_RAIL_LIMIT);
    expect(new Set(rail!.ids).size).toBe(rail!.ids.length);
  });

  it('kệ không có món nào bị bỏ; món không còn công khai (không có trong bảng gian hàng) bị bỏ', () => {
    const rails = pickRails(
      [
        { zone: 'flower', terms: ['x'] },
        { zone: 'food', terms: ['x'] },
      ],
      new Map([['x', ['gone', 'd1']]]),
      new Map([['d1', FOOD]]),
      zoneOf,
    );
    expect(rails).toEqual([{ zone: 'food', ids: ['d1'] }]);
  });
});
