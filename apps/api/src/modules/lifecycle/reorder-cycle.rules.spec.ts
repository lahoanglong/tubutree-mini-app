import {
  REORDER_CYCLE_DEFAULTS,
  classifyReorderItem,
  pickReorderLead,
  readReorderCycleConfig,
  reorderCycleDays,
  reorderCycleQueryWindow,
  reorderCycleState,
  reorderCycleTiming,
  type ReorderCycleConfig,
} from './reorder-cycle.rules';

const DAY = 864e5;
const cfg: ReorderCycleConfig = { ...REORDER_CYCLE_DEFAULTS };

describe('classifyReorderItem', () => {
  const food = 'sf_food';
  it('hàng của gian Chợ Deli là thực phẩm, bất kể tên', () => {
    expect(classifyReorderItem({ productName: 'Nước giặt Fuwa3e 500ml', storefrontId: food }, food)).toBe('FOOD');
    expect(classifyReorderItem({ productName: 'Rau muống 500g', storefrontId: food }, food)).toBe('FOOD');
  });
  it('chưa đặt gian Chợ Deli thì không coi món nào là thực phẩm', () => {
    expect(classifyReorderItem({ productName: 'Rau muống 500g', storefrontId: null }, null)).toBe('DEFAULT');
    expect(classifyReorderItem({ productName: 'Rau muống 500g', storefrontId: 'x' }, '')).toBe('DEFAULT');
  });
  it('nước rửa chén / rửa bát, có dấu hay không dấu, kể cả gói Refill', () => {
    expect(classifyReorderItem({ productName: 'Nước rửa chén Fuwa3e 500ml', storefrontId: null }, food)).toBe('DISH');
    expect(classifyReorderItem({ productName: 'Refill nước rửa chén Fuwa3e 10L', storefrontId: null }, food)).toBe('DISH');
    expect(classifyReorderItem({ productName: 'NUOC RUA BAT huu co', storefrontId: null }, food)).toBe('DISH');
  });
  it('nước giặt, bột giặt, viên giặt là nhóm giặt', () => {
    expect(classifyReorderItem({ productName: 'Nước giặt hương cam Fuwa3e 3,8L', storefrontId: null }, food)).toBe('LAUNDRY');
    expect(classifyReorderItem({ productName: 'Bột giặt sinh học', storefrontId: null }, food)).toBe('LAUNDRY');
    expect(classifyReorderItem({ productName: 'Viên giặt xả', storefrontId: null }, food)).toBe('LAUNDRY');
  });
  it('muối, gel cho máy rửa chén không phải nước rửa chén (dùng lâu hơn nhiều): rơi về mặc định', () => {
    expect(classifyReorderItem({ productName: 'Muối rửa chén cho máy Fuwa3e 2kg', storefrontId: null }, food)).toBe('DEFAULT');
    expect(classifyReorderItem({ productName: 'Gel rửa chén cho máy 100ml', storefrontId: null }, food)).toBe('DEFAULT');
  });
  it('tên nhắc cả hai nhóm: nhóm nêu trước trong tên thắng (món chính đứng đầu, quà kèm đứng sau)', () => {
    expect(classifyReorderItem({ productName: 'Nước rửa chén 500ml tặng kèm nước giặt 100ml', storefrontId: null }, food)).toBe('DISH');
    expect(classifyReorderItem({ productName: 'Nước giặt 3,8L tặng nước rửa chén 100ml', storefrontId: null }, food)).toBe('LAUNDRY');
  });
  it('tên phân loại cũng được xét', () => {
    expect(classifyReorderItem({ productName: 'Combo nhà sạch', variationName: 'Nước giặt 500ml', storefrontId: null }, food)).toBe('LAUNDRY');
  });
});

describe('reorderCycleDays', () => {
  it('đúng mốc chốt: thực phẩm 7, nước rửa chén 30, nước giặt 45, còn lại theo mặc định', () => {
    expect(reorderCycleDays('FOOD', cfg, { volumeMl: null, quantity: 1 })).toBe(7);
    expect(reorderCycleDays('DISH', cfg, { volumeMl: 500, quantity: 1 })).toBe(30);
    expect(reorderCycleDays('LAUNDRY', cfg, { volumeMl: 3800, quantity: 1 })).toBe(45);
    expect(reorderCycleDays('DEFAULT', cfg, { volumeMl: null, quantity: 1 })).toBe(30);
  });
  it('can lớn dùng lâu hơn mốc nhóm: lấy số lớn hơn giữa mốc nhóm và ước lượng theo dung tích', () => {
    expect(reorderCycleDays('DISH', cfg, { volumeMl: 10_000, quantity: 1 })).toBeGreaterThan(45);
  });
  it('mua nhiều đơn vị kéo dài chu kỳ thêm nửa chu kỳ mỗi đơn vị, có trần', () => {
    expect(reorderCycleDays('DISH', cfg, { volumeMl: 500, quantity: 2 })).toBe(45);
    expect(reorderCycleDays('FOOD', cfg, { volumeMl: null, quantity: 3 })).toBe(14);
    expect(reorderCycleDays('FOOD', cfg, { volumeMl: null, quantity: 50 })).toBe(14);
    expect(reorderCycleDays('LAUNDRY', cfg, { volumeMl: 3800, quantity: 20 })).toBe(90);
  });
  it('số lượng lạ (0, âm, NaN) coi như 1', () => {
    expect(reorderCycleDays('DISH', cfg, { volumeMl: 500, quantity: 0 })).toBe(30);
    expect(reorderCycleDays('DISH', cfg, { volumeMl: 500, quantity: Number.NaN })).toBe(30);
  });
});

