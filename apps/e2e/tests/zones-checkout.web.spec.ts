import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { reply, test, publicConfig, type MockApi } from './support/mock-api';
import { mockWorld, type CheckoutState } from './support/checkout-states';
import { CHECKOUT_ADDRESS } from './support/checkout-mocks';

/**
 * R43: màn /thanh-toan của web với giỏ trộn Gia dụng + Thực phẩm + Hoa ở 360px và 768px.
 * Kiểm: kiện nào mang lịch giao nào (badge ở đầu kiện: "Mai giao · chốt 21:00" chỉ Thực phẩm, hoả tốc chỉ Hoa), trước/sau giờ chốt 21:00 giờ Việt Nam,
 * địa chỉ ngoài TP.HCM bị chặn bằng lời rõ và một chạm đặt riêng Gia dụng, chuyển khoản bị khoá còn COD/Ví dùng được,
 * ngoài giờ hoả tốc. Mọi lời gọi API đều là mock: đây là kiểm giao diện thật trong trình duyệt, KHÔNG thay cho spec máy chủ
 * (checkout.service.spec.ts, zone-delivery-rules.spec.ts, order-reversal.service.spec.ts).
 */
const TUBU = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' };
const FOOD_SF = { kind: 'MERCHANT', storefrontId: 'sf-food', name: 'Chợ Deli' };
const FLOWER_SF = { kind: 'MERCHANT', storefrontId: 'sf-flower', name: 'La Vie Est Belle' };
const BLOCK_REASON = 'Đơn gồm hàng do nhiều nơi giao nên chỉ thanh toán được khi nhận hàng (COD) hoặc bằng Ví Tubu.';
const HCM_ONLY_MESSAGE = 'Thực phẩm Chợ Deli và Hoa tươi La Vie Est Belle chỉ giao trong TP.HCM, chưa giao tới Bình Dương, Bà Rịa - Vũng Tàu và Côn Đảo. Bạn chọn địa chỉ khác ở TP.HCM, hoặc đặt riêng hàng Gia dụng để giao toàn quốc nhé.';

const line = (id: string, over: Record<string, unknown>) => ({
  id,
  variationId: `var-${id}`,
  productName: `Món ${id}`,
  variationName: 'Loại thường',
  thumbnail: null,
  unitPrice: 100000,
  quantity: 1,
  stock: 20,
  weight: 300,
  total: 100000,
  ...over,
});
const TUBU_LINE = line('tubu', { productName: 'Nước rửa chén Tubu', slug: 'nuoc-rua-chen-tubu', unitPrice: 65000, total: 65000, fulfiller: TUBU });
const FOOD_LINE = line('food', { productName: 'Cà chua Đà Lạt', slug: 'cdl-ca-chua', unitPrice: 80000, total: 80000, foodLine: true, fulfiller: FOOD_SF });
const FLOWER_LINE = line('flower', { productName: 'Bó hồng đỏ', slug: 'lveb-bo-hong-do', unitPrice: 300000, total: 300000, flowerLine: true, fulfiller: FLOWER_SF });

const shipment = (key: string, fulfiller: object, ln: { id: string; total: number }, fee: number) => ({ key, fulfiller, itemIds: [ln.id], subtotal: ln.total, discount: 0, shippingFee: fee, total: ln.total + fee });
const THREE_SHIPMENTS = [shipment('TUBU', TUBU, TUBU_LINE, 19000), shipment('MERCHANT:sf-food', FOOD_SF, FOOD_LINE, 15000), shipment('MERCHANT:sf-flower', FLOWER_SF, FLOWER_LINE, 30000)];
const quoteOf = (shipments: ReturnType<typeof shipment>[]) => ({
  subtotal: shipments.reduce((s, x) => s + x.subtotal, 0),
  discount: 0,
  comboDiscount: 0,
  pointsUsed: 0,
  pointsDiscount: 0,
  pointsMax: 0,
  shippingFee: shipments.reduce((s, x) => s + x.shippingFee, 0),
  total: shipments.reduce((s, x) => s + x.total, 0),
  pointsEarned: 0,
  pointsBalance: 0,
  redeemablePoints: 0,
  shipments,
  blockedPaymentMethods: shipments.length > 1 ? { BANK_TRANSFER: BLOCK_REASON } : {},
});
const cartOf = (items: object[]) => {
  const subtotal = (items as { total: number }[]).reduce((s, i) => s + i.total, 0);
  return { items, couponCode: null, subtotal, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: items.length };
};

