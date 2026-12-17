import { MEAL_KIT_MAX_TOTAL, MEAL_KIT_MIN_TOTAL } from '@tubutree/shared-types';
import {
  RECIPES,
  normalizeVi,
  pickCandidate,
  planMealKit,
  planMealKits,
  type MealKitCandidate,
} from './meal-kit';

const c = (
  slug: string,
  name: string,
  price: number,
  over: Partial<MealKitCandidate> = {},
): MealKitCandidate => ({
  slug,
  name,
  thumbnail: null,
  variationId: `v-${slug}`,
  price,
  stock: 50,
  sold: 0,
  ...over,
});

const POOL: MealKitCandidate[] = [
  c('ba-chi', 'Thịt ba chỉ heo 500g', 75_000),
  c('trung', 'Trứng gà ta (vỉ 10)', 38_000),
  c('rau-muong', 'Rau muống 300g', 12_000),
  c('ca-chua', 'Cà chua 500g', 18_000),
];
const KHO = RECIPES.find((r) => r.id === 'thit-kho-canh-rau')!;

describe('normalizeVi', () => {
  it('bỏ dấu và đổi đ thành d', () => expect(normalizeVi('Đậu Hũ Chiên')).toBe('dau hu chien'));
});

describe('pickCandidate', () => {
  const ing = { role: 'Cá', keywords: ['ca basa', 'ca'], perTwo: 1 };
  it('khớp theo từ nguyên: "ca" không khớp "cải ngọt"', () => {
    expect(pickCandidate(ing, [c('cai', 'Cải ngọt 300g', 10_000)], new Set())).toBeNull();
  });
  it('từ khoá đứng trước thắng, rồi bán chạy, rồi rẻ', () => {
    const pool = [
      c('a', 'Cá hồi', 90_000, { sold: 99 }),
      c('b', 'Cá basa phi lê', 60_000, { sold: 1 }),
      c('d', 'Cá basa khúc', 55_000, { sold: 1 }),
    ];
    expect(pickCandidate(ing, pool, new Set())?.slug).toBe('d');
  });
  it('bỏ món đã dùng, hết hàng hay giá 0', () => {
    const pool = [
      c('a', 'Cá basa', 50_000, { stock: 0 }),
      c('b', 'Cá basa 2', 0),
      c('d', 'Cá basa 3', 40_000),
    ];
    expect(pickCandidate(ing, pool, new Set(['d']))).toBeNull();
    expect(pickCandidate(ing, pool, new Set())?.slug).toBe('d');
  });
});

describe('planMealKit', () => {
  it('2 người: mỗi nguyên liệu 1 đơn vị, cộng thêm cho món chính tới khi đủ Freeship', () => {
    const kit = planMealKit(KHO, 2, POOL, 199_000)!;
    expect(kit.lines.map((l) => [l.slug, l.quantity])).toEqual([
      ['ba-chi', 2],
      ['trung', 1],
      ['rau-muong', 1],
      ['ca-chua', 1],
    ]);
    expect(kit.total).toBe(75_000 * 2 + 38_000 + 12_000 + 18_000);
    expect(kit.freeship).toBe(true);
    expect(kit.gap).toBe(0);
  });
  it('4 người nhân số lượng, nhưng tổng vượt trần thì không hiện', () => {
    expect(planMealKit(KHO, 4, POOL, 199_000)).toBeNull();
  });
  it('3 người làm tròn lên', () => {
    const kit = planMealKit(
      KHO,
      3,
      POOL.map((p) => ({ ...p, price: Math.round(p.price / 2) })),
      199_000,
    )!;
    expect(kit.lines.every((l) => l.quantity >= 2)).toBe(true);
  });
  it('thiếu một nguyên liệu bắt buộc thì không dựng', () => {
    expect(planMealKit(KHO, 2, POOL.slice(0, 3), 199_000)).toBeNull();
  });
  it('không vượt tồn', () => {
    const kit = planMealKit(
      KHO,
      2,
      POOL.map((p) => (p.slug === 'ba-chi' ? { ...p, stock: 1 } : p)),
      199_000,
    );
    expect(kit).toBeNull();
  });
  it('dưới mốc Freeship nhưng trong khoảng tiền: freeship false và gap đúng', () => {
    const kit = planMealKit(
      KHO,
      2,
      POOL.map((p) => (p.slug === 'ba-chi' ? { ...p, price: 50_000, stock: 1 } : p)),
      199_000,
    );
    expect(kit).toBeNull();
    const cheap = planMealKit(
      KHO,
      2,
      [
        c('ba-chi', 'Ba chỉ', 60_000, { stock: 1 }),
        c('trung', 'Trứng gà', 40_000),
        c('rau-muong', 'Rau muống', 30_000),
        c('ca-chua', 'Cà chua', 25_000),
      ],
      199_000,
    )!;
    expect(cheap.total).toBe(155_000);
    expect(cheap.freeship).toBe(false);
    expect(cheap.gap).toBe(44_000);
  });
  it('tổng luôn trong khoảng cho phép', () => {
    const kit = planMealKit(KHO, 2, POOL, 199_000)!;
    expect(kit.total).toBeGreaterThanOrEqual(MEAL_KIT_MIN_TOTAL);
    expect(kit.total).toBeLessThanOrEqual(MEAL_KIT_MAX_TOTAL);
  });
});

describe('planMealKits', () => {
  it('chỉ trả thực đơn dựng được, đủ Freeship xếp trước', () => {
    const kits = planMealKits(2, POOL, 199_000);
    expect(kits.map((k) => k.id)).toEqual(['thit-kho-canh-rau']);
  });
  it('kho rỗng thì mảng rỗng', () => expect(planMealKits(2, [], 199_000)).toEqual([]));
  it('hai lần gọi cùng kết quả', () =>
    expect(planMealKits(2, POOL, 199_000)).toEqual(planMealKits(2, [...POOL].reverse(), 199_000)));
});
