import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, makeUser, mockSession, test, type MockApi } from './support/mock-api';
import { CHECKOUT_LOYALTY, CHECKOUT_QUOTE, CHECKOUT_WALLET, mockCheckout, mockWebCheckoutExtras } from './support/checkout-mocks';
import { CATALOG } from './support/discovery-mocks';
import { diffMeasure, expectedFor, measure, probesFor, type Measure, type Side } from './support/ds-parity';
import { mockFlashSlots, mockNoSession } from './support/flash-slot-mocks';
import { mockPilotProduct } from './support/pilot-mocks';
import { mockCollectable } from './support/voucher-mocks';
import { setBuilderSession } from './support/builder-web-mocks';
import { CTV_DASHBOARD, CTV_MILESTONES, mockAffiliateDashboard } from './support/affiliate-mocks';

/**
 * So số đo 375px của thẻ sản phẩm, tiêu đề khối và giá giữa Mini App (project "Zalo Mini App") và web ("Web Customer Mobile") trên cùng dữ liệu mock.
 * Spec chạy ở cả hai project (playwright.config.ts thêm đúng một chỗ testMatch cho mỗi project); mỗi project đo trang của mình và so với bảng chuẩn
 * chung trong support/ds-parity.ts (lý do không so trực tiếp hai project ở đầu file đó). Chỉ dùng trang chạy hoàn toàn bằng mock phía trình duyệt ở cả
 * hai app, nên không dính dữ liệu máy chủ web: Ưu đãi (thẻ flash + tiêu đề khối), Giờ vàng (thẻ line), Yêu thích (thẻ grid).
 * Số đo mỗi lần chạy ghi vào test-results (đính kèm báo cáo) để người xem đối chiếu tay Mini ↔ web.
 */
test.use({ viewport: { width: 375, height: 812 } });

const HOUR = 3_600_000;

function mockOffersFlash(api: MockApi): void {
  api.get('/flash-sales/active', () => {
    const now = Date.now();
    return CATALOG.slice(4, 7).map((p, i) => ({
      itemId: `fi-${p.id}`, variationId: `v-${p.id}`, productSlug: p.slug, productName: p.name, variationName: null, thumbnail: p.thumbnail,
      flashPrice: 59_000 + i * 1_000, retailPrice: p.basePrice, salePrice: p.salePrice, soldCount: 10 + i, quota: 50,
      endAt: new Date(now + 3 * HOUR).toISOString(), serverNow: new Date(now).toISOString(),
    }));
  });
}

const wish = (n: number, over: Record<string, unknown> = {}) => ({
  id: `p${n}`, slug: `sp-${n}`, brand: 'Tubu', name: `Nước rửa chén sinh học hương chanh sả ${n}`, thumbnail: null, basePrice: 65_000 + n,
  salePrice: 52_000 + n, isFeatured: false, inStock: true, ratingAvg: 4.8, reviewCount: 32, sold: 1234, ...over,
});

interface Scenario {
  name: string;
  route: Record<Side, string>;
  ready: string;
  probeIds: readonly string[];
  setup(api: MockApi, side: Side, page: Page): Promise<void> | void;
}

