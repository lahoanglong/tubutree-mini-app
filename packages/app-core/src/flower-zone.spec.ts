import { describe, expect, it } from 'vitest';
import { CARD_MESSAGE_MAX, FLOWER_BADGE_TEXT, FLOWER_CARD_TEMPLATES, FLOWER_DELIVERY_SLOTS, FLOWER_FULFILLMENT_PARTNER, FLOWER_LEAD_MINUTES, FLOWER_MAX_DAYS_AHEAD, buildFlowerFulfillmentPayload, flowerSlotAvailable, isFlowerOrder, normalizeFlowerInput, validateFlowerOrder } from './flower-zone';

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
      value: { cardMessage: 'Chúc mừng sinh nhật mẹ!', recipientName: 'Nguyễn Thị Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: '2026-12-08', photoBeforeDelivery: true, hideSender: false },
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

  it('ngày giao: hôm qua không; hôm nay chỉ khi còn khung giờ chưa qua (xem các ca khung giờ bên dưới)', () => {
    expect(validateFlowerOrder({ ...GOOD, deliveryDate: '2026-12-06' }, NOW)).toMatchObject({ ok: false, errors: { deliveryDate: expect.any(String) } });
    expect(validateFlowerOrder({ ...GOOD, deliveryDate: '2026-12-07' }, NOW)).toMatchObject({ ok: false, errors: { deliverySlot: expect.any(String) } });
  });

  it('hôm nay: khung giờ đã qua hoặc chưa đủ thời gian chuẩn bị bị từ chối, khung còn đủ thời gian được', () => {
    const MORNING = new Date('2026-12-07T04:00:00Z'); // 11:00 giờ Việt Nam; thời gian chuẩn bị 120 phút => khung bắt đầu từ 13:00
    expect(FLOWER_LEAD_MINUTES).toBe(120);
    const today = { ...GOOD, deliveryDate: '2026-12-07' };
    expect(validateFlowerOrder({ ...today, deliverySlot: '08:00-10:00' }, MORNING)).toMatchObject({ ok: false, errors: { deliverySlot: expect.any(String) } });
    expect(validateFlowerOrder({ ...today, deliverySlot: '12:00-14:00' }, MORNING)).toMatchObject({ ok: false, errors: { deliverySlot: expect.any(String) } });
    expect(validateFlowerOrder({ ...today, deliverySlot: '14:00-16:00' }, MORNING).ok).toBe(true);
    // Ngày mai thì mọi khung đều được dù bây giờ đã 21:00.
    expect(validateFlowerOrder({ ...GOOD, deliveryDate: '2026-12-08', deliverySlot: '08:00-10:00' }, NOW).ok).toBe(true);
  });

  it('flowerSlotAvailable: cùng luật cho giao diện (tắt khung đã qua), ngày khác hôm nay luôn còn', () => {
    const MORNING = new Date('2026-12-07T04:00:00Z');
    expect(flowerSlotAvailable('2026-12-07', '12:00-14:00', MORNING)).toBe(false);
    expect(flowerSlotAvailable('2026-12-07', '14:00-16:00', MORNING)).toBe(true);
    expect(flowerSlotAvailable('2026-12-08', '08:00-10:00', MORNING)).toBe(true);
  });

  it('ngày giao tối đa hôm nay + 30 ngày (giờ Việt Nam)', () => {
    expect(FLOWER_MAX_DAYS_AHEAD).toBe(30);
    expect(validateFlowerOrder({ ...GOOD, deliveryDate: '2027-01-06' }, NOW).ok).toBe(true);
    expect(validateFlowerOrder({ ...GOOD, deliveryDate: '2027-01-07' }, NOW)).toMatchObject({ ok: false, errors: { deliveryDate: expect.any(String) } });
    expect(validateFlowerOrder({ ...GOOD, deliveryDate: '9999-12-31' }, NOW)).toMatchObject({ ok: false, errors: { deliveryDate: expect.any(String) } });
  });

  it('tên người nhận và lời chúc: ký tự điều khiển bị từ chối, ký tự đảo chiều/độ rộng 0 bị bỏ khỏi giá trị lưu', () => {
    expect(validateFlowerOrder({ ...GOOD, recipientName: 'Lan\u0007An' }, NOW)).toMatchObject({ ok: false, errors: { recipientName: expect.any(String) } });
    const r = validateFlowerOrder({ ...GOOD, recipientName: 'Lan\u202EnaL\u200B An', cardMessage: 'Chúc\u202E mừng\u2066\uFEFF' }, NOW);
    expect(r.ok && r.value.recipientName).toBe('LannaL An');
    expect(r.ok && r.value.cardMessage).toBe('Chúc mừng');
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
      hideSender: false,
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

  it('sáu khung 2 giờ phủ 08:00–20:00; khung 3 giờ của bản trước không còn mời chọn cho đơn mới nhưng đơn cũ và lần gửi lại vẫn đọc được', () => {
    expect(FLOWER_DELIVERY_SLOTS).toEqual(['08:00-10:00', '10:00-12:00', '12:00-14:00', '14:00-16:00', '16:00-18:00', '18:00-20:00']);
    const legacy = { ...GOOD, deliveryDate: '2026-12-08', deliverySlot: '15:00-18:00' };
    expect(validateFlowerOrder(legacy, NOW)).toMatchObject({ ok: false, errors: { deliverySlot: expect.any(String) } });
    expect(normalizeFlowerInput(legacy)?.deliverySlot).toBe('15:00-18:00');
    const stored = { fulfillmentPartner: 'LAVIEESTBELLE', cardMessage: null, recipient: { name: 'Lan', phone: '0912345678' }, delivery: { date: '2026-12-08', slot: '12:00-15:00' }, photoBeforeDelivery: false };
    expect(parseStoredFlower({ flower: stored })?.delivery.slot).toBe('12:00-15:00');
  });

  it('bốn câu chúc nhanh: nhãn riêng biệt, vừa giới hạn lời chúc và qua kiểm hợp lệ', () => {
    expect(FLOWER_CARD_TEMPLATES.map((t) => t.label)).toEqual(['Sinh nhật', 'Khai trương', 'Cảm ơn', 'Chúc sức khoẻ']);
    for (const t of FLOWER_CARD_TEMPLATES) {
      expect([...t.text].length).toBeLessThanOrEqual(CARD_MESSAGE_MAX);
      expect(validateFlowerOrder({ ...GOOD, deliveryDate: '2026-12-08', cardMessage: t.text }, NOW).ok).toBe(true);
    }
  });
});

describe('flower-zone: hoả tốc trong ngày ngoài khung 08:00–20:00 (R43, giờ Việt Nam)', () => {
  const TODAY = '2026-12-12';
  const at = (hhmm: string) => new Date(`${TODAY}T${hhmm}:00+07:00`);
  const order = (slot: string, date = TODAY) => ({ ...GOOD, deliverySlot: slot, deliveryDate: date });

  it('sau 20:00 (20:30): hôm nay không còn khung nào, câu báo đúng; ngày mai vẫn đặt được mọi khung', () => {
    for (const slot of FLOWER_DELIVERY_SLOTS) {
      const r = validateFlowerOrder(order(slot), at('20:30'));
      expect(r).toMatchObject({ ok: false, errors: { deliverySlot: 'Khung giờ này đã qua hoặc không đủ thời gian chuẩn bị. Chọn khung muộn hơn hoặc ngày khác.' } });
      expect(flowerSlotAvailable(TODAY, slot, at('20:30'))).toBe(false);
      expect(validateFlowerOrder(order(slot, '2026-12-13'), at('20:30')).ok).toBe(true);
    }
  });

  it('trước 08:00 (07:30): khung 08:00–10:00 hôm nay không kịp (cần 2 giờ chuẩn bị), khung 10:00–12:00 trở đi được', () => {
    expect(validateFlowerOrder(order('08:00-10:00'), at('07:30')).ok).toBe(false);
    expect(validateFlowerOrder(order('10:00-12:00'), at('07:30')).ok).toBe(true);
  });

  it('đúng mốc 2 giờ: 08:00 đặt khung 10:00 được, 08:01 thì không', () => {
    expect(validateFlowerOrder(order('10:00-12:00'), at('08:00')).ok).toBe(true);
    expect(validateFlowerOrder(order('10:00-12:00'), at('08:01')).ok).toBe(false);
  });

  it('khung cuối 18:00–20:00 hôm nay chỉ còn khi đặt không muộn hơn 16:00', () => {
    expect(validateFlowerOrder(order('18:00-20:00'), at('16:00')).ok).toBe(true);
    expect(validateFlowerOrder(order('18:00-20:00'), at('16:01')).ok).toBe(false);
  });

  it('múi giờ máy không đổi kết quả: 20:30 giờ VN (13:30Z) là sau khung dù máy ở UTC', () => {
    expect(validateFlowerOrder(order('18:00-20:00'), new Date('2026-12-12T13:30:00Z')).ok).toBe(false);
  });

  it('đặt ngày hôm qua (giờ VN) bị từ chối, không phải lỗi khung giờ', () => {
    expect(validateFlowerOrder(order('10:00-12:00', '2026-12-11'), at('09:00'))).toMatchObject({ ok: false, errors: { deliveryDate: 'Ngày giao không được ở quá khứ.' } });
  });
});

describe('ẩn người tặng (hideSender)', () => {
  const ok = (extra: object) => { const r = validateFlowerOrder({ ...GOOD, ...extra }, NOW); if (!r.ok) throw new Error('x'); return r.value; };
  it('hideSender mặc định false, bật thì giữ true', () => {
    expect(ok({}).hideSender).toBe(false);
    expect(ok({ hideSender: true }).hideSender).toBe(true);
  });
  it('ghi chú nói rõ không ghi tên người tặng; không bật thì không nhắc', () => {
    expect(composeFlowerNote(ok({ hideSender: true }))).toContain('ẩn tên người tặng');
    expect(composeFlowerNote(ok({}))).not.toContain('ẩn tên');
  });
  it('khuôn gửi MSS và dạng lưu mang hideSender, đọc lại đúng; đơn cũ không có khoá là false', () => {
    const stored = storedFlowerOf(ok({ hideSender: true }));
    expect(stored.hideSender).toBe(true);
    expect(parseStoredFlower({ flower: stored })?.hideSender).toBe(true);
    const { hideSender: _h, ...old } = stored;
    expect(parseStoredFlower({ flower: old })?.hideSender).toBe(false);
  });
});
