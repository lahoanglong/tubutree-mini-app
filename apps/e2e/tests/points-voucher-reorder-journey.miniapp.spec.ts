import type { CouponDTO } from '../../../packages/app-core/src/api/loyalty';
import type { RedeemRewardResultDTO, RewardCatalogDTO } from '@tubutree/shared-types';
import type { Page } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';
import {
  mockBuyFlowSession,
  mockHomeBestSellers,
  PURCHASED,
  THUMB,
} from './support/buy-flow-mocks';
import { mockExternalPoints } from './support/external-points-mocks';
import { hubPanel, hubTab, pathAndSearch } from './support/offers-mocks';
import { mockCollectable, mockCouponHistory } from './support/voucher-mocks';

/**
 * Zalo Mini App E2E: một hành trình liền mạch, API mock có trạng thái.
 *   1. /points/scan: gửi mã vận đơn sàn → ghi nhận, điểm chờ cộng.
 *   2. Đến mốc cộng: điểm vào số dư (mô phỏng bằng đổi trạng thái mock, vì mốc cộng là việc của máy chủ).
 *   3. /offers?tab=rewards: đổi điểm lấy voucher, điểm bị trừ đúng, mã vào ví ở tab "Mã của tôi".
 *   4. Trang chủ: "Mua lại món quen" một chạm thêm đúng một món vào giỏ.
 * Mỗi bước kiểm đúng lời gọi gửi đi (thân, tiêu đề Idempotency-Key), không chỉ chữ trên màn hình. Không có lệnh thật nào chạm máy chủ.
 */
test.use({ viewport: { width: 375, height: 812 } });

const CLAIM_POINTS = 1250;
const START_POINTS = 100;
const REWARD = {
  id: 'reward-freeship',
  name: 'Miễn phí vận chuyển',
  pointsCost: 1000,
  minOrder: 99_000,
} as const;
const COUPON_CODE = 'FS-E2E-JOURNEY';

const bought = (n: number, inStock = true) => ({
  ...PURCHASED,
  variationId: `var-j${n}`,
  productId: `prod-j${n}`,
  slug: `san-pham-j${n}`,
  productName: `Món quen ${n}`,
  variationName: '',
  thumbnail: THUMB,
  price: 40_000 + n * 10_000,
  timesBought: n === 1 ? 4 : 1,
  stock: inStock ? 9 : 0,
  inStock,
});
const PURCHASED_ITEMS = [bought(1), bought(2), bought(3), bought(4, false)];
const EMPTY_CART = {
  items: [],
  couponCode: null,
  subtotal: 0,
  discount: 0,
  freeship: false,
  freeshipThreshold: 200_000,
  itemCount: 0,
};

interface Wallet {
  points: number;
  coupons: CouponDTO[];
}

function catalog(w: Wallet): RewardCatalogDTO {
  return {
    pointsBalance: w.points,
    pointsConvertedBalance: 0,
    lockedPoints: 0,
    redeemablePoints: w.points,
    giftClaimDays: 60,
    claimPoint: null,
    rewards: [
      {
        id: REWARD.id,
        kind: 'VOUCHER',
        name: REWARD.name,
        description: `${REWARD.name} cho đơn từ 99.000đ`,
        label: null,
        pointsCost: REWARD.pointsCost,
        imageUrl: null,
        stockRemaining: null,
        soldOut: false,
        canRedeem: w.points >= REWARD.pointsCost,
        claimInstructions: null,
        voucher: {
          type: 'FREESHIP',
          value: 0,
          minOrder: REWARD.minOrder,
          maxDiscount: null,
          validDays: 30,
        },
        sortOrder: 1,
      },
    ],
  } as RewardCatalogDTO;
}

function mockWalletJourney(api: MockApi): Wallet {
  const w: Wallet = { points: START_POINTS, coupons: [] };
  api.get('/me/loyalty', () => ({
    pointsBalance: w.points,
    tierPoints: 60,
    tier: { id: 'tier-1', name: 'Mầm Xanh', multiplier: 1, perks: [] },
    nextTier: { id: 'tier-2', name: 'Lộc Biếc', minPoints: 500, pointsToGo: 440 },
    tiers: [
      { id: 'tier-1', name: 'Mầm Xanh', minPoints: 0, multiplier: 1 },
      { id: 'tier-2', name: 'Lộc Biếc', minPoints: 500, multiplier: 1.2 },
    ],
  }));
  api.get('/me/loyalty/rewards', () => catalog(w));
  api.get('/me/loyalty/rewards/mine', []);
  api.get('/me/points/transactions', []);
  api.get('/me/coupons', () => w.coupons);
  api.post('/me/loyalty/rewards/:id/redeem', ({ params, call }) => {
    expect(call.headers['idempotency-key']).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(params.id).toBe(REWARD.id);
    w.points -= REWARD.pointsCost;
    const coupon: CouponDTO = {
      code: COUPON_CODE,
      title: REWARD.name,
      type: 'FREESHIP',
      value: 0,
      minOrder: REWARD.minOrder,
      maxDiscount: null,
      endAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    };
    w.coupons = [...w.coupons, coupon];
    const res: RedeemRewardResultDTO = {
      success: true,
      message: `Đổi thành công ${REWARD.name}!`,
      pointsSpent: REWARD.pointsCost,
      remainingPoints: w.points,
      redemption: {
        id: 'red-journey',
        giftId: REWARD.id,
        giftKind: 'VOUCHER',
        giftName: REWARD.name,
        pointsCost: REWARD.pointsCost,
        status: 'FULFILLED',
        code: null,
        claimExpiresAt: null,
        claimPoint: null,
        fulfilledAt: new Date().toISOString(),
        cancelledAt: null,
        cancelReason: null,
        refundedPoints: null,
        couponCode: coupon.code,
        createdAt: new Date().toISOString(),
      },
      coupon,
    };
    return res;
  });
  return w;
}