const SCENARIOS: Scenario[] = [
  {
    name: 'Ưu đãi: tiêu đề khối Giờ vàng + thẻ flash',
    route: { miniapp: '/offers', web: '/uu-dai' },
    ready: '[data-ds="product-tile"][data-ds-variant="flash"]',
    probeIds: ['section-title', 'section-header', 'tile-flash', 'tile-flash-body', 'tile-flash-name', 'tile-flash-price', 'tile-flash-compare'],
    setup(api, side) {
      if (side === 'miniapp') mockNoSession(api);
      mockOffersFlash(api);
      mockCollectable(api);
    },
  },
  {
    name: 'Giờ vàng: thẻ line',
    route: { miniapp: '/flash-sale', web: '/gio-vang' },
    ready: '[data-ds="product-tile"][data-ds-variant="line"]',
    probeIds: ['tile-line', 'tile-line-media', 'tile-line-name', 'tile-line-price', 'tile-line-compare'],
    setup(api, side) {
      if (side === 'miniapp') mockNoSession(api);
      mockFlashSlots(api);
    },
  },
  {
    name: 'Yêu thích: thẻ grid',
    route: { miniapp: '/wishlist', web: '/tai-khoan/yeu-thich' },
    ready: '[data-ds="product-tile"][data-ds-variant="grid"]',
    probeIds: ['tile-grid', 'tile-grid-body', 'tile-grid-brand', 'tile-grid-name', 'tile-grid-price', 'tile-grid-compare', 'tile-grid-meta'],
    async setup(api, side, page) {
      if (side === 'miniapp') {
        mockPilotProduct(api);
      } else {
        mockSession(api, makeUser({ id: 'u-parity', fullName: 'Nguyễn Văn An' }));
        await page.addInitScript(() => {
          try {
            localStorage.setItem('tubu_web_session', '1');
          } catch {
            // không có localStorage: trang vẫn mở, chỉ không khôi phục phiên
          }
        });
        api.get('/flash-sales/active', []);
      }
      api.get('/me/wishlist', [wish(1), wish(2, { salePrice: null })]);
      api.get('/me/wishlist/ids', ['p1', 'p2']);
    },
  },
  {
    name: 'Trang CTV: thưởng mốc doanh số tháng',
    route: { miniapp: '/affiliate', web: '/ctv' },
    ready: '[data-testid="milestone-rewards"]',
    probeIds: ['tier-toggle', 'tier-toggle-label', 'tier-toggle-icon', 'milestone-card', 'milestone-title', 'milestone-meta', 'milestone-note', 'milestone-row', 'milestone-row-title', 'milestone-row-meta', 'milestone-claim'],
    async setup(api, side, page) {
      if (side === 'miniapp') {
        mockSession(api, makeUser({ id: 'aff-1', role: 'AFFILIATE', fullName: 'Affiliate 1', referralCode: 'AFF1' }));
      } else {
        mockSession(api, makeUser({ id: 'u-parity', fullName: 'Nguyễn Văn An' }));
        await setBuilderSession(page);
      }
      mockAffiliateDashboard(api, { milestones: CTV_MILESTONES });
      api.get('/affiliate/dashboard', CTV_DASHBOARD);
    },
  },
];

/** Web đọc ví từ /me và điểm từ báo giá, Mini đọc /me/wallet và /me/loyalty: đặt cùng số (ví 350.000đ, 50 điểm + 50 điểm quy đổi) để hai nền so được từng chữ. */
async function mockWebCheckoutData(api: MockApi): Promise<void> {
  await mockWebCheckoutExtras(api);
  api.get('/me', { id: 'user-checkout', fullName: 'Nguyễn Văn A', email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], walletBalance: CHECKOUT_WALLET.walletBalance });
  api.post('/checkout/quote', { ...CHECKOUT_QUOTE, pointsBalance: 50, pointsConvertedBalance: 50 });
}

/** Dòng tổng mang số của báo giá. Trước đó Mini vẽ một dòng tổng tạm rồi thay cả khối bằng khung chờ, nên chỉ chờ dòng tổng hiện là có lúc đo trúng khung chờ. */
const CHECKOUT_TOTAL_READY = `[data-ds="checkout-summary-total"]:has-text("${CHECKOUT_QUOTE.total.toLocaleString('vi-VN')}")`;

SCENARIOS.push({
  name: 'Thanh toán: thẻ địa chỉ, dòng tóm tắt, ghi chú',
  route: { miniapp: '/checkout', web: '/thanh-toan' },
  ready: CHECKOUT_TOTAL_READY,
  probeIds: [
    'checkout-block-title', 'checkout-address-card', 'checkout-summary-row', 'checkout-summary-label', 'checkout-summary-value',
    'checkout-summary-total-label', 'checkout-summary-total-value', 'checkout-note',
  ],
  async setup(api, side, page) {
    mockCheckout(api);
    if (side === 'web') {
      await mockWebCheckoutData(api);
      await page.addInitScript(() => {
        try {
          localStorage.setItem('tubu_web_session', '1');
        } catch {
          // không có localStorage: trang vẫn mở, chỉ không khôi phục phiên
        }
      });
    }
  },
});