/** Mốc cố định ngày 12/12/2026 theo giờ Việt Nam: giờ chốt tính theo giờ VN, không theo múi giờ máy khách. */
const VN = (hh: string, mm = '00') => new Date(`2026-12-12T${hh}:${mm}:00+07:00`);
const state = (over: Partial<CheckoutState>): CheckoutState => ({ key: 'zones', name: 'zones', ready: () => undefined, ...over });

async function open(page: Page, api: MockApi, width: 360 | 768, opts: { now: Date; items?: object[]; shipments?: ReturnType<typeof shipment>[]; flowerOpen?: boolean; daysOff?: object; routes?: (api: MockApi) => void }): Promise<void> {
  const items = opts.items ?? [TUBU_LINE, FOOD_LINE, FLOWER_LINE];
  const shipments = opts.shipments ?? THREE_SHIPMENTS;
  await mockWorld(api, page, 'web', state({ world: (w) => { w.cart = cartOf(items) as never; w.quote = quoteOf(shipments) as never; w.walletBalance = 1_000_000; } }), Promise.resolve());
  api.get('/config/public', publicConfig({
    zoneCutoff: '21:00',
    flowerZoneEnabled: opts.flowerOpen ?? true,
    zoneCards: [{ key: 'food', slug: 'cho-deli' }],
    foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' },
    ...(opts.daysOff ? { zoneDaysOff: opts.daysOff } : {}),
  }));
  opts.routes?.(api);
  await page.clock.setFixedTime(opts.now);
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/thanh-toan');
  await expect(page.getByText(String((items[0] as { productName: string }).productName)).locator('visible=true').first()).toBeVisible();
}

const vis = (page: Page, id: string) => page.getByTestId(id).locator('visible=true');
// Đầu kiện: tên nơi giao + tối đa hai badge; innerText ngăn tên và từng badge bằng xuống dòng.
const heads = (page: Page) => vis(page, 'parcel-head').allInnerTexts();
const noHScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

