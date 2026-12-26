import { partnerAutoCancelAt } from './partner-prepaid';

const T0 = new Date('2026-12-24T01:00:00.000Z');
const order = (over: Record<string, unknown> = {}) =>
  ({
    status: 'PENDING_PAYMENT',
    paymentStatus: 'UNPAID',
    fulfiller: 'MERCHANT',
    paymentMethod: 'BANK_TRANSFER',
    createdAt: T0,
    paymentHoldUntil: new Date('2026-12-24T05:00:00.000Z'),
    autoCancelBlockedAt: null,
    paymentUnlinkedAt: null,
    pancakeAttention: null,
    pancakePaidReported: null,
    ...over,
  }) as never;

describe('partnerAutoCancelAt: lúc hệ thống tự huỷ đơn đối tác chờ tiền, cùng mốc với cron', () => {
  it('hạn khách trả cộng 30 phút ân hạn', () => {
    expect(partnerAutoCancelAt(order(), 24)?.toISOString()).toBe('2026-12-24T05:30:00.000Z');
  });

  it('không muộn hơn hạn chờ tiền chung', () => {
    expect(partnerAutoCancelAt(order({ paymentHoldUntil: new Date('2026-12-25T01:00:00.000Z') }), 24)?.toISOString()).toBe('2026-12-25T01:00:00.000Z');
  });

  it('có dấu tiền đang về hoặc cần xử lý: cron theo hạn ngắn bỏ qua, chỉ còn hạn chung', () => {
    for (const over of [{ pancakeAttention: 'Chuyển thiếu' }, { pancakePaidReported: 100_000 }]) {
      expect(partnerAutoCancelAt(order(over), 24)?.toISOString()).toBe('2026-12-25T01:00:00.000Z');
    }
  });

  it('Pancake báo đã trả mà chưa gắn đúng đơn: chỉ hoãn 48 giờ kể từ khoản đầu, hết hoãn cron vẫn huỷ', () => {
    const later = new Date('2026-12-24T03:00:00.000Z');
    expect(partnerAutoCancelAt(order({ paymentUnlinkedAt: later, paymentUnlinkedFirstAt: T0 }), 24)?.toISOString()).toBe('2026-12-26T01:00:00.000Z');
    expect(partnerAutoCancelAt(order({ paymentUnlinkedAt: later, paymentUnlinkedFirstAt: null }), 24)?.toISOString()).toBe('2026-12-26T03:00:00.000Z');
  });

  it('hết 48 giờ hoãn lúc 21:55 giờ Việt Nam: chờ tới 12:00 trưa hôm sau', () => {
    const first = new Date('2026-12-29T21:55:00+07:00');
    expect(partnerAutoCancelAt(order({ paymentUnlinkedAt: first, paymentUnlinkedFirstAt: first }), 24)).toEqual(new Date('2027-01-01T12:00:00+07:00'));
  });

  it('hạn trả 06:00 sáng: chờ tới trưa, kể cả khi hạn chung rơi vào buổi sáng hoặc đã nhận một phần tiền', () => {
    const night = { createdAt: new Date('2026-12-24T09:30:00+07:00'), paymentHoldUntil: new Date('2026-12-25T06:00:00+07:00') };
    expect(partnerAutoCancelAt(order(night), 24)).toEqual(new Date('2026-12-25T12:00:00+07:00'));
    expect(partnerAutoCancelAt(order({ ...night, pancakePaidReported: 100_000 }), 24)).toEqual(new Date('2026-12-25T12:00:00+07:00'));
    expect(partnerAutoCancelAt(order({ ...night, createdAt: new Date('2026-12-24T20:00:00+07:00') }), 24)).toEqual(new Date('2026-12-25T12:30:00+07:00'));
  });

  it('đơn hệ thống không tự huỷ, đã trả, hay không phải đơn đối tác trả trước: không có mốc', () => {
    for (const over of [
      { autoCancelBlockedAt: T0 },
      { paymentStatus: 'PAID' },
      { status: 'CANCELLED' },
      { fulfiller: 'TUBU' },
      { paymentHoldUntil: null },
    ]) {
      expect(partnerAutoCancelAt(order(over), 24)).toBeNull();
    }
  });
});