const sideOf = (projectName: string): Side => (projectName === 'Zalo Mini App' ? 'miniapp' : 'web');

test.describe('ds-parity: số đo thuần (không cần trình duyệt)', () => {
  test('diffMeasure: bằng nhau thì rỗng, dung sai 0,5px, lệch thì nêu phần tử + thuộc tính + hai giá trị', () => {
    const want: Measure = { a: { fontSize: '16px', color: 'rgb(0, 0, 0)' } };
    expect(diffMeasure(want, { a: { fontSize: '16px', color: 'rgb(0, 0, 0)' } })).toEqual([]);
    expect(diffMeasure(want, { a: { fontSize: '16.4px', color: 'rgb(0, 0, 0)' } })).toEqual([]);
    expect(diffMeasure(want, { a: { fontSize: '17px', color: 'rgb(0, 0, 0)' } })).toEqual(['a.fontSize: chuẩn "16px", đo "17px"']);
    expect(diffMeasure(want, { a: { fontSize: '16px', color: 'rgb(1, 0, 0)' } })).toEqual(['a.color: chuẩn "rgb(0, 0, 0)", đo "rgb(1, 0, 0)"']);
    expect(diffMeasure(want, { a: null })).toEqual(['a: không thấy phần tử']);
    expect(diffMeasure(want, {})).toEqual(['a: không thấy phần tử']);
  });

  test('mọi phần tử đo đều có số đo chuẩn (bảng chuẩn không để trống)', () => {
    const missing = SCENARIOS.flatMap((s) => s.probeIds).filter((id) => !expectedFor([id])[id]);
    expect(missing).toEqual([]);
  });
});

test.describe('ds-parity: Mini ↔ web ở 375px', () => {
  for (const scenario of SCENARIOS) {
    test(scenario.name, async ({ page, api }, testInfo) => {
      const side = sideOf(testInfo.project.name);
      await scenario.setup(api, side, page);
      await page.goto(scenario.route[side]);
      await expect(page.locator(scenario.ready).first()).toBeVisible({ timeout: 20_000 });
      await page.evaluate(() => document.fonts.ready);
      const got = await measure(page, probesFor(scenario.probeIds));
      const file = testInfo.outputPath(`ds-parity-${side}.json`);
      writeFileSync(file, `${JSON.stringify(got, null, 2)}\n`);
      await testInfo.attach(`ds-parity-${side}`, { path: file, contentType: 'application/json' });
      expect(diffMeasure(expectedFor(scenario.probeIds), got)).toEqual([]);
    });
  }

  test('bắt được lệch: ép tiêu đề khối 17px thì diffMeasure đỏ và gọi đúng tên thuộc tính', async ({ page, api }, testInfo) => {
    const side = sideOf(testInfo.project.name);
    const scenario = SCENARIOS[0]!;
    await scenario.setup(api, side, page);
    await page.goto(scenario.route[side]);
    await expect(page.locator(scenario.ready).first()).toBeVisible({ timeout: 20_000 });
    await page.addStyleTag({ content: '[data-testid="section-header"] h2 { font-size: 17px !important; }' });
    const got = await measure(page, probesFor(scenario.probeIds));
    const diff = diffMeasure(expectedFor(scenario.probeIds), got);
    expect(diff[0]).toContain('section-title.fontSize');
    expect(diff[0]).toContain('"17px"');
  });
});

