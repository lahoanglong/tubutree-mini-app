import type { Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { DIA_CHI_DAI, MA_DAI, NGUOI_NHAN_DAI, PHAN_LOAI_DAI, TEN_MON_DAI } from './du-lieu-dai';
import { itemOf, mockWorld, STATES } from './order-detail-states';

/** Đơn có mã giảm giá, tên món, người nhận và địa chỉ dài như thật; trả mã đơn để spec mở màn chi tiết của app mình đang đo. */
export async function mockDonDai(api: MockApi, page: Page, side: 'miniapp' | 'web'): Promise<string> {
  const now = Date.now();
  const base = STATES[0]!;
  const world = base.world(now);
  const order = {
    ...world.order,
    items: [itemOf(1, { productName: TEN_MON_DAI, variationName: PHAN_LOAI_DAI, quantity: 12, unitPrice: 1_189_000, total: 14_268_000 })],
    subtotal: 14_268_000,
    discount: 1_250_000,
    couponCode: MA_DAI,
    couponDiscount: 1_250_000,
    total: 14_268_000 - 1_250_000 + world.order.shippingFee,
    shippingAddress: { ...world.order.shippingAddress, recipient: NGUOI_NHAN_DAI, phone: '0900000002', street: DIA_CHI_DAI },
  };
  await mockWorld(api, page, side, { ...base, world: () => ({ ...world, order }) }, now);
  return order.code;
}