const strip = (page: Page) => page.getByTestId('quick-reorder');
const adds = (page: Page) => page.getByTestId('quick-reorder-add');

test('Tích điểm đơn sàn → đổi voucher → mua lại một chạm', async ({ page, api }) => {
  // Thứ tự quan trọng: mock đăng ký sau thắng mock đăng ký trước, và mockSession đăng ký lần hai sẽ xoá /me/purchased-items.
  mockBuyFlowSession(api, { purchased: { items: PURCHASED_ITEMS, nextCursor: null } });
  mockHomeBestSellers(api);
  const wallet = mockWalletJourney(api);
  mockCollectable(api, []);
  mockCouponHistory(api, []);
  api.post('/cart/items', { ...EMPTY_CART, itemCount: 1 });
  const expectedCreditAt = new Date(Date.now() + 7 * 864e5).toISOString();
  mockExternalPoints(api, {
    submit: {
      status: 'CLAIMED',
      claimId: 'claim-j1',
      channel: 'Shopee',
      maskedCode: 'SPX***789',
      points: CLAIM_POINTS,
      expectedCreditAt,
      message: 'ok',
    },
  });
  await page.addInitScript(() => {
    localStorage.setItem(
      'tubu_home_kind',
      JSON.stringify({ userId: 'user-4a', kind: 'returning' }),
    );
  });

  // 1. Tích điểm đơn sàn.
  await page.goto('/points/scan');
  await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
  await page.getByRole('button', { name: 'Tích điểm' }).click();
  const result = page.getByTestId('claim-result');
  await expect(result).toContainText('Đã ghi nhận đơn Shopee SPX***789', { timeout: 15_000 });
  await expect(result).toContainText('1.250 Điểm Xanh đang chờ cộng');
  expect(api.callsTo('POST', '/me/external-points/claims').map((c) => c.body)).toEqual([
    { code: 'SPXVN0123456789', via: 'typed' },
  ]);
  expect(
    api.callsTo('POST', '/me/loyalty/rewards/:id/redeem'),
    'điểm chờ chưa đổi được',
  ).toHaveLength(0);

  // 2. Đến mốc cộng: máy chủ cộng điểm vào số dư.
  wallet.points += CLAIM_POINTS;

  // 3. Đổi voucher.
  await page.goto('/offers?tab=rewards');
  const reward = page.locator('[data-reward]').filter({ hasText: REWARD.name });
  await expect(reward.getByRole('button', { name: 'Đổi' })).toBeVisible({ timeout: 15_000 });
  await reward.getByRole('button', { name: 'Đổi' }).click();
  const redeemed = api.waitForCall('POST', '/me/loyalty/rewards/:id/redeem');
  await page.getByRole('button', { name: 'Xác nhận đổi' }).click();
  expect((await redeemed).path).toBe(`/me/loyalty/rewards/${REWARD.id}/redeem`);
  await expect(page.getByText(`Mã ${COUPON_CODE} đã vào ví mã giảm giá`)).toBeVisible({
    timeout: 10_000,
  });
  expect(wallet.points).toBe(START_POINTS + CLAIM_POINTS - REWARD.pointsCost);
  expect(api.callsTo('POST', '/me/loyalty/rewards/:id/redeem')).toHaveLength(1);

  // Mã nằm trong ví của khách.
  await page.goto('/offers?tab=wallet');
  await expect(hubTab(page, 'Mã của tôi')).toHaveAttribute('aria-selected', 'true', {
    timeout: 15_000,
  });
  await expect(hubPanel(page, 'Mã của tôi').getByRole('group')).toHaveCount(1, { timeout: 15_000 });
  await expect(hubPanel(page, 'Mã của tôi').getByRole('group').first()).toContainText('Miễn phí');
  expect(pathAndSearch(page)).toBe('/offers?tab=wallet');

  // 4. Mua lại một chạm: ba món còn hàng, một món hết hàng không có thẻ.
  await page.goto('/');
  await expect(strip(page)).toBeVisible({ timeout: 20_000 });
  await expect(adds(page)).toHaveCount(3);
  const added = api.waitForCall('POST', '/cart/items');
  await adds(page).nth(1).click();
  expect((await added).body).toEqual({
    variationId: 'var-j2',
    quantity: 1,
    addSource: 'repurchase',
  });
  await expect(page).toHaveURL(/\/$/);
  expect(api.callsTo('POST', '/cart/items')).toHaveLength(1);
  expect(api.callsTo('POST', '/cart/items/batch')).toHaveLength(0);
});