test.describe('ds-parity: thanh toán 375px, ghi chú, VAT, câu đồng ý, Điểm Xanh (R-23)', () => {
  const CHECKOUT_FORM_EXPECTED = {
    notePlaceholder: 'Ví dụ: giao giờ hành chính…',
    noteCounterVisible: false,
    vatLabel: 'Yêu cầu xuất hoá đơn VAT',
    vatCheckboxOnRight: true,
    // Một dòng có công tắc (w47-01); ghi chú điểm (phần không hết hạn, trần) nằm trong tấm ⓘ, không còn dòng phụ.
    pointsText: 'Dùng 100 Điểm Xanh (-100đ)',
    pointsInfoButton: true,
    consentText: 'Đặt đơn nghĩa là bạn đồng ý Điều khoản & Chính sách',
    consentAboveButton: true,
    consentGapToButton: 'gần',
    walletLabel: 'Ví Tubu (350.000đ)',
  };
  // Vị trí ngang (px CSS ở 375) của Mini làm chuẩn; web phải khớp ±2px.
  const POS_TOLERANCE = 2;
  const MINI_POS = { vatCheckboxRight: 339, pointsSwitchRight: 355, payTextLeft: 70 };

  test('ghi chú một dòng không hiện bộ đếm, ô VAT bên phải, Điểm Xanh một dòng có công tắc, câu đồng ý một dòng sát nút Đặt hàng', async ({ page, api }, testInfo) => {
    const side = sideOf(testInfo.project.name);
    mockCheckout(api);
    api.allowUnmocked('POST /events');
    if (side === 'web') {
      await mockWebCheckoutData(api);
      await page.addInitScript(() => {
        try {
          localStorage.setItem('tubu_web_session', '1');
        } catch {
          // không có localStorage: trang vẫn mở, chỉ không khôi phục phiên
        }
      });
    }
    await page.goto(side === 'web' ? '/thanh-toan' : '/checkout');
    await expect(page.locator(CHECKOUT_TOTAL_READY).first()).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);

    const note = page.getByPlaceholder(/Ví dụ: giao giờ hành chính/);
    await note.scrollIntoViewIfNeeded();
    const counter = page.getByText(/^\d+\/500 ký tự$/);
    const noteCounterVisible = (await counter.count()) > 0 && (await counter.first().isVisible()) && ((await counter.first().boundingBox())?.width ?? 0) > 1;

    const vat = page.getByText('Yêu cầu xuất hoá đơn VAT', { exact: true });
    await vat.scrollIntoViewIfNeeded();
    // Chữ nằm sát lề trái (16px đệm) thì ô tick ở bên phải; ô tick bên trái đẩy chữ ra sau ~52px.
    const vatTextLeft = await vat.evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect().left;
    });
    const vatCheckboxOnRight = vatTextLeft < 40;

    const rightOfCheckbox = (label: typeof vat) =>
      label.evaluate((el) => {
        let row: Element | null = el;
        while (row && !row.querySelector('input[type=checkbox]')) row = row.parentElement;
        const box = row?.querySelector('input[type=checkbox]')?.getBoundingClientRect();
        return box ? Math.round(box.right) : -1;
      });
    const vatCheckboxRight = await rightOfCheckbox(vat);

    const pointsRow = page.locator('[data-testid="checkout-points"]:visible').first();
    await pointsRow.scrollIntoViewIfNeeded();
    const pointsText = (await pointsRow.locator('.tubu-points-row-text').innerText()).replace(/\s+/g, ' ').trim();
    const pointsInfoButton = (await pointsRow.getByRole('button', { name: 'Cách dùng Điểm Xanh' }).count()) === 1;
    // Mép phải của chính công tắc (input `role="switch"`), so vị trí Mini.
    const pointsSwitchRight = await pointsRow.evaluate((el) => {
      const sw = el.querySelector('[role="switch"]');
      return sw ? Math.round(sw.getBoundingClientRect().right) : -1;
    });

    // Cột chữ của các cách trả đo ở dòng COD (nền nào cũng có). Ví Tubu chỉ web còn bày.
    const codText = page.getByText(/^Thanh toán khi nhận hàng/).first();
    await codText.scrollIntoViewIfNeeded();
    const walletText = page.getByText(/^Ví Tubu \(/).first();
    const payTextLeft = Math.round(
      await codText.evaluate((el) => {
        const r = document.createRange();
        const text = Array.from(el.childNodes).reverse().find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
        r.selectNodeContents(text ?? el);
        return r.getBoundingClientRect().left;
      }),
    );

    const consent = page.locator('[data-testid="order-consent"]:visible').first();
    await consent.scrollIntoViewIfNeeded();
    await consent.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const consentText = (await consent.innerText()).replace(/\s+/g, ' ').trim();
    const consentBox = (await consent.boundingBox())!;
    const button = page.getByRole('button', { name: /^Đặt hàng/ }).last();
    const buttonBox = (await button.boundingBox())!;
    const gap = buttonBox.y - (consentBox.y + consentBox.height);
    if (process.env.PARITY_SHOT_DIR) await page.screenshot({ path: `${process.env.PARITY_SHOT_DIR}/checkout-form-${side}375.png` });

    const got = {
      notePlaceholder: await note.getAttribute('placeholder'),
      noteCounterVisible,
      vatLabel: (await vat.innerText()).trim(),
      vatCheckboxOnRight,
      pointsText,
      pointsInfoButton,
      consentText,
      consentAboveButton: gap >= 0,
      consentGapToButton: gap <= 120 ? 'gần' : `xa ${Math.round(gap)}px`,
      walletLabel: (await walletText.count()) > 0 ? (await walletText.innerText()).trim() : '',
    };
    const positions = { vatCheckboxRight, pointsSwitchRight, payTextLeft };
    const file = testInfo.outputPath(`checkout-form-${side}.json`);
    writeFileSync(file, `${JSON.stringify(got, null, 2)}\n`);
    writeFileSync(testInfo.outputPath(`checkout-pos-${side}.json`), `${JSON.stringify(positions)}\n`);
    await testInfo.attach(`checkout-form-${side}`, { path: file, contentType: 'application/json' });
    expect(got).toEqual(side === 'web' ? CHECKOUT_FORM_EXPECTED : { ...CHECKOUT_FORM_EXPECTED, walletLabel: '' });
    for (const k of Object.keys(MINI_POS) as (keyof typeof MINI_POS)[]) {
      expect(Math.abs(positions[k] - MINI_POS[k]), `${k}: ${positions[k]} so với Mini ${MINI_POS[k]}`).toBeLessThanOrEqual(POS_TOLERANCE);
    }
  });
});

