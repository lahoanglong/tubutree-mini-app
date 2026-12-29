import path from 'node:path';
import type { Locator } from '@playwright/test';
import { expect, mockSession, test } from './support/mock-api';
import { BINH_SUA, CATALOG, NRC, XA_PHONG } from './support/discovery-mocks';
import { pdpCombo } from './support/bundle-mocks';
import { HOME_PUBLIC } from './support/home-merged';
import { mockTourWorld, tourUser, TOUR_PRODUCT_SLUG } from './support/tour-world';
import type { BundleDTO, BundleItemDTO } from '../../../packages/app-core/src/api/bundle';

/**
 * Ba khối mua sắm ở 375px trên Mini App: thẻ Combo tiết kiệm gọn và cao bằng nhau, khối Vườn Xanh (chuỗi 7 ngày, quà Ngày 7, 5 trò chơi), thẻ
 * Chi tiết sản phẩm mở sẵn (lưới thông số hai cột, mô tả 5 mục có Xem thêm/Thu gọn). Có `SHOT_DIR` thì chụp từng khối vào `<SHOT_DIR>/miniapp/`.
 */
test.use({ viewport: { width: 375, height: 812 } });

async function shot(el: Locator, name: string): Promise<void> {
  const dir = process.env.SHOT_DIR;
  if (!dir) return;
  await el.screenshot({ path: path.join(dir, 'miniapp', `${name}.png`), animations: 'disabled' });
}

const item = (x: (typeof CATALOG)[number]): BundleItemDTO => ({
  productId: x.id, variationId: `var-${x.id}`, maxQty: 1, addonPrice: null, inStock: true,
  product: { id: x.id, slug: x.slug, brand: x.brand, name: x.name, thumbnail: x.thumbnail, basePrice: x.basePrice, salePrice: x.salePrice, isFeatured: false, inStock: true, repVariationId: `var-${x.id}` } as BundleItemDTO['product'],
});
const COMBOS: BundleDTO[] = [
  pdpCombo({ id: 'bd-a', title: 'Combo bếp xanh', items: [item(NRC), item(XA_PHONG)] }),
  pdpCombo({ id: 'bd-b', title: 'Combo chăm bé an toàn từ thiên nhiên cho cả nhà dùng hằng ngày', items: [item(BINH_SUA), item(NRC), item(XA_PHONG), item(CATALOG[4]!)] }),
  pdpCombo({ id: 'bd-c', title: 'Combo giặt sạch', pct: 15, items: [item(XA_PHONG), item(BINH_SUA), item(NRC)] }),
];

const LONG_DESCRIPTION = [
  '## Điểm nổi bật',
  'Chiết xuất bồ hòn và vỏ bưởi, dịu nhẹ với da tay, không mùi hắc. Phân huỷ sinh học, an toàn cho bể phốt và nguồn nước sinh hoạt.',
  '## Thành phần & Chứng nhận an toàn',
  'Nước, chiết xuất bồ hòn, tinh dầu vỏ bưởi, muối khoáng. Không paraben, không SLS.',
  '## Hướng dẫn sử dụng',
  'Pha 1 nắp với 5 lít nước. Dùng cho chén bát, bình sữa, rau củ quả. Rửa lại bằng nước sạch.',
  '## Bảo quản & Giao hàng',
  'Bảo quản nơi khô ráo, thoáng mát, tránh ánh nắng trực tiếp. Giao toàn quốc, đóng gói chống tràn.',
  '## Câu hỏi thường gặp',
  'Hỏi: Có dùng được cho bình sữa không?',
  'Đáp: Có, rửa lại kỹ bằng nước sạch.',
].join('\n');

