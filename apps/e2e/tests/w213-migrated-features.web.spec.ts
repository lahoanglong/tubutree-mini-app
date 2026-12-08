import { writeFileSync } from 'fs';
import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test';
import { wishlistSavedPriceLabel } from '../../../packages/app-core/src/commerce/wishlist-saved-price';
import { addVariation, openDb, seedProduct, seedUser } from './support/w213-db';

/**
 * W213: API thật + Postgres tạm (web-gate.sh, E2E_W176_FLAGS_ON=1 bật `wishlist.saved_price_enabled` và `subscriptions.box_enabled` trước khi API chạy).
 * Chạy: E2E_W176_FLAGS_ON=1 apps/e2e/scripts/web-gate.sh --project='Web Customer Mobile' --no-deps tests/w213-migrated-features.web.spec.ts
 * (scope web không có project API nên spec đặt ở project web, gọi thẳng API qua APIRequestContext riêng; chỉ chạy ở 'Web Customer Mobile'.)
 * - Giá lúc lưu yêu thích (W166): máy chủ ghi mốc, giữ mốc cũ khi lưu trùng, xoá-lưu lại mốc mới, giá lỗi không thành mốc, nhãn không bịa giảm khi thẻ đổi phân loại.
 * - Hộp định kỳ (W209): tạo / liệt kê / sửa / bỏ kỳ / tạm dừng / bỏ món / huỷ qua HTTP thật.
 * Payload `/me/wishlist` thật được ghi ra W213_FIXTURE_OUT (mặc định /tmp/w213-wishlist-real.json) để spec web và Mini vẽ đúng dữ liệu này.
 */
const API_BASE = `http://127.0.0.1:${process.env.E2E_API_PORT ?? '3121'}/api/`;
let request: APIRequestContext;
test.beforeAll(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'một project là đủ');
  test.skip(process.env.E2E_W176_FLAGS_ON !== '1', 'chỉ chạy qua web-gate.sh với E2E_W176_FLAGS_ON=1: cờ phải bật trước khi API chạy (CI không đặt)');
  request = await pwRequest.newContext({ baseURL: API_BASE });
});
test.afterAll(async () => {
  await request?.dispose();
});
const FIXTURE_OUT = process.env.W213_FIXTURE_OUT ?? '/tmp/w213-wishlist-real.json';
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
type Card = { id: string; basePrice: number; salePrice: number | null; inStock: boolean; savedPrice?: number | null; repVariationId?: string };

const wishlist = async (_r: APIRequestContext, token: string): Promise<Card[]> => {
  const res = await request.get('me/wishlist', { headers: auth(token) });
  expect(res.status()).toBe(200);
  return (await res.json()) as Card[];
};

test.describe('W213 — giá lúc lưu yêu thích (W166)', () => {
  test('lưu → mốc; giá giảm → nhãn; lưu trùng giữ mốc; xoá-lưu lại mốc mới; giá lỗi không mốc; thêm cỡ rẻ hơn không bịa giảm', async () => {
    const db = openDb();
    try {
      const { user, token } = await seedUser(db);
      const { product, variation } = await seedProduct(db, { retail: 200_000 });
      const row = () => db.wishlist.findUnique({ where: { userId_productId: { userId: user.id, productId: product.id } } });

      const add = await request.post('me/wishlist', { headers: auth(token), data: { productId: product.id } });
      expect(add.status(), await add.text()).toBeLessThan(300);
      expect(await row()).toMatchObject({ priceAtSave: 200_000, variationIdAtSave: variation.id });

      // Giá chưa đổi: có savedPrice nhưng chưa có nhãn.
      let [card] = await wishlist(request, token);
      expect(card).toMatchObject({ savedPrice: 200_000, basePrice: 200_000 });
      expect(wishlistSavedPriceLabel(card!)).toBeNull();

      // Giá giảm 25%: nhãn.
      await db.variation.update({ where: { id: variation.id }, data: { salePrice: 150_000 } });
      [card] = await wishlist(request, token);
      expect(card).toMatchObject({ savedPrice: 200_000, salePrice: 150_000 });
      expect(wishlistSavedPriceLabel(card!)).toBe('Giảm 25% từ khi bạn lưu');
      writeFileSync(FIXTURE_OUT, JSON.stringify({ token, cards: await wishlist(request, token) }, null, 2));

      // Lưu trùng: mốc cũ giữ nguyên dù giá đã đổi.
      await request.post('me/wishlist', { headers: auth(token), data: { productId: product.id } });
      expect((await row()).priceAtSave).toBe(200_000);

      // Thêm cỡ nhỏ rẻ hơn (thẻ nay đại diện bằng phân loại khác): không có nhãn giảm giá.
      await addVariation(db, product.id, { retail: 80_000 });
      [card] = await wishlist(request, token);
      expect(card!.savedPrice).toBeNull();
      expect(wishlistSavedPriceLabel(card!)).toBeNull();

      // Xoá rồi lưu lại: mốc mới theo giá lúc đó (phân loại đại diện mới 80.000).
      await request.delete(`me/wishlist/${product.id}`, { headers: auth(token) });
      expect(await row()).toBeNull();
      await request.post('me/wishlist', { headers: auth(token), data: { productId: product.id } });
      expect((await row()).priceAtSave).toBe(80_000);

      // Giá lỗi (≤ 1.000đ): không thành mốc, không nhãn.
      const bad = await seedProduct(db, { retail: 900 });
      await request.post('me/wishlist', { headers: auth(token), data: { productId: bad.product.id } });
      expect(await db.wishlist.findUnique({ where: { userId_productId: { userId: user.id, productId: bad.product.id } } })).toMatchObject({ priceAtSave: null, variationIdAtSave: null });
    } finally {
      await db.$disconnect();
    }
  });

  test('dòng lưu trước khi có cột (priceAtSave NULL): savedPrice null, không nhãn', async () => {
    const db = openDb();
    try {
      const { user, token } = await seedUser(db);
      const { product } = await seedProduct(db, { retail: 100_000, sale: 70_000 });
      await db.wishlist.create({ data: { userId: user.id, productId: product.id } });
      const [card] = await wishlist(request, token);
      expect(card!.savedPrice).toBeNull();
      expect(wishlistSavedPriceLabel(card!)).toBeNull();
    } finally {
      await db.$disconnect();
    }
  });
});

