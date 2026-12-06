import { describe, expect, it } from 'vitest';
import { viSubscriptions } from './vi-subscriptions';
import { viCheckout } from './vi-checkout';
import { vi } from './vi';
import { homeCopy } from '@tubutree/app-core/home-copy';

/** D8-18: hai câu `${n} điểm` thô không qua formatPoints, không màn nào dùng (nhãn thật ở utils/checkout-rules.ts). */
describe('viCheckout không giữ câu điểm chết (D8-18)', () => {
  it.each(['pointsUse', 'pointsAvailable'])('%s đã xoá', (key) => {
    expect(Object.keys(viCheckout)).not.toContain(key);
  });
});

/** Bỏ qua kỳ trên thẻ và trong sheet giữ chân báo bằng `skipDoneText` (ngày kỳ kế máy chủ trả), câu chung cũ không màn nào dùng. */
describe('viSubscriptions không giữ câu bỏ kỳ chết', () => {
  it('skipOk đã xoá', () => {
    expect(Object.keys(viSubscriptions)).not.toContain('skipOk');
  });
});

/** Khoá chữ không màn nào đọc nằm cả trong gói đầu Mini App (object literal Rollup không bỏ từng khoá được): xoá, không để quay lại. */
describe('gói đầu không giữ khoá chữ chết', () => {
  it.each(['descriptionMore', 'descriptionLess'])('vi.product.%s đã xoá', (key) => {
    expect(Object.keys(vi.product)).not.toContain(key);
  });

  it.each([
    ['member', ['checkIn', 'checkedIn', 'rewards']],
    ['todo', ['openOrder', 'shippingMany', 'preparingMany']],
    ['reorder', ['seeAll']],
    ['categories', ['brands']],
    ['guestGift', ['linking']],
    ['offers', ['rewardsTitle', 'rewardsHint', 'myRewards', 'myRewardsHint', 'couponsTitle', 'couponsCount', 'couponExpiring', 'loginTitle', 'loginBody']],
  ] as const)('homeCopy.%s đã xoá các khoá chết', (group, keys) => {
    for (const key of keys) expect(Object.keys(homeCopy[group])).not.toContain(key);
  });
});
