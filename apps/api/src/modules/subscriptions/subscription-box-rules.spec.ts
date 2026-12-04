import { boxScheduleMismatch, classifyBoxLine, MAX_BOX_ITEMS, resumeNextRunAt, validateBoxItems } from './subscription-box-rules';

const it = (n: number) => Array.from({ length: n }, (_, i) => ({ variationId: `v${i}`, quantity: 1 }));
const sched = { userId: 'u', addressId: 'a', intervalWeeks: 4, paymentMethod: 'COD', runDay: '2026-12-10' };

describe('validateBoxItems', () => {
  test('tạo hộp: cần 2..8 món, không trùng', () => {
    expect(validateBoxItems(it(1))).toMatch(/từ 2 món/);
    expect(validateBoxItems(it(2))).toBeNull();
    expect(validateBoxItems(it(MAX_BOX_ITEMS))).toBeNull();
    expect(validateBoxItems(it(MAX_BOX_ITEMS + 1))).toMatch(/tối đa 8/);
    expect(validateBoxItems([...it(2), { variationId: 'v0', quantity: 2 }])).toMatch(/một dòng/);
    expect(validateBoxItems([])).toMatch(/ít nhất một món/);
  });
  test('thêm món: tính cả món đã có', () => {
    expect(validateBoxItems(it(1), { existingCount: 7 })).toBeNull();
    expect(validateBoxItems(it(2), { existingCount: 7 })).toMatch(/tối đa 8/);
  });
});

describe('boxScheduleMismatch', () => {
  test('khớp hết hoặc rỗng: null', () => {
    expect(boxScheduleMismatch([])).toBeNull();
    expect(boxScheduleMismatch([sched, { ...sched }])).toBeNull();
  });
  test.each(['userId', 'addressId', 'intervalWeeks', 'paymentMethod', 'runDay'] as const)('lệch %s', (k) => {
    expect(boxScheduleMismatch([sched, { ...sched, [k]: k === 'intervalWeeks' ? 6 : 'x' }])).toBe(k);
  });
});

describe('classifyBoxLine', () => {
  test('ngừng bán thắng mọi thứ, đối tác kế, hết hàng chỉ bỏ kỳ này', () => {
    expect(classifyBoxLine({ sellable: false, partnerOwned: true, inStock: false })).toBe('detach_discontinued');
    expect(classifyBoxLine({ sellable: true, partnerOwned: true, inStock: false })).toBe('detach_partner');
    expect(classifyBoxLine({ sellable: true, partnerOwned: false, inStock: false })).toBe('skip_this_cycle');
    expect(classifyBoxLine({ sellable: true, partnerOwned: false, inStock: true })).toBe('ship');
  });
});

describe('resumeNextRunAt (cùng luật setStatus gói lẻ)', () => {
  const todayVn = new Date('2026-12-04T00:00:00+07:00');
  const base = { intervalWeeks: 4, todayVn, cronHourVn: 3 };
  const at = (iso: string) => new Date(iso);
  test('hẹn từ mai trở đi: giữ nguyên', () => {
    const n = at('2026-12-10T00:00:00+07:00');
    expect(resumeNextRunAt({ ...base, nextRunAt: n, now: at('2026-12-04T10:00:00+07:00') })).toEqual(n);
  });
  test('hẹn hôm nay, cron chưa chạy (1h sáng): giữ nguyên', () => {
    const n = at('2026-12-04T00:00:00+07:00');
    expect(resumeNextRunAt({ ...base, nextRunAt: n, now: at('2026-12-04T01:00:00+07:00') })).toEqual(n);
  });
  test('hẹn hôm nay mà cron đã chạy, giờ lẻ còn ở tương lai: dời sang 0h ngày mai', () => {
    expect(resumeNextRunAt({ ...base, nextRunAt: at('2026-12-04T14:00:00+07:00'), now: at('2026-12-04T10:00:00+07:00') })).toEqual(at('2026-12-05T00:00:00+07:00'));
  });
  test('đã lỡ kỳ: dời một chu kỳ từ hôm nay', () => {
    expect(resumeNextRunAt({ ...base, nextRunAt: at('2026-11-20T00:00:00+07:00'), now: at('2026-12-04T10:00:00+07:00') })).toEqual(at('2027-01-01T00:00:00+07:00'));
  });
});
