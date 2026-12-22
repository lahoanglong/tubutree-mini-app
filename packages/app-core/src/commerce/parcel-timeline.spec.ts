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
  parcel: tubu,
  siblings: [
    { code: 'TB102', status: 'PENDING_PAYMENT', parcel: flowerToday },
    { code: 'TB101', status: 'CONFIRMED', parcel: food },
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

  it('mỗi kiện một dòng gọn: tên kiện, mã, trạng thái, lịch giao; xếp Tubu, Thực phẩm, Hoa và đánh dấu kiện đang xem', () => {
    const cards = buildParcelCards(order, { now: NOW, currentTubuEta: 'Dự kiến 18/12' });
    expect(cards).toEqual([
      { code: 'TB100', current: true, kind: 'tubu', title: 'Kiện Tubu Tree', status: 'SHIPPING', eta: 'Dự kiến 18/12' },
      { code: 'TB101', current: false, kind: 'food', title: 'Kiện Thực phẩm', status: 'CONFIRMED', eta: 'Dự kiến giao 17/12' },
      { code: 'TB102', current: false, kind: 'flower', title: 'Kiện Hoa', status: 'PENDING_PAYMENT', eta: 'Giao hôm nay, khung 10:00–12:00' },
    ]);
  });

  it('kiện thường của đơn anh em không mượn lịch của kiện đang xem; API cũ không có parcel coi là Tubu', () => {
    const cards = buildParcelCards({ code: 'A', status: 'CONFIRMED', siblings: [{ code: 'B', status: 'CONFIRMED' }] }, { now: NOW, currentTubuEta: 'x' });
    expect(cards.map((c) => [c.code, c.kind, c.eta])).toEqual([['A', 'tubu', 'x'], ['B', 'tubu', null]]);
  });

  it('kiện do gian đối tác tự giao mà không thuộc khu Thực phẩm/Hoa: ghi tên gian, không ghi "Kiện Tubu Tree"', () => {
    const titles = (o: ParcelOrderInput) => buildParcelCards(o, { now: NOW }).map((c) => [c.code, c.title]);
    expect(titles({ code: 'A', status: 'CONFIRMED', parcel: tubu, fulfilment: { name: 'Tubu Tree' }, siblings: [{ code: 'B', status: 'CONFIRMED', parcel: tubu, fulfillerName: 'Quà Xinh' }] })).toEqual([
      ['A', 'Kiện Tubu Tree'],
      ['B', 'Kiện Quà Xinh'],
    ]);
    expect(titles({ code: 'B', status: 'CONFIRMED', parcel: tubu, fulfilment: { name: 'Quà Xinh' }, siblings: [{ code: 'A', status: 'CONFIRMED', parcel: tubu, fulfillerName: 'Tubu Tree' }] })).toEqual([
      ['A', 'Kiện Tubu Tree'],
      ['B', 'Kiện Quà Xinh'],
    ]);
    // Khu Thực phẩm/Hoa giữ tên khu dù gian tự giao.
    expect(titles({ ...order, siblings: [{ code: 'TB101', status: 'CONFIRMED', parcel: food, fulfillerName: 'Chợ Deli' }] })[1]).toEqual(['TB101', 'Kiện Thực phẩm']);
  });
});

describe('parcelEta', () => {
  it('Hoa chọn ngày khác hôm nay nói rõ ngày và khung giờ', () => {
    expect(parcelEta('flower', 'CONFIRMED', { deliveryDate: '2026-12-20', slot: '14:00-16:00' }, NOW)).toBe('Giao 20/12, khung 14:00–16:00');
  });
  it('Hoa giao hôm nay không hứa "hoả tốc" (chỉ hứa khi còn khung, xem flowerExpressPolicy): ghi hôm nay, có khung thì kèm khung', () => {
    expect(parcelEta('flower', 'CONFIRMED', { deliveryDate: '2026-12-16', slot: null }, NOW)).toBe('Giao hôm nay');
    expect(parcelEta('flower', 'CONFIRMED', flowerToday, NOW)).toBe('Giao hôm nay, khung 10:00–12:00');
  });
  it('Hoa không ghi ngày thì không đoán lịch', () => {
    expect(parcelEta('flower', 'CONFIRMED', { deliveryDate: null, slot: null }, NOW)).toBeNull();
  });
  it('ngày hôm nay tính theo giờ Việt Nam, không theo UTC', () => {
    const lateUtc = new Date('2026-12-16T18:30:00Z'); // 01:30 ngày 17 giờ VN
    expect(parcelEta('flower', 'CONFIRMED', { deliveryDate: '2026-12-17', slot: '08:00-10:00' }, lateUtc)).toBe('Giao hôm nay, khung 08:00–10:00');
  });
  it('đã giao, đã huỷ hoặc hoàn thì không có lịch (trạng thái đã nói đủ, không lặp "Giao thành công · Đã giao xong")', () => {
    expect(parcelEta('food', 'DELIVERED', food, NOW)).toBeNull();
    expect(parcelEta('food', 'CANCELLED', food, NOW)).toBeNull();
    expect(parcelEta('flower', 'RETURNED', flowerToday, NOW)).toBeNull();
  });
  it('Thực phẩm chưa có ngày thì không đoán', () => {
    expect(parcelEta('food', 'CONFIRMED', { deliveryDate: null, slot: null }, NOW)).toBeNull();
  });
});
