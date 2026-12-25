import type { MockApi } from './mock-api';

const mission = (code: string, title: string) => ({ code, title, url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null });
const prizes = ['50 Điểm Xanh', 'Ly tre', '100 Điểm Xanh', 'Thêm 1 lượt'].map((label, i) => ({
  id: `p${i}`, label, type: 'POINTS', text: label, angle: 45 + i * 90, fill: ['#8c1c13', '#1f4d35', '#7a5608', '#1f4d35'][i],
  d: ['M0 0L0 -98A98 98 0 0 1 98 0Z', 'M0 0L98 0A98 98 0 0 1 0 98Z', 'M0 0L0 98A98 98 0 0 1 -98 0Z', 'M0 0L-98 0A98 98 0 0 1 0 -98Z'][i],
}));

export const wheelState = (tickets: number, spins: number) => ({
  welcomeText: '',
  event: { slug: 'christmas-2026', title: 'Vòng quay Giáng Sinh 2026', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, endsAt: '2027-01-01T00:00:00Z', rules: ['Một quà hiện vật cho mỗi số điện thoại.'], open: true },
  prizes,
  milestones: [{ at: 3, name: 'Rương Bạc', labels: [], opened: false }, { at: 5, name: 'Rương Vàng', labels: [], opened: false }],
  me: {
    tickets,
    spins,
    gifts: [{ id: 'c1', label: 'Ly tre Pineboo', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận' }],
    groups: [
      { title: 'Shopee · Ưu tiên', collapsed: false, items: [mission('FOLLOW_SHOPEE_PINEBOO', 'Follow Shopee Pineboo')] },
      { title: 'Xem thêm kênh khác', collapsed: true, items: [mission('FOLLOW_X_TUBUTREE', 'Follow X')] },
    ],
  },
});

export const EVENT_GIFT = {
  claimId: 'c1',
  label: 'Ly tre Pineboo',
  productName: 'Ly tre Pineboo',
  imageUrl: null,
  expiresAt: '2027-01-01T00:00:00Z',
  freeshipThresholdVnd: 199_000,
  flatFee: 19_000,
  freeLine: 'Đơn đã được miễn phí giao',
  moreLine: 'Mua thêm {0} để được miễn phí giao',
};

/** Phần `outOfStock` của GET /event-wheel/cart-gift: quà trong giỏ mà kho đang hết. */
export const GIFT_OUT_OF_STOCK = {
  claimId: 'c1',
  label: 'Ly tre Pineboo',
  line: 'Quà tạm hết nên chưa kèm được vào đơn. Quà giữ đến hết ngày 30/12, có lại trước đó thì tự vào giỏ, sau đó quà hết hạn.',
};

export function mockWheel(api: MockApi): void {
  api.get('/event-wheel/active', { slug: 'christmas-2026' });
  api.post('/event-wheel/events/christmas-2026/enter', wheelState(3, 0));
  api.post('/event-wheel/events/christmas-2026/spin', {
    result: { id: 's1', prizeId: 'p0', label: '50 Điểm Xanh', type: 'POINTS', line: 'Điểm Xanh đã cộng vào tài khoản của bạn.' },
    state: wheelState(2, 1),
  });
}

export function mockEventGift(api: MockApi): void {
  api.get('/config/public', { freeshipThreshold: 200_000, eventWheelEnabled: true });
  api.get('/event-wheel/cart-gift', { gift: EVENT_GIFT, suggestions: [{ variationId: 'v-goi-y', name: 'Món gợi ý', price: 30_000, imageUrl: null }] });
}

/** Kiện Tubu 150.000đ (chưa đủ 199k) và kiện đối tác 100.000đ: cả giỏ 250.000đ. */
export const mixedShipments = () => [
  { key: 'TUBU', fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' }, itemIds: ['i1'], subtotal: 150_000, discount: 0, shippingFee: 19_000, total: 169_000 },
  { key: 'shop-1', fulfiller: { kind: 'MERCHANT', storefrontId: 'shop-1', name: 'Gian đối tác' }, itemIds: ['i2'], subtotal: 100_000, discount: 0, shippingFee: 19_000, total: 119_000 },
];