for (const width of [360, 768] as const) {
  test.describe(`khu Thực phẩm + Hoa ở /thanh-toan ${width}px`, () => {
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Một project đủ: khổ do spec tự đặt');
    });

    test('giỏ trộn: ba kiện, đầu kiện ghi tên nơi giao, "Mai giao" chỉ gắn Thực phẩm, hoả tốc chỉ gắn Hoa, Gia dụng giao toàn quốc', async ({ page, api }) => {
      await open(page, api, width, { now: VN('10') });
      const all = await heads(page);
      expect(all).toHaveLength(3);
      const tubu = all.find((t) => t.startsWith('Tubu Tree'))!;
      const food = all.find((t) => t.startsWith('Chợ Deli'))!;
      const flower = all.find((t) => t.startsWith('La Vie Est Belle'))!;
      expect(tubu).toContain('Giao toàn quốc');
      expect(tubu).not.toContain('Chỉ TP.HCM');
      expect(all.filter((t) => /Giao toàn quốc/.test(t))).toHaveLength(1);
      expect(food).toContain('Mai giao · chốt 21:00');
      expect(food).toContain('Chỉ TP.HCM');
      expect(food).not.toMatch(/Hoả tốc/);
      expect(flower).toMatch(/Hoả tốc từ 2 giờ|Chọn giờ giao/);
      expect(flower).not.toMatch(/2[–-]4/);
      expect(flower).toContain('Chỉ TP.HCM');
      expect(flower).not.toMatch(/Mai giao|Giao ngày/);
      await expect(page.getByText('3 kiện giao riêng').locator('visible=true')).toBeVisible();
      await expect(page.getByText('sẽ thành 3 đơn riêng')).toHaveCount(0);
      await expect(page.getByTestId('zone-delivery-notes')).toHaveCount(0);
      await noHScroll(page);
    });

    test('trước giờ chốt 21:00 (20:59 giờ VN) ghi "Mai giao · chốt 21:00"; từ 21:00 ghi "Giao ngày 14/12"', async ({ page, api }) => {
      await open(page, api, width, { now: VN('20', '59') });
      expect((await heads(page)).some((t) => /Mai giao · chốt 21:00/.test(t))).toBe(true);
      await page.clock.setFixedTime(VN('21', '00'));
      await page.reload();
      await expect(vis(page, 'parcel-head').first()).toBeVisible();
      await expect.poll(async () => (await heads(page)).some((t) => /Giao ngày 14\/12/.test(t))).toBe(true);
      expect((await heads(page)).some((t) => /Mai giao/.test(t))).toBe(false);
    });

    test('hai khu nghỉ ngày 13/12: Thực phẩm đặt trước giờ chốt ghi "Giao ngày 14/12"; hoa chọn 13/12 thì khoá khung giờ và không đặt được', async ({ page, api }) => {
      let placed = 0;
      const off = { dates: ['2026-12-13'], weekdays: [] };
      await open(page, api, width, {
        now: VN('10'),
        daysOff: { food: off, flower: off },
        routes: (a) => {
          a.post('/checkout/place-order', () => {
            placed += 1;
            return reply(200, {});
          });
        },
      });
      await expect.poll(async () => (await heads(page)).some((t) => /Giao ngày 14\/12/.test(t))).toBe(true);
      expect((await heads(page)).some((t) => /Mai giao/.test(t))).toBe(false);
      await page.getByLabel(/^Ví Tubu/).check();
      await page.getByLabel('Tên người nhận hoa').fill('Lan');
      await page.getByLabel('Số điện thoại người nhận').fill('0912345678');
      await page.getByLabel('Ngày giao').fill('2026-12-13');
      for (const s of ['08:00 – 10:00', '18:00 – 20:00']) await expect(page.getByLabel(s)).toBeDisabled();
      await expect(page.getByText('Ngày 13/12 nghỉ giao hoa. Bạn chọn ngày khác nhé.')).toHaveCount(1);
      await page.getByRole('button', { name: /^Đặt hàng/ }).click();
      await expect(page.getByText('Ngày 13/12 nghỉ giao hoa. Bạn chọn ngày khác nhé.')).toHaveCount(1);
      expect(placed).toBe(0);
      await page.getByLabel('Ngày giao').fill('2026-12-14');
      await expect(page.getByLabel('10:00 – 12:00')).toBeEnabled();
      await noHScroll(page);
    });

    test('múi giờ máy khách không đổi ngày giao: 21:30 giờ VN (14:30Z) vẫn là sau giờ chốt', async ({ page, api }) => {
      await open(page, api, width, { now: new Date('2026-12-12T14:30:00Z') });
      await expect.poll(async () => (await heads(page)).some((t) => /Giao ngày 14\/12/.test(t))).toBe(true);
    });

    test('chuyển khoản bị khoá kèm lý do; COD và Ví dùng được; đặt bằng Ví gửi đủ ô hoa', async ({ page, api }) => {
      let placed: Record<string, unknown> | null = null;
      await open(page, api, width, {
        now: VN('10'),
        routes: (a) => {
          a.post('/checkout/place-order', ({ call }) => {
            placed = (call.body ?? {}) as Record<string, unknown>;
            return reply(200, { code: 'TB-ZONE-1', status: 'CONFIRMED', subtotal: 445000, discount: 0, shippingFee: 64000, total: 509000, paymentMethod: 'WALLET', createdAt: '2026-12-12T03:00:00Z', items: [], splitOrders: [] });
          });
        },
      });
      await expect(page.getByLabel('Chuyển khoản ngân hàng')).toBeDisabled();
      await expect(page.getByText(BLOCK_REASON).locator('visible=true')).toBeVisible();
      await expect(page.getByLabel('Thanh toán khi nhận hàng (COD)')).toBeEnabled();
      await expect(page.getByLabel(/^Ví Tubu/)).toBeEnabled();
      await page.getByLabel(/^Ví Tubu/).check();
      // Đơn có hoa: thiếu người nhận thì chưa đặt được, không gọi máy chủ.
      await page.getByRole('button', { name: /^Đặt hàng/ }).click();
      expect(placed).toBeNull();
      await page.getByLabel('Tên người nhận hoa').fill('Lan');
      await page.getByLabel('Số điện thoại người nhận').fill('0912345678');
      const tomorrow = '2026-12-13';
      await page.getByLabel('Ngày giao').fill(tomorrow);
      await page.getByLabel('10:00 – 12:00').check();
      await page.getByRole('button', { name: /^Đặt hàng/ }).click();
      await expect.poll(() => placed).not.toBeNull();
      expect(placed).toMatchObject({ paymentMethod: 'WALLET', flower: { recipientName: 'Lan', recipientPhone: '0912345678', deliveryDate: tomorrow, deliverySlot: '10:00-12:00' } });
    });

    test('ngoài giờ hoả tốc (20:30 giờ VN): hôm nay hết khung, hiện câu mời chọn ngày mai', async ({ page, api }) => {
      await open(page, api, width, { now: VN('20', '30') });
      await page.getByLabel('Ngày giao').fill('2026-12-12');
      await expect(page.getByTestId('flower-express-hint')).toHaveText('Hôm nay đã hết khung hoả tốc. Bạn chọn ngày mai nhé.');
      for (const s of ['08:00 – 10:00', '10:00 – 12:00', '12:00 – 14:00', '14:00 – 16:00', '16:00 – 18:00', '18:00 – 20:00']) await expect(page.getByLabel(s)).toBeDisabled();
      await page.getByLabel('Ngày giao').fill('2026-12-13');
      await expect(page.getByTestId('flower-express-hint')).toHaveCount(0);
      await expect(page.getByLabel('08:00 – 10:00')).toBeEnabled();
    });

    test('sớm hơn 08:00 (07:30 giờ VN): đếm ngược tới khung hoả tốc 10:00, chọn hôm nay thì tự chọn khung đó, khung 08:00 đóng', async ({ page, api }) => {
      await open(page, api, width, { now: VN('07', '30') });
      await page.getByLabel('Ngày giao').fill('2026-12-12');
      await expect(page.getByTestId('flower-express-hint')).toHaveText(/^Đặt trong \d+ phút nữa để giao hoả tốc khung 10:00 hôm nay$/);
      await expect(page.getByLabel('08:00 – 10:00')).toBeDisabled();
      await expect(page.getByLabel('10:00 – 12:00')).toBeEnabled();
      await expect(page.getByLabel('10:00 – 12:00')).toBeChecked();
    });

    test('địa chỉ ngoài TP.HCM: hiện nguyên lời máy chủ, một chạm đặt riêng hàng Gia dụng, hàng khu vẫn nằm trong giỏ', async ({ page, api }) => {
      const quoteBodies: { itemIds?: string[] }[] = [];
      await open(page, api, width, {
        now: VN('10'),
        routes: (a) => {
          a.post('/checkout/quote', ({ call }) => {
            const body = (call.body ?? {}) as { itemIds?: string[] };
            quoteBodies.push(body);
            const ids = body.itemIds;
            if (!ids || ids.some((id) => id !== 'tubu')) return reply(400, { statusCode: 400, error: 'Bad Request', code: 'ZONE_HCM_ONLY', zones: ['food', 'flower'], message: HCM_ONLY_MESSAGE });
            return quoteOf([THREE_SHIPMENTS[0]!]);
          });
          a.get('/me/addresses', [{ ...CHECKOUT_ADDRESS, province: 'Bình Dương', provinceCode: '84_VN74', wardCode: '84_VN74_00001', ward: 'Phường Thủ Dầu Một' }]);
        },
      });
      const hint = page.getByTestId('zone-address-hint');
      await expect(hint).toBeVisible();
      await expect(hint).toContainText('chưa giao tới Bình Dương, Bà Rịa - Vũng Tàu và Côn Đảo');
      await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
      const keep = page.getByTestId('zone-keep-general');
      await expect(keep).toContainText('1 món');
      await noHScroll(page);
      await keep.click();
      await expect(hint).toHaveCount(0);
      await expect.poll(() => quoteBodies.at(-1)?.itemIds).toEqual(['tubu']);
      const stored = await page.evaluate(() => sessionStorage.getItem('tubu_checkout_selection'));
      expect(JSON.parse(stored!)).toEqual({ itemIds: ['tubu'] });
    });

    test('giỏ chỉ Gia dụng: không vẽ nhãn khu, không ô thiệp hoa, chuyển khoản dùng được', async ({ page, api }) => {
      await open(page, api, width, { now: VN('10'), items: [TUBU_LINE], shipments: [THREE_SHIPMENTS[0]!] });
      await expect(page.getByTestId('parcel-head')).toHaveCount(0);
      await expect(page.getByTestId('parcel-summary')).toHaveCount(0);
      await expect(page.getByTestId('zone-delivery-notes')).toHaveCount(0);
      await expect(page.locator('[data-flower-fields]')).toHaveCount(0);
      await expect(page.getByLabel('Chuyển khoản ngân hàng')).toBeEnabled();
    });

    test('cờ Hoa tắt (flowerZoneEnabled=false): không hiện ô thiệp và giờ giao hoa', async ({ page, api }) => {
      await open(page, api, width, { now: VN('10'), flowerOpen: false });
      await expect(page.locator('[data-flower-fields]')).toHaveCount(0);
    });
  });
}