describe('reorderCycleTiming / reorderCycleState', () => {
  const delivered = new Date('2026-12-01T08:00:00Z');
  it('nhắc ở tỉ lệ chu kỳ (mặc định 0,8): thực phẩm 7 ngày nhắc sau 5,6 ngày', () => {
    const t = reorderCycleTiming(delivered, 7, 0.8);
    expect((t.remindAt.getTime() - delivered.getTime()) / DAY).toBeCloseTo(5.6, 5);
  });
  it('quá hạn bù ngắn cho chu kỳ ngắn (tối thiểu 2 ngày), tối đa 7 ngày', () => {
    const food = reorderCycleTiming(delivered, 7, 0.8);
    expect((food.lapsesAt.getTime() - food.remindAt.getTime()) / DAY).toBe(3);
    const laundry = reorderCycleTiming(delivered, 45, 0.8);
    expect((laundry.lapsesAt.getTime() - laundry.remindAt.getTime()) / DAY).toBe(7);
    const tiny = reorderCycleTiming(delivered, 1, 0.8);
    expect((tiny.lapsesAt.getTime() - tiny.remindAt.getTime()) / DAY).toBe(2);
  });
  it('trước mốc NOT_YET, trong cửa sổ DUE, sau cửa sổ LAPSED', () => {
    expect(reorderCycleState(delivered, 7, 0.8, new Date(delivered.getTime() + 5 * DAY))).toBe('NOT_YET');
    expect(reorderCycleState(delivered, 7, 0.8, new Date(delivered.getTime() + 6 * DAY))).toBe('DUE');
    expect(reorderCycleState(delivered, 7, 0.8, new Date(delivered.getTime() + 9 * DAY))).toBe('LAPSED');
  });
});

describe('reorderCycleQueryWindow', () => {
  const now = new Date('2026-12-21T03:00:00Z');
  it('bao trọn mọi chu kỳ có thể: cửa sổ mở từ mốc nhắc sớm nhất tới hết hạn bù của chu kỳ dài nhất', () => {
    const w = reorderCycleQueryWindow(now, cfg);
    expect((now.getTime() - w.dueBefore.getTime()) / DAY).toBeCloseTo(7 * 0.8, 5);
    expect((now.getTime() - w.oldest.getTime()) / DAY).toBeCloseTo(90 * 0.8 + 7, 5);
    expect(w.createdFloor.getTime()).toBeLessThan(w.oldest.getTime());
  });
  it('thực phẩm có cửa sổ riêng hẹp: chỉ đọc đơn giao từ mốc nhắc tới hết hạn bù của chu kỳ thực phẩm dài nhất (14 ngày)', () => {
    const w = reorderCycleQueryWindow(now, cfg);
    expect((now.getTime() - w.food.dueBefore.getTime()) / DAY).toBeCloseTo(7 * 0.8, 5);
    expect((now.getTime() - w.food.oldest.getTime()) / DAY).toBeCloseTo(14 * 0.8 + 5, 5);
    // Món khác: mốc nhắc sớm nhất là chu kỳ nhỏ nhất trong ba nhóm không phải thực phẩm (30 × 0,8), không phải 7 ngày của thực phẩm.
    expect((now.getTime() - w.other.dueBefore.getTime()) / DAY).toBeCloseTo(30 * 0.8, 5);
    expect(w.other.oldest.getTime()).toBe(w.oldest.getTime());
  });
  it('mốc thực phẩm lớn hơn mặc định thì cửa sổ mở theo mốc nhỏ nhất', () => {
    const w = reorderCycleQueryWindow(now, { ...cfg, foodDays: 40, dishDays: 20 });
    expect((now.getTime() - w.dueBefore.getTime()) / DAY).toBeCloseTo(20 * 0.8, 5);
  });
});

describe('readReorderCycleConfig', () => {
  const read = (values: Record<string, unknown>) => readReorderCycleConfig((k) => values[k]);
  it('chưa có dòng nào: đúng mặc định đã chốt', () => {
    expect(read({})).toEqual(REORDER_CYCLE_DEFAULTS);
  });
  it('giá trị hợp lệ được dùng', () => {
    expect(read({ 'retention.reorder_cycle_food_days': 10, 'reorder.remind_ratio': 0.9, 'reorder.default_cycle_days': 40 })).toMatchObject({
      foodDays: 10,
      ratio: 0.9,
      defaultDays: 40,
    });
  });
  it('giá trị lạ (chuỗi, 0, số lẻ, ngoài khoảng) rơi về mặc định, không làm hỏng lượt chạy', () => {
    expect(
      read({
        'retention.reorder_cycle_food_days': '7',
        'retention.reorder_cycle_dish_days': 0,
        'retention.reorder_cycle_laundry_days': 45.5,
        'reorder.remind_ratio': 2,
        'reorder.default_cycle_days': 1000,
      }),
    ).toEqual(REORDER_CYCLE_DEFAULTS);
  });
});

describe('pickReorderLead', () => {
  it('món tới hạn sớm nhất dẫn tin; các món còn lại đếm vào "và N món khác"', () => {
    const a = { variationId: 'a', productName: 'Nước giặt', remindAt: new Date('2026-12-10') };
    const b = { variationId: 'b', productName: 'Rau muống', remindAt: new Date('2026-12-08') };
    const c = { variationId: 'c', productName: 'Cải ngọt', remindAt: new Date('2026-12-08') };
    const lead = pickReorderLead([a, b, c]);
    expect(lead.lead.variationId).toBe('b');
    expect(lead.label).toBe('Rau muống và 2 món khác');
  });
  it('một món: chỉ tên món', () => {
    const only = { variationId: 'a', productName: 'Nước giặt', remindAt: new Date('2026-12-10') };
    expect(pickReorderLead([only]).label).toBe('Nước giặt');
  });
});
