import { FLOWER_OCCASIONS } from '@tubutree/shared-types';
import {
  buildMealKits,
  cleanCard,
  fallbackCard,
  fallbackCards,
  parseCards,
  flowerOccasionDbTags,
  mealRole,
  pickFlowers,
  type PickCandidate,
} from './concierge-picker';

const c = (id: string, name: string, price: number): PickCandidate => ({ id, name, slug: id, thumbnail: null, price, variationId: `v-${id}`, tags: [] });

describe('pickFlowers', () => {
  const cands = [c('a', 'Bó hồng', 300_000), c('b', 'Bó cúc', 480_000), c('c', 'Giỏ lan', 500_000), c('d', 'Lẵng lớn', 900_000), c('e', 'Hoa 0đ', 0)];

  it('lấy 3 mẫu sát ngân sách nhất mà không vượt, bỏ mẫu giá 0', () => {
    const r = pickFlowers(cands, 520_000);
    expect(r.picks.map((p) => p.id)).toEqual(['c', 'b', 'a']);
    expect(r.overBudget).toBe(false);
  });

  it('thiếu mẫu dưới ngân sách thì thêm mẫu đắt hơn tối đa 20% và báo overBudget', () => {
    const r = pickFlowers(cands, 450_000);
    expect(r.picks.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(r.overBudget).toBe(true);
  });

  it('không mẫu nào trong khoảng thì trả rỗng', () => {
    expect(pickFlowers(cands, 100_000)).toEqual({ picks: [], overBudget: false });
  });
});

describe('flowerOccasionDbTags', () => {
  it('gồm thẻ dip-* và thẻ bộ sưu tập nguồn', () => {
    expect(flowerOccasionDbTags('khai-truong')).toEqual(['dip-khai-truong', 'ke-hoa-chuc-mung', 'hoa-su-kien']);
    expect(flowerOccasionDbTags('tet')).toEqual(['dip-tet']);
  });
});

describe('mealRole', () => {
  it.each([
    ['Thịt ba chỉ heo 500g', 'protein'],
    ['Rau muống bó 300g', 'veg'],
    ['Cà chua bi hộp', 'veg'],
    ['Trứng gà ta hộp 10', 'protein'],
    ['Chuối sứ 1kg', 'extra'],
    ['Nước rửa chén', null],
  ])('%s → %s', (name, role) => expect(mealRole(name)).toBe(role));
});

describe('buildMealKits', () => {
  const pantry = [
    c('p1', 'Thịt ba chỉ heo 500g', 120_000),
    c('p2', 'Cá basa phi lê', 70_000),
    c('v1', 'Rau muống bó', 20_000),
    c('v2', 'Cà chua 500g', 25_000),
    c('v3', 'Nấm rơm hộp', 40_000),
    c('x1', 'Chuối sứ 1kg', 30_000),
    c('z', 'Nước rửa chén', 50_000),
    c('big', 'Thịt bò Wagyu', 900_000),
  ];

  const FROM = 199_000;
  const at199 = () => FROM;

  it('mọi giỏ không vượt ngân sách và có 1 đạm đứng đầu', () => {
    const kits = buildMealKits(pantry, 200_000, at199);
    expect(kits.length).toBeGreaterThan(0);
    for (const k of kits) {
      expect(k.total).toBeLessThanOrEqual(200_000);
      expect(['p1', 'p2']).toContain(k.items[0]?.id);
      expect(k.items.map((i) => i.id)).not.toContain('z');
      expect(k.items.map((i) => i.id)).not.toContain('big');
    }
  });

  it('ưu tiên giỏ đạt mốc miễn phí giao của kiện và rẻ nhất trong số đó', () => {
    const first = buildMealKits(pantry, 250_000, at199)[0]!;
    expect(first.freeship).toBe(true);
    expect(first.freeshipFrom).toBe(FROM);
    expect(first.total).toBeGreaterThanOrEqual(FROM);
    expect(first.freeshipGap).toBe(0);
  });

  it('hai giỏ trả về khác món đạm nhau', () => {
    const kits = buildMealKits(pantry, 250_000, at199);
    expect(kits).toHaveLength(2);
    expect(kits[0]!.items[0]!.id).not.toBe(kits[1]!.items[0]!.id);
  });

  it('chưa tới mốc: lấy giỏ gần ngân sách nhất và báo số còn thiếu theo mốc của kiện', () => {
    const k = buildMealKits(pantry, 160_000, at199)[0]!;
    expect(k.freeship).toBe(false);
    expect(k.total).toBeLessThanOrEqual(160_000);
    expect(k.freeshipGap).toBe(FROM - k.total);
  });

  it('kiện không có mốc miễn phí giao (gian hàng chưa đặt): không hứa miễn phí giao, không báo số còn thiếu', () => {
    for (const k of buildMealKits(pantry, 250_000, () => null)) {
      expect(k).toMatchObject({ freeshipFrom: null, freeship: false, freeshipGap: 0 });
    }
  });

  it('mỗi giỏ chỉ gồm món của một kiện, mốc theo đúng kiện đó', () => {
    const shop = (x: PickCandidate, parcel: string) => ({ ...x, parcel });
    const mixed = [shop(c('p1', 'Thịt ba chỉ heo 500g', 120_000), 'MERCHANT:a'), shop(c('v1', 'Rau muống bó', 20_000), 'MERCHANT:a'), shop(c('p2', 'Cá basa phi lê', 70_000), 'MERCHANT:b'), shop(c('v2', 'Cà chua 500g', 25_000), 'MERCHANT:b')];
    const kits = buildMealKits(mixed, 250_000, (p) => (p === 'MERCHANT:a' ? 100_000 : null));
    expect(kits.map((k) => k.items.map((i) => i.id))).toEqual([['p1', 'v1'], ['p2', 'v2']]);
    expect(kits.map((k) => [k.freeshipFrom, k.freeship])).toEqual([[100_000, true], [null, false]]);
  });

  it('thiếu đạm hoặc rau thì không dựng giỏ', () => {
    expect(buildMealKits([c('v1', 'Rau muống', 20_000)], 200_000, at199)).toEqual([]);
  });

  it('xác định: cùng đầu vào cho cùng kết quả dù đảo thứ tự', () => {
    const a = buildMealKits(pantry, 230_000, at199).map((k) => k.items.map((i) => i.id));
    const b = buildMealKits([...pantry].reverse(), 230_000, at199).map((k) => k.items.map((i) => i.id));
    expect(b).toEqual(a);
  });
});

describe('thiệp', () => {
  it('câu mẫu gắn tên người nhận, bỏ khoảng thừa khi không có tên', () => {
    expect(fallbackCard('sinh-nhat', ' Mai ')).toContain('sinh nhật Mai!');
    expect(fallbackCard('sinh-nhat', undefined)).toContain('sinh nhật!');
  });

  it('fallbackCards trả đúng 3 câu khác nhau cho mọi dịp; parseCards tách dòng, bỏ số thứ tự và trùng', () => {
    // Duyệt theo FLOWER_OCCASIONS: dịp mới thêm ở bộ lọc /hoa-tuoi (như Noel) mà thiếu câu mẫu thì đỏ ở đây.
    for (const o of FLOWER_OCCASIONS) expect(new Set(fallbackCards(o.key, 'An')).size).toBe(3);
    expect(parseCards('1. A\n2) A\n- B\n\nC\nD', 200)).toEqual(['A', 'B', 'C']);
  });

  it('cleanCard bỏ ngoặc kép, gộp dòng, cắt gọn ở cuối câu trong giới hạn', () => {
    expect(cleanCard('"Chúc mẹ vui.\n\nThật vui."', 200)).toBe('Chúc mẹ vui. Thật vui.');
    const long = `${'Chúc bạn thật vui. '.repeat(20)}`;
    const out = cleanCard(long, 60);
    expect([...out].length).toBeLessThanOrEqual(60);
    expect(out.endsWith('.')).toBe(true);
  });
});