test.describe('ds-parity: thanh toán 375px, dòng điểm từ đơn sàn (W43)', () => {
  // 6 chữ số là số dài nhất câu chữ được tính cho (budget checkout.pointsOrderOnly): vẫn phải vừa một dòng ở 375.
  const MARKET = 999_999;
  const LINE = 'Gồm 999.999 điểm từ đơn mua trên sàn, giảm ngay';

  test('có điểm từ đơn sàn: một dòng trong tấm ⓘ "Cách dùng Điểm Xanh" (w47-01: ghi chú điểm rời hàng Điểm Xanh vào tấm)', async ({ page, api }, testInfo) => {
    const side = sideOf(testInfo.project.name);
    mockCheckout(api);
    api.allowUnmocked('POST /events');
    if (side === 'web') {
      await mockWebCheckoutData(api);
      await page.addInitScript(() => {
        try {
          localStorage.setItem('tubu_web_session', '1');
        } catch {
          // không có localStorage: trang vẫn mở, chỉ không khôi phục phiên
        }
      });
    }
    api.get('/me/loyalty', { ...CHECKOUT_LOYALTY, pointsMarketplaceBalance: MARKET });
    api.post('/checkout/quote', {
      ...CHECKOUT_QUOTE, pointsBalance: 50, pointsConvertedBalance: 50, pointsMax: 1_000_000,
      pointsMarketplaceBalance: MARKET, redeemableMarketplacePoints: MARKET, pointsMaxMarketplace: MARKET,
    });
    await page.goto(side === 'web' ? '/thanh-toan' : '/checkout');
    await expect(page.locator(CHECKOUT_TOTAL_READY).first()).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);

    const row = page.locator('[data-testid="checkout-points"]:visible').first();
    await row.scrollIntoViewIfNeeded();
    await row.getByRole('button', { name: 'Cách dùng Điểm Xanh' }).click();
    const note = page.locator('[data-points-note="marketplace"]:visible');
    await expect(note).toHaveCount(1);
    const got = await note.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
      const box = el.getBoundingClientRect();
      return { text: (el as HTMLElement).innerText.trim(), lines, insideViewport: box.left >= 0 && box.right <= window.innerWidth };
    });
    if (process.env.PARITY_SHOT_DIR) await page.screenshot({ path: `${process.env.PARITY_SHOT_DIR}/checkout-points-marketplace-${side}375.png` });
    await testInfo.attach(`points-marketplace-${side}`, { body: JSON.stringify(got), contentType: 'application/json' });
    expect(got).toEqual({ text: LINE, lines: 1, insideViewport: true });
  });
});

