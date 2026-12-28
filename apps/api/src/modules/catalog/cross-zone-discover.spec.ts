import { DISCOVER_INTENTS, DISCOVER_RAIL_LIMIT, detectIntent, discoverPlan, nameHasTerm, pickRails } from './cross-zone-discover';
import { foldVietnamese } from './search-text';

const both = new Set(['flower', 'food'] as const);

describe('Tìm theo nhu cầu liên khu: nhận nhu cầu', () => {
  it('"quà sinh nhật" là sinh nhật: Hoa trước, rồi Hộp quà xanh; Thực phẩm chỉ tìm đúng chữ khách gõ (không ra món thì không có kệ)', () => {
    const plan = discoverPlan('quà sinh nhật', both);
    expect(plan.intent).toBe('birthday');
    expect(plan.groups.map((g) => g.zone)).toEqual(['flower', 'gift', 'food']);
    expect(plan.groups[2]!.terms).toEqual(['quà sinh nhật']);
  });

  it('"bữa tối nhanh" ra Thực phẩm với nhiều từ khoá món để kệ đa dạng; Hoa chỉ tìm đúng chữ khách gõ', () => {
    const plan = discoverPlan('Bữa tối nhanh', both);
    expect(plan.intent).toBe('quick_dinner');
    expect(plan.groups.map((g) => g.zone)).toEqual(['food', 'flower']);
    expect(plan.groups[0]!.terms.length).toBeGreaterThan(3);
    expect(plan.groups[1]!.terms).toEqual(['Bữa tối nhanh']);
  });

  it('gõ không dấu và hoa thường vẫn nhận: "QUA SINH NHAT", "bua toi"', () => {
    expect(detectIntent(foldVietnamese('QUA SINH NHAT'))?.key).toBe('birthday');
    expect(detectIntent(foldVietnamese('bua toi'))?.key).toBe('quick_dinner');
  });

  it('"quà tết" là nhu cầu quà; "bánh tét" thì không', () => {
    expect(detectIntent(foldVietnamese('quà tết'))?.key).toBe('gift');
    expect(detectIntent(foldVietnamese('bánh tét'))).toBeNull();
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

  it('có nhu cầu vẫn tìm đúng chữ khách gõ trước tiên, ở mọi khu đang mở: "bánh kem sinh nhật" có kệ Thực phẩm, "sườn nướng" ra sườn', () => {
    const cake = discoverPlan('bánh kem sinh nhật', both);
    expect(cake.intent).toBe('birthday');
    expect(cake.raw).toBe('bánh kem sinh nhật');
    expect(cake.groups.map((g) => g.zone)).toEqual(['flower', 'gift', 'food']);
    for (const g of cake.groups) expect(g.terms[0]).toBe('bánh kem sinh nhật');
    expect(cake.groups[2]!.terms).toEqual(['bánh kem sinh nhật']);
    const ribs = discoverPlan('sườn nướng', both);
    expect(ribs.intent).toBe('party');
    expect(ribs.groups[0]!.terms[0]).toBe('sườn nướng');
    expect(discoverPlan('hoa hồng', both).raw).toBe('hoa hồng');
  });

  it('"ăn chay" không phải nhu cầu ăn lành (từ khoá có ức gà); "đồ tang" không phải quà tặng', () => {
    expect(detectIntent(foldVietnamese('ăn chay'))).toBeNull();
    expect(detectIntent(foldVietnamese('đồ tang'))?.key).not.toBe('gift');
  });

  it('khu đang đóng công khai không có nhóm; Hộp quà xanh (hàng Tubu) không phụ thuộc cờ khu', () => {
    expect(discoverPlan('quà sinh nhật', new Set(['food'] as const)).groups.map((g) => g.zone)).toEqual(['gift', 'food']);
    expect(discoverPlan('quà sinh nhật', new Set()).groups.map((g) => g.zone)).toEqual(['gift']);
    expect(discoverPlan('bữa tối nhanh', new Set(['flower'] as const)).groups).toEqual([{ zone: 'flower', terms: ['bữa tối nhanh'] }]);
    expect(discoverPlan('bữa tối nhanh', new Set()).groups).toEqual([]);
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

describe('Tìm theo nhu cầu liên khu: từ khoá trong bảng khớp nguyên từ trong tên', () => {
  it('giữ dấu khi so: "cá" không khớp "Cà rốt", "ức gà" không khớp "Thực phẩm gạo", "hộp quà" không khớp "phù hợp ... quả"', () => {
    expect(nameHasTerm('Cà rốt Đà Lạt', 'cá')).toBe(false);
    expect(nameHasTerm('Cải ngọt', 'cá')).toBe(false);
    expect(nameHasTerm('Phi lê cá basa', 'cá')).toBe(true);
    expect(nameHasTerm('Thực phẩm gạo lứt', 'ức gà')).toBe(false);
    expect(nameHasTerm('Ức gà phi lê 500g', 'ức gà')).toBe(true);
    expect(nameHasTerm('Bình nước phù hợp hoa quả', 'hộp quà')).toBe(false);
    expect(nameHasTerm('Hộp quà Tubu Xanh', 'hộp quà')).toBe(true);
  });

  it('tên không dấu (hàng đối tác nhập thiếu dấu) thì so không dấu', () => {
    expect(nameHasTerm('Uc ga phi le', 'ức gà')).toBe(true);
    expect(nameHasTerm('Ca rot', 'cá')).toBe(true);
  });

  it('tên viết dấu nửa vời: từ viết thiếu dấu vẫn khớp từ khoá nhiều từ khi các từ đứng liền nhau', () => {
    expect(nameHasTerm('Thit bo xay Úc', 'thịt bò')).toBe(true);
    expect(nameHasTerm('Thịt bo xay Úc', 'thịt bò')).toBe(true);
    expect(nameHasTerm('Dau hu Vị Nguyên 200g', 'đậu hũ')).toBe(true);
    expect(nameHasTerm('Banh mi sandwich lúa mạch', 'bánh mì')).toBe(true);
  });

  it('tên nửa dấu, từ khoá một từ: chỉ nhận chữ chắc chắn thiếu dấu (vần kết p, t, c, ch không thể không dấu)', () => {
    expect(nameHasTerm('Thit bo xay Úc', 'thịt')).toBe(true);
    // Không dấu cũng là chữ thật: "Ca cao", "Việt Nam", "Miền Trung" không được thành cá, nấm, trứng.
    expect(nameHasTerm('Ca cao nguyên chất', 'cá')).toBe(false);
    expect(nameHasTerm('Gạo Việt Nam', 'nấm')).toBe(false);
    expect(nameHasTerm('Bún Miền Trung', 'trứng')).toBe(false);
  });

  it('chữ có dấu khác, hay chữ thiếu dấu đứng rời nhau, vẫn không khớp', () => {
    expect(nameHasTerm('Thịt sốt bơ', 'thịt bò')).toBe(false);
    expect(nameHasTerm('Thịt bơ tỏi', 'thịt bò')).toBe(false);
    expect(nameHasTerm('Thịt heo gói bo tròn', 'thịt bò')).toBe(false);
  });
});
