import {
  PURCHASE_FUNNEL_STEPS,
  RECYCLE_FUNNEL_STEPS,
  type LaunchWatchDTO,
  type LaunchWatchFraud,
  type LaunchWatchFunnelRow,
  type LaunchWatchWebhookReject,
  type PurchaseFunnelDTO,
} from '@tubutree/shared-types';

/** Số mẫu của `/admin/analytics/launch-watch` và `/admin/analytics/purchase-funnel`. CHỈ dùng trong *.spec.tsx. */
export const recycleRows = (counts: Partial<Record<LaunchWatchFunnelRow['step'], [number, number, number]>> = {}): LaunchWatchFunnelRow[] =>
  RECYCLE_FUNNEL_STEPS.map((step) => {
    const [web, miniapp, total] = counts[step] ?? [0, 0, 0];
    return { step, web, miniapp, total };
  });

export const fraudSample = (over: Partial<LaunchWatchFraud> = {}): LaunchWatchFraud => ({
  unverifiedPhone: { totalRequests: 10, requests: 4, users: 2, pointsAwarded: 35 },
  zeroGift: { attached: 3, accounts: 2, maxPerAccount: 2, ordersOverOne: 0, ordersBelowMin: 0, countedSince: '2026-11-16T08:17:00.000Z' },
  freeShipRecycle: { orders: 3, users: 2, totalOrders: 5, shareOfOrdersPct: 60, withConfirmedWaste: 2 },
  ...over,
});

/** Một đơn mang hơn 1 quà và hai đơn dưới mức tối thiểu: hai ô đỏ, một ô vàng. */
export const badFraud = () =>
  fraudSample({
    unverifiedPhone: { totalRequests: 50, requests: 50, users: 40, pointsAwarded: 30 },
    zeroGift: { attached: 6, accounts: 2, maxPerAccount: 3, ordersOverOne: 1, ordersBelowMin: 2, countedSince: '2026-11-16T08:17:00.000Z' },
  });

export const webhookReject = (source: 'pancake' | 'gomdon', lastHour = 0, last24h = 0, alert = false): LaunchWatchWebhookReject => ({
  source,
  lastHour,
  last24h,
  peakPerHour: lastHour,
  lastAt: lastHour > 0 ? '2026-11-16T06:55:00.000Z' : null,
  alert,
});

export const launchWatchSample = (over: Partial<LaunchWatchDTO> = {}): LaunchWatchDTO => ({
  generatedAt: '2026-11-16T07:05:00.000Z',
  windows: {
    h72: {
      funnel: { rows: recycleRows({ enter: [6, 5, 8], submitted: [2, 2, 3] }), confirmedRequests: 3, confirmedUsers: 2 },
      fraud: fraudSample(),
    },
    d7: {
      funnel: { rows: recycleRows({ enter: [60, 50, 80], submitted: [20, 20, 40] }), confirmedRequests: 31, confirmedUsers: 25 },
      fraud: fraudSample({ freeShipRecycle: { orders: 10, users: 9, totalOrders: 40, shareOfOrdersPct: 25, withConfirmedWaste: 7 } }),
    },
    d30: {
      funnel: { rows: recycleRows({ enter: [600, 500, 1234], submitted: [200, 200, 400] }), confirmedRequests: 310, confirmedUsers: 250 },
      fraud: fraudSample(),
    },
  },
  secondOrder: { windowDays: 14, matured: { customers: 8, withSecond: 3 }, pending: { customers: 5, withSecond: 2 } },
  webhookRejects: { thresholdPerHour: 10, sources: [webhookReject('pancake'), webhookReject('gomdon')] },
  ...over,
});

/** Vi phạm luật gắn quà trong đúng một kỳ. */
export const launchWatchWithFraud = (win: keyof LaunchWatchDTO['windows'] = 'h72'): LaunchWatchDTO => {
  const d = launchWatchSample();
  d.windows[win].fraud = badFraud();
  return d;
};

const purchase = (scale: number) => ({
  rows: PURCHASE_FUNNEL_STEPS.map((step, i) => ({ step, web: (5 - i) * scale, miniapp: (4 - i) * scale, total: (9 - 2 * i) * scale })),
  sessions: { web: 12 * scale, miniapp: 8 * scale, total: 20 * scale },
});
export const purchaseFunnelSample = (): PurchaseFunnelDTO => ({ generatedAt: '2026-11-16T07:05:00.000Z', windows: { h72: purchase(1), d7: purchase(10), d30: purchase(100) } });
export const funnelBySourceSample = () => ({ generatedAt: '2026-11-16T07:05:00.000Z', window: 'h72', dimension: 'source', rows: [], other: null });
