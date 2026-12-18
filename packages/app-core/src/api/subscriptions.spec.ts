import { describe, expect, it } from 'vitest';
import { fakeHttp } from './fake-http';
import {
  MAX_START_DAYS_AHEAD,
  RESCHEDULE_MAX_DAYS_AHEAD,
  SUBSCRIPTION_PAYMENT_METHODS,
  createSubscription,
  getSubscriptions,
  programOfferFor,
  runSubscriptionNow,
  setSubscriptionStatus,
  skipSubscriptionCycle,
  subscriptionDeliveryDate,
  subscriptionIntervalLabel,
  updateSubscription,
} from './subscriptions';

describe('subscriptions — hợp đồng gọi API', () => {
  it('hằng số khớp API', () => {
    expect(SUBSCRIPTION_PAYMENT_METHODS).toEqual(['COD', 'WALLET', 'BANK_TRANSFER']);
    expect(MAX_START_DAYS_AHEAD).toBe(60);
    expect(RESCHEDULE_MAX_DAYS_AHEAD).toBe(90);
  });

  it('đặt định kỳ', async () => {
    const { http, calls } = fakeHttp();
    const create = { variationId: 'v1', quantity: 1, intervalWeeks: 2, addressId: 'a1', startDate: '2026-11-01', paymentMethod: 'COD' as const };
    await getSubscriptions(http);
    await createSubscription(http, create);
    await updateSubscription(http, 's1', { quantity: 2 });
    await setSubscriptionStatus(http, 's1', 'PAUSED');
    await skipSubscriptionCycle(http, 's1', '2026-11-24T17:00:00.000Z');
    await updateSubscription(http, 's1', { nextRunDate: '2026-12-01' });
    await runSubscriptionNow(http, 's1');
    expect(calls).toEqual([
      { method: 'get', path: '/me/subscriptions' },
      { method: 'post', path: '/me/subscriptions', body: create },
      { method: 'patch', path: '/me/subscriptions/s1', body: { quantity: 2 } },
      { method: 'post', path: '/me/subscriptions/s1/status', body: { status: 'PAUSED' } },
      { method: 'post', path: '/me/subscriptions/s1/skip', body: { expectedNextRunAt: '2026-11-24T17:00:00.000Z' } },
      { method: 'patch', path: '/me/subscriptions/s1', body: { nextRunDate: '2026-12-01' } },
      { method: 'post', path: '/me/subscriptions/s1/run-now' },
    ]);
  });
});

describe('subscriptions — chương trình đối tác', () => {
  describe('programOfferFor', () => {
    const programs = { food: { pct: 0.05, weeks: [1, 2, 4] }, flower: { pct: 0.08, weeks: [2, 4] } };

    it('trả chương trình đang mở theo khoá chương trình', () => {
      expect(programOfferFor(programs, 'food')).toEqual({ program: 'food', pct: 0.05, weeks: [1, 2, 4] });
      expect(programOfferFor(programs, 'flower')).toEqual({ program: 'flower', pct: 0.08, weeks: [2, 4] });
    });

    it('null khi sản phẩm không thuộc chương trình nào hoặc khoá lạ', () => {
      expect(programOfferFor(programs, null)).toBeNull();
      expect(programOfferFor(programs, undefined)).toBeNull();
      expect(programOfferFor(programs, 'xyz' as never)).toBeNull();
      expect(programOfferFor(programs, '' as never)).toBeNull();
    });

    it('null khi chương trình tắt (không có khoá) hay cấu hình thiếu', () => {
      expect(programOfferFor({ flower: programs.flower }, 'food')).toBeNull();
      expect(programOfferFor({}, 'flower')).toBeNull();
      expect(programOfferFor(undefined, 'food')).toBeNull();
      expect(programOfferFor(null, 'food')).toBeNull();
      expect(programOfferFor('food', 'food')).toBeNull();
    });

    it('null khi cấu hình sai kiểu: % ngoài (0,1), weeks không phải mảng', () => {
      for (const pct of [0, 1, -0.1, 5, Number.NaN, '0.05']) expect(programOfferFor({ food: { pct, weeks: [1] } }, 'food')).toBeNull();
      expect(programOfferFor({ food: { pct: 0.05, weeks: 'x' } }, 'food')).toBeNull();
      expect(programOfferFor({ food: { pct: 0.05 } }, 'food')).toBeNull();
    });

    it('bỏ nhịp không phải số nguyên dương; không còn nhịp nào thì null', () => {
      expect(programOfferFor({ food: { pct: 0.05, weeks: [1, 0, -2, 1.5, '4', 4] } }, 'food')).toEqual({ program: 'food', pct: 0.05, weeks: [1, 4] });
      expect(programOfferFor({ food: { pct: 0.05, weeks: [] } }, 'food')).toBeNull();
      expect(programOfferFor({ food: { pct: 0.05, weeks: [0, 'x'] } }, 'food')).toBeNull();
    });
  });

  it('subscriptionIntervalLabel: 1 tuần, 2 tuần, tháng', () => {
    expect(subscriptionIntervalLabel(1)).toBe('Mỗi tuần');
    expect(subscriptionIntervalLabel(2)).toBe('2 tuần/lần');
    expect(subscriptionIntervalLabel(4)).toBe('Mỗi tháng');
    expect(subscriptionIntervalLabel(3)).toBe('3 tuần/lần');
  });

  describe('subscriptionDeliveryDate', () => {
    it('ưu tiên ngày giao của API', () => {
      expect(subscriptionDeliveryDate({ nextRunAt: '2026-12-19T17:00:00.000Z', nextDeliveryDate: '2026-12-21' })).toBe('2026-12-21');
    });

    it('API cũ không trả: ngày giờ VN của nextRunAt (0h VN = 17h UTC hôm trước)', () => {
      expect(subscriptionDeliveryDate({ nextRunAt: '2026-12-19T17:00:00.000Z' })).toBe('2026-12-20');
      expect(subscriptionDeliveryDate({ nextRunAt: '2026-12-20T16:59:59.000Z' })).toBe('2026-12-20');
      expect(subscriptionDeliveryDate({ nextRunAt: '2026-12-20T00:00:00.000Z' })).toBe('2026-12-20');
    });
  });

  it('dời ngày gói đối tác gửi nextDeliveryDate kèm expectedNextRunAt, không có nextRunDate', async () => {
    const { http, calls } = fakeHttp();
    const patch = { nextDeliveryDate: '2026-12-21', expectedNextRunAt: '2026-12-19T17:00:00.000Z' };
    await updateSubscription(http, 'f1', patch);
    expect(calls).toEqual([{ method: 'patch', path: '/me/subscriptions/f1', body: patch }]);
    expect(calls[0]!.body).not.toHaveProperty('nextRunDate');
  });

  it('tạo gói hoa gửi khung giờ và lời chúc, PATCH sửa khung giờ và bỏ lời chúc bằng null', async () => {
    const { http, calls } = fakeHttp();
    const create = {
      variationId: 'v9', quantity: 1, intervalWeeks: 2, addressId: 'a1', paymentMethod: 'WALLET' as const, deliverySlot: '08:00-10:00', cardMessage: 'Chúc mẹ khoẻ',
    };
    await createSubscription(http, create);
    await updateSubscription(http, 's9', { deliverySlot: '10:00-12:00', cardMessage: null });
    expect(calls).toEqual([
      { method: 'post', path: '/me/subscriptions', body: create },
      { method: 'patch', path: '/me/subscriptions/s9', body: { deliverySlot: '10:00-12:00', cardMessage: null } },
    ]);
  });
});
