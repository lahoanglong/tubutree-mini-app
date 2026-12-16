import { describe, expect, it } from 'vitest';
import { parcelOfShippingAddress } from '@tubutree/shared-types';
import { buildParcelCards, parcelEta, type ParcelOrderInput } from './parcel-timeline';

// 10:00 giờ Việt Nam ngày 2026-12-16
const NOW = new Date('2026-12-16T03:00:00Z');
const food = { kind: 'food' as const, deliveryDate: '2026-12-17', slot: null };
const flowerToday = { kind: 'flower' as const, deliveryDate: '2026-12-16', slot: '10:00-12:00' };
const tubu = { kind: 'tubu' as const, deliveryDate: null, slot: null };

const order: ParcelOrderInput = {
  code: 'TB100',
  status: 'SHIPPING',
  total: 300_000,
  fulfilment: { name: 'Tubu Tree' },
  parcel: tubu,
  siblings: [
    { code: 'TB102', status: 'PENDING_PAYMENT', total: 90_000, fulfillerName: 'La Vie Est Belle', parcel: flowerToday },
    { code: 'TB101', status: 'CONFIRMED', total: 150_000, fulfillerName: 'Chợ Deli', parcel: food },
  ],
};

describe('parcelOfShippingAddress', () => {
  it('đọc Thực phẩm, Hoa, thường và bỏ giá trị sai khuôn', () => {
    expect(parcelOfShippingAddress({ food: { date: '2026-12-17' } })).toEqual(food);
    expect(parcelOfShippingAddress({ flower: { delivery: { date: '2026-12-16', slot: '10:00-12:00' } } })).toEqual(flowerToday);
    expect(parcelOfShippingAddress({ ward: 'P1' })).toEqual(tubu);
    expect(parcelOfShippingAddress(null)).toEqual(tubu);
    expect(parcelOfShippingAddress({ food: { date: 'mai' } })).toEqual({ kind: 'food', deliveryDate: null, slot: null });
    expect(parcelOfShippingAddress({ flower: { delivery: { date: '2026-12-16', slot: 'sáng' } }, food: { date: '2026-12-17' } })).toMatchObject({ kind: 'flower', slot: null });
  });
});

describe('buildParcelCards', () => {
  it('không tách kiện thì rỗng', () => {
    expect(buildParcelCards({ ...order, siblings: [] }, { now: NOW })).toEqual([]);
    expect(buildParcelCards({ ...order, siblings: undefined }, { now: NOW })).toEqual([]);
  });

  it('xếp Tubu, Thực phẩm, Hoa và đánh dấu kiện đang xem', () => {
    const cards = buildParcelCards(order, { now: NOW, currentTubuEta: 'Dự kiến 18/12' });
    expect(cards.map((c) => [c.code, c.kind, c.current])).toEqual([
      ['TB100', 'tubu', true],
      ['TB101', 'food', false],
      ['TB102', 'flower', false],
    ]);
    expect(cards.map((c) => c.title)).toEqual(['Kiện Tubu Tree', 'Kiện Thực phẩm', 'Kiện Hoa']);
    expect(cards.map((c) => c.scope)).toEqual(['Giao toàn quốc', 'Chỉ giao TP.HCM', 'Chỉ giao TP.HCM']);
  });

  it('mỗi kiện có tiến trình và lịch giao riêng', () => {
    const [t, f, h] = buildParcelCards(order, { now: NOW, currentTubuEta: 'Dự kiến 18/12' });
    expect(t!.eta).toBe('Dự kiến 18/12');
    expect(t!.steps.find((s) => s.state === 'current')?.key).toBe('shipping');
    expect(f!.eta).toBe('Dự kiến giao 17/12');
    expect(f!.steps.find((s) => s.state === 'current')?.key).toBe('preparing');
    expect(h!.eta).toBe('Giao hoả tốc trong ngày (10:00–12:00)');
    expect(h!.steps.find((s) => s.state === 'current')?.key).toBe('received');
  });

  it('kiện thường của đơn anh em không mượn lịch của kiện đang xem; API cũ không có parcel coi là Tubu', () => {
    const cards = buildParcelCards({ code: 'A', status: 'CONFIRMED', total: 1, siblings: [{ code: 'B', status: 'CONFIRMED', total: 2 }] }, { now: NOW, currentTubuEta: 'x' });
    expect(cards.map((c) => [c.code, c.kind, c.eta])).toEqual([['A', 'tubu', 'x'], ['B', 'tubu', null]]);
  });
});

describe('parcelEta', () => {
  it('Hoa chọn ngày khác hôm nay nói rõ ngày và khung giờ', () => {
    expect(parcelEta('flower', 'CONFIRMED', { deliveryDate: '2026-12-20', slot: '14:00-16:00' }, NOW)).toBe('Giao 20/12, khung 14:00–16:00');
  });
  it('Hoa không ghi ngày hoặc khung thì nói hoả tốc', () => {
    expect(parcelEta('flower', 'CONFIRMED', { deliveryDate: null, slot: null }, NOW)).toBe('Giao hoả tốc trong ngày');
  });
  it('ngày hôm nay tính theo giờ Việt Nam, không theo UTC', () => {
    const lateUtc = new Date('2026-12-16T18:30:00Z'); // 01:30 ngày 17 giờ VN
    expect(parcelEta('flower', 'CONFIRMED', { deliveryDate: '2026-12-17', slot: '08:00-10:00' }, lateUtc)).toBe('Giao hoả tốc trong ngày (08:00–10:00)');
  });
  it('đã giao thì báo xong, đã huỷ hoặc hoàn thì không có lịch', () => {
    expect(parcelEta('food', 'DELIVERED', food, NOW)).toBe('Đã giao xong');
    expect(parcelEta('food', 'CANCELLED', food, NOW)).toBeNull();
    expect(parcelEta('flower', 'RETURNED', flowerToday, NOW)).toBeNull();
  });
  it('Thực phẩm chưa có ngày thì không đoán', () => {
    expect(parcelEta('food', 'CONFIRMED', { deliveryDate: null, slot: null }, NOW)).toBeNull();
  });
});