test.describe('W213 — hộp định kỳ nhiều món (W209)', () => {
  test('tạo hộp 2 món → liệt kê → sửa chu kỳ → bỏ kỳ → tạm dừng → bỏ món → huỷ; người khác bị 404', async () => {
    const db = openDb();
    try {
      const { user, address, token } = await seedUser(db);
      const other = await seedUser(db);
      const a = await seedProduct(db, { retail: 120_000 });
      const b = await seedProduct(db, { retail: 90_000 });
      const startDate = new Date(Date.now() + 7 * 3600e3 + 7 * 864e5).toISOString().slice(0, 10);

      const created = await request.post('me/subscriptions/boxes', {
        headers: auth(token),
        data: { items: [{ variationId: a.variation.id, quantity: 1 }, { variationId: b.variation.id, quantity: 2 }], intervalWeeks: 4, addressId: address.id, startDate, paymentMethod: 'COD' },
      });
      expect(created.status(), await created.text()).toBeLessThan(300);
      const { boxId, firstOrder } = (await created.json()) as { boxId: string; firstOrder: unknown };
      expect(boxId).toBeTruthy();
      expect(firstOrder).toBeNull(); // hẹn ngày giao sau 7 ngày: chưa ra đơn đầu
      expect(await db.subscription.count({ where: { boxId, userId: user.id } })).toBe(2);

      const list = await request.get('me/subscriptions/boxes', { headers: auth(token) });
      expect(list.status()).toBe(200);
      expect(JSON.stringify(await list.json())).toContain(boxId);

      expect((await request.patch(`me/subscriptions/boxes/${boxId}`, { headers: auth(token), data: { intervalWeeks: 6 } })).status()).toBeLessThan(300);
      expect(await db.subscription.findMany({ where: { boxId }, select: { intervalWeeks: true } })).toEqual([{ intervalWeeks: 6 }, { intervalWeeks: 6 }]);

      // Người khác không thấy / không sửa được hộp. Chu kỳ phải hợp lệ (4, 6, 8, 10): giá trị ngoài danh sách bị DTO chặn 400 trước khi tới kiểm quyền.
      expect((await request.patch(`me/subscriptions/boxes/${boxId}`, { headers: auth(other.token), data: { intervalWeeks: 8 } })).status()).toBe(404);

      expect((await request.post(`me/subscriptions/boxes/${boxId}/skip`, { headers: auth(token), data: {} })).status()).toBeLessThan(300);
      expect((await request.post(`me/subscriptions/boxes/${boxId}/status`, { headers: auth(token), data: { status: 'PAUSED' } })).status()).toBeLessThan(300);
      expect(await db.subscription.count({ where: { boxId, status: 'PAUSED' } })).toBe(2);

      const subs = await db.subscription.findMany({ where: { boxId }, select: { id: true } });
      expect((await request.delete(`me/subscriptions/boxes/${boxId}/items/${subs[0].id}`, { headers: auth(token) })).status()).toBeLessThan(300);

      expect((await request.post(`me/subscriptions/boxes/${boxId}/status`, { headers: auth(token), data: { status: 'CANCELLED' } })).status()).toBeLessThan(300);
      expect(await db.subscription.count({ where: { boxId, status: 'ACTIVE' } })).toBe(0);
    } finally {
      await db.$disconnect();
    }
  });

  test('đặt hộp không địa chỉ của mình → 400; ít hơn 2 món không phải hộp → 400', async () => {
    const db = openDb();
    try {
      const { token, address } = await seedUser(db);
      const stranger = await seedUser(db);
      const a = await seedProduct(db, { retail: 120_000 });
      const b = await seedProduct(db, { retail: 90_000 });
      const items = [{ variationId: a.variation.id, quantity: 1 }, { variationId: b.variation.id, quantity: 1 }];
      const wrongAddr = await request.post('me/subscriptions/boxes', { headers: auth(token), data: { items, intervalWeeks: 4, addressId: stranger.address.id, paymentMethod: 'COD' } });
      expect(wrongAddr.status()).toBe(400);
      const single = await request.post('me/subscriptions/boxes', { headers: auth(token), data: { items: items.slice(0, 1), intervalWeeks: 4, addressId: address.id, paymentMethod: 'COD' } });
      expect(single.status()).toBe(400);
    } finally {
      await db.$disconnect();
    }
  });
});