test.describe('Combo, Vườn Xanh, Chi tiết sản phẩm (Mini 375px)', () => {
  test.beforeEach(({ api }) => {
    const user = tourUser('CUSTOMER');
    mockSession(api, user);
    mockTourWorld(api, user);
  });

  test('Combo tiết kiệm: thẻ cao bằng nhau, hàng giá và nút "+ Thêm" thẳng đáy, thẻ thấp hơn 230px', async ({ page, api }) => {
    api.get('/home', { ...HOME_PUBLIC, combos: COMBOS });
    await page.goto('/');
    const rail = page.getByTestId('home-combos');
    await rail.scrollIntoViewIfNeeded({ timeout: 15_000 });
    const feet = rail.getByTestId('combo-foot');
    await expect(feet).toHaveCount(3);
    const boxes = await feet.evaluateAll((els) =>
      els.map((el) => {
        const card = el.parentElement!.parentElement!.getBoundingClientRect();
        const foot = el.getBoundingClientRect();
        const priceRight = Math.max(...[...el.firstElementChild!.querySelectorAll('span')].map((s) => s.getBoundingClientRect().right));
        const button = el.querySelector('button')!.getBoundingClientRect();
        return {
          cardH: Math.round(card.height),
          gap: Math.round(card.bottom - foot.bottom),
          buttonInside: button.right <= card.right && button.left >= card.left,
          noOverlap: priceRight <= button.left,
        };
      }),
    );
    expect(new Set(boxes.map((b) => b.cardH)).size, JSON.stringify(boxes)).toBe(1);
    for (const b of boxes) {
      expect(b.gap, JSON.stringify(b)).toBeLessThanOrEqual(14);
      expect(b.buttonInside && b.noOverlap, JSON.stringify(b)).toBe(true);
    }
    expect(boxes[0]!.cardH).toBeLessThan(230);
    await expect(rail.getByRole('button', { name: /^Thêm cả combo Combo bếp xanh/ })).toHaveText('+ Thêm');
    await shot(rail, 'combo-rail');
  });

  test('Vườn Xanh: 7 chấm (2 xong, hôm nay ngày 3), quà Ngày 7, Chẩn đoán tổ ấm một lần, 5 trò chơi, lối vào chạm >= 44px', async ({ page, api }) => {
    api.get('/me/daily-check-in', {
      checkedInToday: false, streakDays: 2, currentCycleDay: 3, todayPoints: 3, day7WheelSpins: 1,
      rewards: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, points: day === 7 ? 200 : day, claimed: day < 3, isToday: day === 3 })),
    });
    await page.goto('/');
    const hub = page.getByTestId('green-play-hub');
    await hub.scrollIntoViewIfNeeded({ timeout: 20_000 });
    await expect(hub.locator('.tubu-gph-dot')).toHaveCount(7);
    await expect(hub.locator('.tubu-gph-dot[data-state="done"]')).toHaveCount(2);
    await expect(hub.locator('.tubu-gph-dot[data-state="today"]')).toHaveCount(1);
    await expect(hub.getByTestId('green-play-day7')).toContainText('Ngày 7: +200 Điểm Xanh + 1 lượt quay');
    await expect(hub.getByTestId('home-quiz-card')).toBeVisible();
    await expect(page.getByTestId('home-quiz-card')).toHaveCount(1);
    const games = hub.locator('[data-game-link]');
    await expect(games).toHaveCount(5);
    for (const h of await games.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
    expect((await hub.getByTestId('green-play-streak').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shot(hub, 'green-play-hub');
  });

  test('Chi tiết sản phẩm: thẻ bo góc 16px thẳng lề 16px, huy hiệu Sống xanh, lưới thông số 2 cột, mô tả 5 mục gập kèm Xem thêm/Thu gọn', async ({ page, api }) => {
    api.get('/products/:slug', ({ params }) => ({
      id: 'p-tour', slug: params.slug, brand: 'Tubu Tree', name: 'Nước rửa chén bồ hòn vỏ bưởi', shortDesc: 'Dịu nhẹ da tay. Phân huỷ sinh học.',
      description: LONG_DESCRIPTION, images: [], thumbnail: null, basePrice: 120_000, salePrice: null, certifications: [], ingredients: null, sold: 12,
      variations: [
        { id: 'v1', sku: 'TB-500', name: 'Chai 500ml', attributes: {}, retailPrice: 120_000, salePrice: null, stock: 40 },
        { id: 'v2', sku: 'TB-1L', name: 'Túi Refill 1L', attributes: {}, retailPrice: 190_000, salePrice: null, stock: 40 },
      ],
    }));
    await page.goto(`/product/${TOUR_PRODUCT_SLUG}`);
    const card = page.locator('[data-pdp-group="details"]');
    await card.scrollIntoViewIfNeeded({ timeout: 15_000 });
    const box = (await card.boundingBox())!;
    expect(Math.round(box.x)).toBe(16);
    expect(Math.round(375 - box.x - box.width)).toBe(16);
    expect(await card.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('16px');
    await expect(card.getByTestId('pdp-promise')).toContainText('Sống xanh');
    const specs = card.getByTestId('pdp-specs').locator('li');
    await expect(card.getByTestId('pdp-spec-pack')).toContainText('Chai 500ml · Túi Refill 1L');
    const tops = await specs.evaluateAll((els) => els.filter((e) => !e.hasAttribute('data-wide')).map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(tops.length).toBeGreaterThanOrEqual(2);
    expect(tops[0]).toBe(tops[1]);
    for (const t of ['Điểm nổi bật', 'Thành phần & Chứng nhận an toàn', 'Bảo quản & Giao hàng', 'Câu hỏi thường gặp']) {
      await expect(card.getByRole('heading', { name: t, includeHidden: true })).toBeAttached();
    }
    // Cách dùng đã đứng trọn ở đầu thẻ nên Mô tả không vẽ lại mục Hướng dẫn sử dụng.
    await expect(card.getByTestId('pdp-usage')).toHaveCount(1);
    await expect(card.getByRole('heading', { name: 'Hướng dẫn sử dụng', includeHidden: true })).toHaveCount(0);
    const toggle = card.getByTestId('pdp-description-toggle');
    await expect(toggle).toHaveText('Xem thêm');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await shot(card, 'pdp-details');
    await toggle.click();
    await expect(toggle).toHaveText('Thu gọn');
    await expect(card.getByRole('heading', { name: 'Câu hỏi thường gặp' })).toBeVisible();
    await shot(card, 'pdp-details-open');
  });

  for (const { name, fresh } of [
    { name: 'Nước Rửa Chén POWER Hương Chanh 9 Kg/can (Thùng)', fresh: false },
    { name: 'Tôm sú tươi 500g (Size 20-25c)', fresh: true },
  ]) {
    test(`Gian Chợ Deli: ${name} ${fresh ? 'có' : 'không có'} huy hiệu "Thực phẩm tươi", vẫn có khung giao`, async ({ page, api }) => {
      api.get('/products/:slug', ({ params }) => ({
        id: 'p-cdl', slug: params.slug, brand: 'Chợ Deli', name, shortDesc: null, description: null, images: [], thumbnail: null,
        basePrice: 203_000, salePrice: null, certifications: [], ingredients: null, sold: 0, fulfilment: 'MERCHANT',
        fulfiller: { kind: 'MERCHANT', name: 'Chợ Deli (TP.HCM)', shippingFee: 30_000, freeShipFrom: null },
        variations: [{ id: 'v1', sku: 'CDL-1', name, attributes: {}, retailPrice: 203_000, salePrice: null, stock: 40 }],
      }));
      await page.goto('/product/cdl-mon');
      const card = page.locator('[data-pdp-group="details"]');
      await card.scrollIntoViewIfNeeded({ timeout: 15_000 });
      await expect(card.getByTestId('pdp-spec-delivery')).toContainText('mai giao');
      if (fresh) await expect(card.getByTestId('pdp-promise')).toHaveText('Thực phẩm tươi · Nay đặt, mai giao');
      else await expect(card.getByTestId('pdp-promise')).toHaveCount(0);
      await shot(card, fresh ? 'pdp-cho-deli-mon-tuoi' : 'pdp-cho-deli-tay-rua');
    });
  }
});
