import { describe, expect, it } from 'vitest';
import { CARD_MESSAGE_MAX, FLOWER_BADGE_TEXT, FLOWER_DELIVERY_SLOTS, FLOWER_FULFILLMENT_PARTNER, buildFlowerFulfillmentPayload, isFlowerOrder, validateFlowerOrder } from './flower-zone';

const NOW = new Date('2026-12-07T14:00:00Z'); // 21:00 ngày 07/12 giờ Việt Nam
const GOOD = { cardMessage: ' Chúc mừng sinh nhật mẹ! ', recipientName: '  Nguyễn  Thị Lan ', recipientPhone: '+84912345678', deliverySlot: '10:00-12:00', deliveryDate: '2026-12-08', photoBeforeDelivery: true };

describe('flower-zone', () => {
  it('hằng số: nhãn đối tác đúng chữ PO chốt, đối tác LAVIEESTBELLE', () => {
    expect(FLOWER_BADGE_TEXT).toBe('Giao bởi La Vie Est Belle - Flower & Gift');
    expect(FLOWER_FULFILLMENT_PARTNER).toBe('LAVIEESTBELLE');
  });

  it('đủ ô hợp lệ: chuẩn hoá tên, số, lời chúc', () => {
    expect(validateFlowerOrder(GOOD, NOW)).toEqual({
      ok: true,
      value: { cardMessage: 'Chúc mừng sinh nhật mẹ!', recipientName: 'Nguyễn Thị Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: '2026-12-08', photoBeforeDelivery: true },
    });
  });

  it('lời chúc là tuỳ chọn: trống thì null; ảnh trước khi giao mặc định không', () => {
    const r = validateFlowerOrder({ ...GOOD, cardMessage: '   ', photoBeforeDelivery: undefined }, NOW);
    expect(r.ok && r.value.cardMessage).toBeNull();
    expect(r.ok && r.value.photoBeforeDelivery).toBe(false);
  });

  it('lời chúc quá trần hoặc có ký tự điều khiển bị từ chối; xuống dòng được giữ', () => {
    expect(validateFlowerOrder({ ...GOOD, cardMessage: 'a'.repeat(CARD_MESSAGE_MAX + 1) }, NOW)).toMatchObject({ ok: false, errors: { cardMessage: expect.any(String) } });
    expect(validateFlowerOrder({ ...GOOD, cardMessage: 'a\u0007b' }, NOW)).toMatchObject({ ok: false });
    const ok = validateFlowerOrder({ ...GOOD, cardMessage: 'Dòng 1\nDòng 2' }, NOW);
    expect(ok.ok && ok.value.cardMessage).toBe('Dòng 1\nDòng 2');
  });

  it('thiếu hoặc sai người nhận, số, khung giờ, ngày', () => {
    const r = validateFlowerOrder({ recipientName: 'A', recipientPhone: '12345', deliverySlot: '03:00-04:00', deliveryDate: '2026-02-31' }, NOW);
    expect(r).toEqual({ ok: false, errors: { recipientName: expect.any(String), recipientPhone: expect.any(String), deliverySlot: expect.any(String), deliveryDate: expect.any(String) } });
  });

  it('ngày giao: hôm nay (giờ Việt Nam) được, hôm qua không', () => {
    expect(validateFlowerOrder({ ...GOOD, deliveryDate: '2026-12-07' }, NOW).ok).toBe(true);
    expect(validateFlowerOrder({ ...GOOD, deliveryDate: '2026-12-06' }, NOW)).toMatchObject({ ok: false, errors: { deliveryDate: expect.any(String) } });
  });

  it('mọi khung giờ khai báo đều qua kiểm', () => {
    for (const s of FLOWER_DELIVERY_SLOTS) expect(validateFlowerOrder({ ...GOOD, deliverySlot: s }, NOW).ok).toBe(true);
  });

  it('khuôn gửi MSS có fulfillmentPartner, lời chúc, người nhận, khung giờ', () => {
    const r = validateFlowerOrder(GOOD, NOW);
    if (!r.ok) throw new Error('x');
    expect(buildFlowerFulfillmentPayload('TT123', r.value)).toEqual({
      fulfillmentPartner: 'LAVIEESTBELLE',
      orderCode: 'TT123',
      cardMessage: 'Chúc mừng sinh nhật mẹ!',
      recipient: { name: 'Nguyễn Thị Lan', phone: '0912345678' },
      delivery: { date: '2026-12-08', slot: '10:00-12:00' },
      photoBeforeDelivery: true,
    });
  });

  it('isFlowerOrder: chỉ khi mọi dòng thuộc đối tác hoa', () => {
    expect(isFlowerOrder([])).toBe(false);
    expect(isFlowerOrder([{ fulfillmentPartner: 'LAVIEESTBELLE' }])).toBe(true);
    expect(isFlowerOrder([{ fulfillmentPartner: 'LAVIEESTBELLE' }, { fulfillmentPartner: null }])).toBe(false);
  });
});

import { FLOWER_DELIVERY_WINDOW } from './flower-zone';
describe('FLOWER_DELIVERY_WINDOW', () => {
  it('khớp đầu và cuối của các khung giờ', () => {
    expect(FLOWER_DELIVERY_SLOTS[0].startsWith(FLOWER_DELIVERY_WINDOW.from)).toBe(true);
    expect(FLOWER_DELIVERY_SLOTS[FLOWER_DELIVERY_SLOTS.length - 1]!.endsWith(FLOWER_DELIVERY_WINDOW.to)).toBe(true);
  });
});

import { composeFlowerNote, isFlowerProductSlug, parseStoredFlower, storedFlowerOf } from './flower-zone';
describe('đơn hoa: ghi chú và dữ liệu lưu', () => {
  const v = (() => { const r = validateFlowerOrder({ ...GOOD, cardMessage: 'Dòng 1\nDòng 2' }, NOW); if (!r.ok) throw new Error('x'); return r.value; })();
  it('composeFlowerNote gồm ngày, khung giờ, người nhận, thiệp, ảnh', () => {
    expect(composeFlowerNote(v)).toBe('[HOA] Giao 2026-12-08 khung 10:00–12:00; người nhận Nguyễn Thị Lan 0912345678; thiệp: «Dòng 1 / Dòng 2»; gửi ảnh hoa trước khi giao');
    expect(composeFlowerNote({ ...v, cardMessage: null, photoBeforeDelivery: false })).toContain('không thiệp');
  });
  it('lưu rồi đọc lại đúng; thiếu hoặc sai đối tác/khuôn thì null', () => {
    const stored = storedFlowerOf(v);
    expect(stored).not.toHaveProperty('orderCode');
    expect(parseStoredFlower({ province: 'x', flower: stored })).toEqual(stored);
    expect(parseStoredFlower({})).toBeNull();
    expect(parseStoredFlower(null)).toBeNull();
    expect(parseStoredFlower({ flower: { ...stored, fulfillmentPartner: 'OTHER' } })).toBeNull();
    expect(parseStoredFlower({ flower: { ...stored, delivery: { date: '2026-12-08', slot: '01:00-02:00' } } })).toBeNull();
    expect(parseStoredFlower({ flower: { ...stored, recipient: { name: 'A', phone: '123' } } })).toBeNull();
  });
  it('isFlowerProductSlug theo tiền tố lveb-', () => {
    expect(isFlowerProductSlug('lveb-rose')).toBe(true);
    expect(isFlowerProductSlug('rose')).toBe(false);
  });
});
