import type { Page } from '@playwright/test';
import { test, expect, makeUser, mockSession, publicConfig, type MockApi } from './support/mock-api';
import { mockFooterCart } from './support/cart-footer-mocks';
import { CHECKOUT_ADDRESS } from './support/checkout-mocks';
import { miniPath } from './support/pre-submit';

/**
 * Sổ địa chỉ và giỏ có hàng của Mini App ở 360px và 768px (bản build www): không tràn ngang, mọi nút chạm đạt 44px (nút vuông 36px của bộ đếm
 * có vùng chạm 44x44 nhờ `::after` của `.tubu-hit-44-square`), dòng phạm vi giao chỉ hiện khi khu bật công khai và chỉ nói TP.HCM cũ gồm TP. Thủ Đức.
 */
const LONG = 'Nguyễn Thị Phương Thảo Nguyên Ngọc Bảo Trân Đặc Biệt Dài';
const ADDRESSES = [
  { ...CHECKOUT_ADDRESS, id: 'a1', recipient: LONG, phone: '0901234567', street: '123/45/6 Đường Nguyễn Thị Minh Khai Kéo Dài, Khu phố 7, Hẻm 12', isDefault: true },
  { ...CHECKOUT_ADDRESS, id: 'a2', recipient: 'Trần B', phone: '0912345678', isDefault: false },
];
const SCOPE = 'Thực phẩm Chợ Deli chỉ giao TP.HCM (địa giới cũ, gồm TP. Thủ Đức).';
const VIEWPORTS = [
  { width: 360, height: 740 },
  { width: 768, height: 1024 },
] as const;

interface Hit {
  label: string;
  h: number;
  effective: number;
}

async function undersizedControls(page: Page): Promise<Hit[]> {
  return page.evaluate(() => {
    const out: { label: string; h: number; effective: number }[] = [];
    const nodes = document.querySelectorAll<HTMLElement>('button, a[href], [role="button"], [role="radio"], [role="checkbox"], input:not([type="hidden"]), select, textarea');
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      // Nút nhìn nhỏ có vùng chạm giãn bằng ::after (tubu-hit-44, tubu-hit-44-square) hoặc nằm trong khung chạm bao ngoài (`*-hit-area`, ô chọn 24px):
      // đo chiều cao thật của vùng đó, không tin tên lớp.
      const reach = (node: Element): number => {
        const after = getComputedStyle(node, '::after');
        const afterH = after.content !== 'none' && after.position === 'absolute' ? parseFloat(after.height) || 0 : 0;
        return Math.max(node.getBoundingClientRect().height, afterH);
      };
      const frame = el.closest('[data-testid$="hit-area"]');
      const effective = Math.max(reach(el), frame ? reach(frame) : 0);
      if (effective < 43.5) out.push({ label: ((el.getAttribute('aria-label') ?? el.textContent ?? '').trim() || el.outerHTML).slice(0, 160), h: Math.round(r.height), effective: Math.round(effective) });
    }
    return out;
  });
}

const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function openAddresses(page: Page, api: MockApi, zones: boolean) {
  mockSession(api, makeUser({ id: 'u-addr', fullName: 'Nguyễn Văn A' }));
  api.get('/me/addresses', ADDRESSES);
  api.get('/config/public', publicConfig(zones ? { foodZone: { partner: 'CHODELI', badge: 'Chợ Deli' } } : {}));
  await page.goto(miniPath('/addresses'));
  await expect(page.getByRole('button', { name: 'Thêm địa chỉ mới' })).toBeVisible({ timeout: 20_000 });
}

for (const vp of VIEWPORTS) {
  test.describe(`Mini App ${vp.width}px: sổ địa chỉ và giỏ có hàng`, () => {
    test.use({ viewport: vp });

    test('sổ địa chỉ: tên dài không tràn ngang, mọi nút ≥44px, có dòng phạm vi khi khu bật', async ({ page, api }) => {
      await openAddresses(page, api, true);
      await expect(page.getByTestId('zone-scope-note')).toHaveText(SCOPE);
      await expect(page.getByRole('button', { name: 'Đặt mặc định' })).toHaveCount(1);
      expect(await overflowX(page), 'tràn ngang').toBeLessThanOrEqual(0);
      expect(await undersizedControls(page)).toEqual([]);
    });

    test('sổ địa chỉ: khu tắt thì không có dòng phạm vi', async ({ page, api }) => {
      await openAddresses(page, api, false);
      await expect(page.getByTestId('zone-scope-note')).toHaveCount(0);
      expect(await overflowX(page)).toBeLessThanOrEqual(0);
    });

    test('giỏ có hàng: không tràn ngang, nút tăng/giảm và xoá đạt vùng chạm 44px', async ({ page, api }) => {
      mockSession(api, makeUser({ id: 'u-cart', fullName: 'Nguyễn Văn A' }));
      mockFooterCart(api, { lines: 3 });
      await page.goto(miniPath('/cart'));
      await expect(page.getByTestId('cart-line').first()).toBeVisible({ timeout: 20_000 });
      expect(await overflowX(page), 'tràn ngang').toBeLessThanOrEqual(0);
      expect(await undersizedControls(page)).toEqual([]);
    });
  });
}