// Đo trên Mini: đường chân chữ nhãn → đỉnh câu lý do (px).
const MINI_WALLET_GAP_Y = 2;

test.describe('ds-parity: thanh toán 375px, câu lý do ví không đủ tiền thẳng cột chữ nhãn (R-23)', () => {
  test('ví 50.000đ, đơn 149.000đ: câu lý do bắt đầu cùng x với chữ "Ví Tubu" và cùng x Mini (±2px)', async ({ page, api }, testInfo) => {
    const side = sideOf(testInfo.project.name);
    mockCheckout(api);
    if (side === 'web') {
      await mockWebCheckoutData(api);
      await page.addInitScript(() => {
        try {
          localStorage.setItem('tubu_web_session', '1');
        } catch {
          // không có localStorage: trang vẫn mở, chỉ không khôi phục phiên
        }
      });
      api.get('/me', { id: 'user-checkout', fullName: 'Nguyễn Văn A', email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], walletBalance: 50000 });
    }
    api.get('/me/wallet', { ...CHECKOUT_WALLET, walletBalance: 50000 });
    await page.goto(side === 'web' ? '/thanh-toan' : '/checkout');
    await expect(page.locator(CHECKOUT_TOTAL_READY).first()).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);

    const walletText = page.getByText(/^Ví Tubu \(/).first();
    // Mini App chỉ có COD: không có dòng ví để so, chỉ web còn câu lý do.
    if (side === 'miniapp') {
      await expect(page.getByRole('radio', { name: 'Thanh toán khi nhận hàng' })).toBeVisible();
      await expect(walletText).toHaveCount(0);
      return;
    }
    await walletText.scrollIntoViewIfNeeded();
    const hint =page.locator(side === 'web' ? '#pay-blocked-WALLET' : '#pay-hint-WALLET');
    await expect(hint).toBeVisible();
    const textLeft = (el: Element) => {
      const r = document.createRange();
      const text = Array.from(el.childNodes).reverse().find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
      r.selectNodeContents(text ?? el);
      return Math.round(r.getBoundingClientRect().left);
    };
    const labelLeft = await walletText.evaluate(textLeft);
    const hintLeft = await hint.evaluate(textLeft);
    if (process.env.PARITY_SHOT_DIR) await page.screenshot({ path: `${process.env.PARITY_SHOT_DIR}/checkout-wallet-blocked-${side}375.png` });
    expect(Math.abs(hintLeft - labelLeft), `câu lý do ${hintLeft} so với nhãn ${labelLeft}`).toBeLessThanOrEqual(2);
    expect(Math.abs(hintLeft - 70), `câu lý do ${hintLeft} so với Mini 70`).toBeLessThanOrEqual(2);
    const textRect = (el: Element, pick: 'first' | 'last') => {
      const nodes = Array.from(el.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
      const r = document.createRange();
      r.selectNodeContents(pick === 'first' ? nodes[0] ?? el : nodes[nodes.length - 1] ?? el);
      const b = r.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom };
    };
    const labelBox = await walletText.evaluate(textRect, 'first' as const);
    const hintBox = await hint.evaluate(textRect, 'first' as const);
    const gapY = Math.round(hintBox.top - labelBox.bottom);
    await testInfo.attach(`wallet-gap-${side}`, { body: String(gapY), contentType: 'text/plain' });
    expect(Math.abs(gapY - MINI_WALLET_GAP_Y), `khoảng dọc nhãn → câu lý do ${gapY} so với Mini ${MINI_WALLET_GAP_Y}`).toBeLessThanOrEqual(2);
  });
});
