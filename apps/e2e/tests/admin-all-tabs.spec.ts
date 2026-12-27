import fs from 'fs';
import path from 'path';
import { createHmac } from 'crypto';
import { test, expect, type Page } from '@playwright/test';
import { withSharedConfigLock } from './support/shared-config-lock';
import { DEFAULT_LEGAL_SUPPORT, DEFAULT_LEGAL_VARS, TUBU_TREE_MERCHANT, defaultLegalContent } from '../../../packages/app-core/src/legal';

/**
 * Mở lần lượt MỌI mục của menu quản trị bằng tài khoản ADMIN thật, với API và DB thật (chạy qua scripts/web-gate.sh, E2E_SCOPE=web).
 * Chốt chặn cho lỗi kiểu QT-01 (spec mock sai dạng API nên test xanh trong khi tab thật sập): không tab nào được hiện màn lỗi
 * hoặc ném TypeError trong console.
 *
 * Chỉ /auth/refresh được giả (phiên ADMIN ký bằng đúng JWT_ACCESS_SECRET của API); mọi lệnh gọi khác đi tới API thật.
 */

const GATE_DB = /^postgresql:\/\/tubu:tubu@127\.0\.0\.1:\d+\/tubutree$/;
const ADMIN_ID = 'e2e-admin-all-tabs';
const dbUrl = process.env.DATABASE_URL ?? '';
const secret = process.env.JWT_ACCESS_SECRET ?? '';
const runnable = process.env.E2E_SCOPE === 'web' && GATE_DB.test(dbUrl) && secret.length >= 16;
const SCREENS = process.env.A1_SCREENS_DIR;
const API = `http://127.0.0.1:${process.env.E2E_API_PORT}/api`;

/** Mục menu ADMIN phải thấy: đếm thẳng từ NAV_GROUPS trong mã trang (trang Next không export được), để thêm hay bớt mục mà test không biết thì đỏ. */
/** Huy hiệu số việc chờ nằm trong nút menu (chữ ẩn ", 44 việc đang chờ"): bỏ đi để còn đúng tên mục. */
const navText = (raw: string) => raw.replace(/\s*,\s*(?:\d+\+?)\s*việc đang chờ\s*$/, '').trim();

function navLabelsFromSource(): string[] {
  const src = fs.readFileSync(path.resolve(__dirname, '../../web/src/app/admin/admin-tabs.ts'), 'utf8');
  const start = src.indexOf('const NAV_GROUPS');
  const end = src.indexOf('const TABS = NAV_GROUPS', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  // Tab gộp có `under` nên không khớp; mục chung mang tên `menu` nếu có. Từ khoá dạng `...${X}...` có dấu } bên trong nên đọc cả chuỗi mẫu một lần.
  return [...src.slice(start, end).matchAll(/\{ k: '[A-Za-z0-9]+', label: '([^']+)'(?:, menu: '([^']+)')?(?:, (?:keywords|total|solo): (?:`[^`]*`|[^}`])+)? \}/g)].map((m) => m[2] ?? m[1]!);
}

/** Mục gộp: bấm mục chỉ mở tab đầu; các tab còn lại gọi API riêng nên phải mở từng tab. */
const MERGED: Record<string, { list: string; tabs: string[] }> = {
  'Sản phẩm': { list: 'Mục Sản phẩm', tabs: ['Danh mục', 'Cặp Refill'] },
  'Báo cáo': { list: 'Mục Báo cáo', tabs: ['Phễu mua', 'Khách quay lại', 'Nguồn khách', 'Tuần'] },
  'Đổi trả và hoàn tiền': { list: 'Đổi trả và hoàn tiền', tabs: ['Hoàn tiền khách'] },
  'Đại lý': { list: 'Mục Đại lý', tabs: ['Công nợ', 'Thưởng', 'Lịch sử giá'] },
  'Hoa hồng': { list: 'Mục Hoa hồng', tabs: ['Thuế'] },
  'Đối tác': { list: 'Mục Đối tác', tabs: ['Gian hàng', 'Đơn và đối soát', 'Nhãn hàng'] },
  'Nhân sự': { list: 'Mục Nhân sự', tabs: ['Duyệt ca', 'Đang trong ca', 'Lương'] },
};
const subTab = (page: Page, label: string, name: string) => page.getByRole('tablist', { name: MERGED[label]!.list }).getByRole('tab', { name });

/** Phản hồi 4xx/5xx của /api/admin/* được chấp nhận khi mở tab. Mỗi dòng phải có lý do; để trống = mọi lỗi đều làm test đỏ. */
const EXPECTED_ADMIN_ERRORS: { urlPart: string; status: number; reason: string }[] = [];

function prismaClient(): any {
  const { PrismaClient } = require(path.resolve(__dirname, '../../api/node_modules/@prisma/client'));
  return new PrismaClient({ datasources: { db: { url: dbUrl } } });
}

const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');
function adminToken(): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ sub: ADMIN_ID, role: 'ADMIN', zaloId: 'e2e-admin-zalo', iat: now, exp: now + 3600 }));
  return `${head}.${body}.${b64(createHmac('sha256', secret).update(`${head}.${body}`).digest())}`;
}

test.describe('Admin: mở mọi mục menu với API thật', () => {
  test.skip(!runnable, 'Cần web-gate.sh (API + DB tạm thật)');
  // Tab "Theo mùa" của Báo cáo chỉ có khi `theme.seasonal` = christmas (w58-02); đọc đúng DB tạm để biết có phải mở tab này hay không.
  let noelOn = false;
  const subTabs = (label: string) => [...(MERGED[label]?.tabs ?? []), ...(noelOn && label === 'Báo cáo' ? ['Theo mùa'] : [])];
  // "Cặp Refill" là tab con của Sản phẩm; mục menu riêng chỉ có ở nhân viên không mở được Sản phẩm.
  const expectedNavLabels = () => navLabelsFromSource().filter((label) => label !== 'Cặp Refill');

  test.beforeAll(async () => {
    const prisma = prismaClient();
    try {
      noelOn = (await prisma.systemConfig.findUnique({ where: { key: 'theme.seasonal' } }))?.value === 'christmas';
      // fullyParallel: mỗi worker chạy beforeAll riêng, có khi cùng lúc. upsert theo id thành INSERT … ON CONFLICT (id), lần chèn thứ hai vẫn
      // vấp unique zaloId/referralCode. ON CONFLICT DO NOTHING không chỉ định cột che mọi chỉ mục unique và chờ lần chèn kia commit.
      await prisma.user.createMany({
        data: [{ id: ADMIN_ID, zaloId: 'e2e-admin-zalo', role: 'ADMIN', fullName: 'E2E Admin', referralCode: 'E2EADM01' }],
        skipDuplicates: true,
      });
      await prisma.user.update({ where: { id: ADMIN_ID }, data: { role: 'ADMIN', isBlocked: false } });
    } finally {
      await prisma.$disconnect();
    }
  });

  async function openAdmin(page: Page, url = '/admin') {
    await page.route('**/api/auth/refresh', async (route) => {
      const origin = route.request().headers()['origin'] ?? '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' },
        body: JSON.stringify({
          accessToken: adminToken(),
          refreshToken: '',
          user: { id: ADMIN_ID, role: 'ADMIN', fullName: 'E2E Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'E2EADM01' },
        }),
      });
    });
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
    await page.goto(url);
    // Điện thoại (dưới 640px) bỏ tiêu đề cho quản trị viên; đợi nút mở menu thay cho tiêu đề.
    if ((page.viewportSize()?.width ?? 1280) >= 640) await expect(page.getByRole('heading', { name: 'Quản trị Tubu Tree' })).toBeVisible();
    else await expect(page.getByRole('button', { name: /Đổi mục|Chọn mục/ })).toBeVisible();
  }

  test('không mục nào hiện màn lỗi hoặc ném TypeError', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const apiErrors: string[] = [];
    page.on('response', (r) => {
      const url = r.url();
      if (!url.includes('/api/admin/') || r.status() < 400) return;
      if (EXPECTED_ADMIN_ERRORS.some((e) => url.includes(e.urlPart) && r.status() === e.status)) return;
      apiErrors.push(`${r.status()} ${new URL(url).pathname}`);
    });
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && /TypeError|is not a function|Cannot read prop|undefined \(reading/.test(m.text())) consoleErrors.push(m.text());
    });

    await openAdmin(page);
    const nav = page.getByRole('navigation', { name: 'Mục quản trị' });
    // Mặc định menu chỉ mở nhóm đầu: mở hết các nhóm trước khi đếm và bấm từng mục.
    const collapsed = nav.locator('button[aria-expanded="false"]');
    while ((await collapsed.count()) > 0) await collapsed.first().click();
    const labels = await nav.locator('button:not([aria-expanded])').allInnerTexts();
    const expectedLabels = expectedNavLabels();
    expect(expectedLabels.length).toBeGreaterThan(30);
    expect(labels.map(navText).sort()).toEqual([...expectedLabels].sort());

    const failures: string[] = [];
    const steps: { label: string; open: () => Promise<void> }[] = labels.map(navText).flatMap((label) => [
      { label, open: () => nav.locator('button:not([aria-expanded])', { hasText: label }).first().click() },
      ...subTabs(label).map((t) => ({ label: `${label}: ${t}`, open: () => subTab(page, label, t).click() })),
    ]);
    for (const { label, open } of steps) {
      pageErrors.length = 0;
      consoleErrors.length = 0;
      apiErrors.length = 0;
      await open();
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(250);
      const boundary = await page.locator('[data-tab-error]').count();
      const rootError = await page.getByText('Có chút trục trặc').count();
      const navStill = await nav.count();
      const loadError = (await page.getByText(/Không tải được|Không lưu được/).count()) + (await page.getByRole('button', { name: 'Thử lại', exact: true }).count());
      if (boundary || rootError || !navStill || loadError || apiErrors.length || pageErrors.length || consoleErrors.length) {
        failures.push(`${label}: boundary=${boundary} root=${rootError} nav=${navStill} loadError=${loadError} api=${apiErrors.join(',')} pageErrors=${pageErrors.join('|')} console=${consoleErrors.join('|')}`);
      }
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });

  test('điện thoại 375px: đầu trang gọn, mọi mục mở được mà trang không cuộn ngang', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await openAdmin(page);
    await expect(page.locator('header')).toBeVisible();
    // Đầu trang + tiêu đề + nút thu ngân + nút "Đổi mục" phải nằm gọn trong khoảng 220px đầu (trước đây ~490px).
    const mainTop = await page.getByRole('button', { name: /Đổi mục|Chọn mục/ }).evaluate((el) => el.getBoundingClientRect().bottom);
    expect(mainTop).toBeLessThan(220);
    const labels = expectedNavLabels();
    const wide: string[] = [];
    for (const label of labels) {
      await page.getByRole('button', { name: /Đổi mục/ }).click();
      const drawer = page.getByRole('dialog', { name: 'Mục quản trị' });
      await drawer.getByRole('searchbox', { name: 'Tìm mục quản trị' }).fill(label);
      // Nút đầu nhóm (aria-expanded) có thể trùng tên mục ("Đổi rác" và "Đổi rác và game"), nên chỉ lấy nút mục.
      await drawer.locator('button:not([aria-expanded])').filter({ hasText: new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first().click();
      for (const tab of ['', ...subTabs(label)]) {
        if (tab) await subTab(page, label, tab).click();
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.waitForTimeout(200);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 1) wide.push(`${label} ${tab}: tràn ${over}px`);
      }
    }
    expect(wide, wide.join('\n')).toEqual([]);
  });

  test('điện thoại hẹp 320px: đầu trang quản trị và cổng đối tác không tràn ngang, nút đủ 44px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    // ADMIN vào được cả cổng đối tác (app/merchant/page.tsx), nên cùng một phiên đo được nút Đăng xuất ở cả hai cổng.
    for (const url of ['/admin', '/merchant']) {
      await openAdmin(page);
      if (url === '/merchant') await page.goto(url);
      const header = page.locator('header');
      await expect(header.getByRole('button', { name: 'Đăng xuất' })).toBeVisible();
      for (const target of [header.getByRole('button', { name: 'Đăng xuất' }), header.getByRole('link', { name: 'Về cửa hàng' })]) {
        const box = (await target.boundingBox())!;
        expect(box.width, `${url}: rộng`).toBeGreaterThanOrEqual(43.5);
        expect(box.height, `${url}: cao`).toBeGreaterThanOrEqual(43.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${url}: tràn ngang`).toBeLessThanOrEqual(1);
    }
  });

  test('tab Đổi rác mở được; công tắc Đổi rác tạo được dòng khi khoá chưa có trong DB', async ({ page }) => {
    test.setTimeout(150_000);
    // organic-seo so FAQ của /doi-rac (dựng lúc build, cờ tắt) với cờ đọc lúc chạy: không được đọc đúng lúc ca này đang bật thử cờ.
    await withSharedConfigLock('waste.enabled', () => toggleWasteSwitch(page));
  });

  async function toggleWasteSwitch(page: Page) {
    const prisma = prismaClient();
    // DB gate dùng chung cho cả bộ: trả công tắc Đổi rác về đúng trạng thái cũ, kẻo spec khác (Trang chủ khách) chạy sau thấy cờ bật.
    let before: { value: unknown; category: string | null; description: string | null } | null = null;
    try {
      before = await prisma.systemConfig.findUnique({ where: { key: 'waste.enabled' }, select: { value: true, category: true, description: true } });
      await prisma.systemConfig.deleteMany({ where: { key: 'waste.enabled' } });
    } finally {
      await prisma.$disconnect();
    }
    try {
      await openAdmin(page, '/admin?tab=waste');
      await expect(page.getByRole('heading', { name: 'Đổi rác lấy quà' })).toBeVisible();
      await expect(page.locator('[data-tab-error]')).toHaveCount(0);
      await expect(page.getByText('Chương trình đang tắt với khách')).toBeVisible();

      await page.goto('/admin?tab=config');
      const wasteGroup = page.locator('[data-flag-group="waste"] h3 button');
      await wasteGroup.click();
      const sw = page.getByRole('switch', { name: 'Đổi rác lấy quà' });
      await expect(sw).toHaveAttribute('aria-checked', 'false');
      await sw.click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Bật', exact: true }).click();
      await expect(page.locator('[data-flag="waste.enabled"]').getByText('Đã lưu.')).toBeVisible();
      await expect(sw).toHaveAttribute('aria-checked', 'true');
      await page.reload();
      await wasteGroup.click();
      await expect(page.getByRole('switch', { name: 'Đổi rác lấy quà' })).toHaveAttribute('aria-checked', 'true');
    } finally {
      // API giữ cache cấu hình 60 giây. Chỉ ghi thẳng DB thì /config/public còn báo bật tới một phút sau (organic-seo /doi-rac đọc lệch), nên trả
      // giá trị qua PUT /admin/config để xoá cache trước, rồi mới dựng lại đúng dòng cũ (nhóm, mô tả) bằng prisma.
      const reset = await page.request.put(`${API}/admin/config`, {
        headers: { authorization: `Bearer ${adminToken()}` },
        data: { key: 'waste.enabled', value: before?.value ?? false },
      });
      const restore = prismaClient();
      try {
        await restore.systemConfig.deleteMany({ where: { key: 'waste.enabled' } });
        if (before) await restore.systemConfig.create({ data: { key: 'waste.enabled', ...before, value: before.value as never } });
      } finally {
        await restore.$disconnect();
      }
      expect(reset.status(), 'PUT /admin/config trả waste.enabled về giá trị cũ').toBe(200);
    }
  }

  /**
   * Ghi tạm khoá khách nhìn thấy rồi trả lại đúng giá trị cũ qua PUT /admin/config (xoá cache 60 giây của API). Khoá chưa có dòng thì cũng
   * PUT chuỗi rỗng trước khi xoá dòng, để cache API không giữ giá trị tạm thêm một phút. Cache của Next thì không xoá được từ đây: mọi trang
   * dựng trong lúc ghi tạm (chân trang đọc /config/public, giữ 1 giờ; trang chính sách giữ 300 giây) mang giá trị tạm đó, nên ca ghi phải
   * ghi giá trị mà khách thấy vẫn hợp lệ (xem ca "Thông tin cửa hàng").
   */
  async function withRestoredConfig(page: Page, keys: string[], fn: () => Promise<void>) {
    const prisma = prismaClient();
    let before: { key: string; value: unknown }[] = [];
    try {
      before = await prisma.systemConfig.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } });
    } finally {
      await prisma.$disconnect();
    }
    try {
      await fn();
    } finally {
      const statuses: Record<string, number> = {};
      for (const row of before) {
        const res = await page.request.put(`${API}/admin/config`, {
          headers: { authorization: `Bearer ${adminToken()}` },
          data: { key: row.key, value: row.value },
        });
        statuses[row.key] = res.status();
      }
      const created = keys.filter((k) => !before.some((r) => r.key === k));
      if (created.length > 0) {
        for (const key of created) {
          const res = await page.request.put(`${API}/admin/config`, {
            headers: { authorization: `Bearer ${adminToken()}` },
            data: { key, value: '' },
          });
          statuses[key] = res.status();
        }
        const cleanup = prismaClient();
        try {
          await cleanup.systemConfig.deleteMany({ where: { key: { in: created } } });
        } finally {
          await cleanup.$disconnect();
        }
      }
      expect(statuses, 'PUT /admin/config trả các khoá về giá trị cũ').toEqual(Object.fromEntries(keys.map((k) => [k, 200])));
    }
  }

  test('Thông tin cửa hàng lưu chuỗi thường và chính sách xem trước được', async ({ page }) => {
    // Spec khác chạy song song trên cùng máy chủ Next dựng trang trong lúc ca này ghi tạm, và Next giữ bản đó tới 1 giờ (chân trang) hay 300 giây
    // (trang chính sách) sau khi dòng đã được trả lại. Nên ca này ghi đúng định danh và bản chính sách mà khách vẫn thấy khi admin chưa nhập:
    // đủ tên, mã số thuế, địa chỉ (chỉ có tên mà thiếu mã số thuế thì chân trang và trang chính sách in "[Mã số thuế]", legal-compliance đỏ),
    // và chính sách đổi trả đầy đủ thay cho một dòng ngắn.
    const identity: [label: string, value: string][] = [
      ['Tên công ty', TUBU_TREE_MERCHANT.legalName],
      ['Mã số thuế', TUBU_TREE_MERCHANT.taxCode],
      ['Địa chỉ trụ sở', TUBU_TREE_MERCHANT.address],
    ];
    const policy = defaultLegalContent('doi-tra', { ...DEFAULT_LEGAL_VARS, ...TUBU_TREE_MERCHANT }, DEFAULT_LEGAL_SUPPORT);
    const keys = ['company.legal_name', 'company.tax_code', 'company.address', 'legal.doi-tra'];
    await withRestoredConfig(page, keys, async () => {
      // Lượt gate bị giết giữa chừng có thể để lại đúng các giá trị dưới trong DB: ô không đổi thì nút Lưu khoá và ca kẹt mãi. Đưa về chuỗi rỗng
      // (bản seed; khách vẫn thấy định danh và chính sách mặc định) rồi mới gõ.
      for (const key of keys) {
        const res = await page.request.put(`${API}/admin/config`, { headers: { authorization: `Bearer ${adminToken()}` }, data: { key, value: '' } });
        expect(res.status(), `PUT ${key} = ''`).toBe(200);
      }
      await openAdmin(page, '/admin?tab=config#thong-tin-cua-hang');
      const card = page.locator('[data-shop-info]');
      // Tên truy cập của ô gồm nhãn và dòng gợi ý ("Mã số thuế Hiện cho khách…"); khớp chuỗi con thì "Mã số thuế" trúng cả gợi ý của ô Số giấy chứng nhận.
      for (const [label, value] of identity) await card.getByLabel(new RegExp(`^${label}`)).fill(value);
      await card.getByRole('button', { name: 'Lưu thông tin cửa hàng' }).click();
      await expect(card.getByText('Đã lưu.').first()).toBeVisible();
      await page.getByRole('tablist', { name: 'Mục Cấu hình' }).getByRole('tab', { name: 'Chính sách' }).click();
      const legal = page.locator('[data-legal="doi-tra"]');
      await legal.locator('h3 button').click();
      await legal.getByRole('textbox').fill(policy);
      await legal.getByRole('button', { name: 'Xem trước' }).click();
      await expect(legal.locator('[data-legal-preview] h2').first()).toHaveText('1. Thời hạn đổi trả');
      await expect(legal.locator('[data-legal-preview] li').first()).toContainText('Sản phẩm bị lỗi');
      await legal.getByRole('button', { name: 'Quay lại soạn' }).click();
      await legal.getByRole('button', { name: 'Lưu', exact: true }).click();
      await expect(legal.getByText('Đã lưu.')).toBeVisible();
    });
  });

  test('tab lỗi giữ nguyên menu, Thử lại và Về Việc cần xử lý', async ({ page }) => {
    await page.route('**/api/admin/faqs**', async (route) => {
      const origin = route.request().headers()['origin'] ?? '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' },
        body: '{}',
      });
    });
    await openAdmin(page, '/admin?tab=faqs');
    const err = page.locator('[data-tab-error]');
    await expect(err.getByText('Mục này đang gặp lỗi')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Mục quản trị' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Quản trị Tubu Tree' })).toBeVisible();
    await err.getByRole('button', { name: 'Về Việc cần xử lý' }).click();
    await expect(err).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Mục quản trị' }).locator('[aria-current="page"]')).toHaveText(/Hôm nay/);
  });

  test('ảnh chụp (chỉ khi có A1_SCREENS_DIR)', async ({ page }) => {
    test.skip(!SCREENS, 'đặt A1_SCREENS_DIR để chụp');
    test.setTimeout(180_000);
    for (const [w, h] of [[1280, 900], [375, 812]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await openAdmin(page, '/admin?tab=waste');
      await expect(page.getByRole('heading', { name: 'Đổi rác lấy quà' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `${SCREENS}/doi-rac-${w}.png`, fullPage: true });

      await page.goto('/admin?tab=config');
      await expect(page.locator('[data-feature-flags]')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.locator('[data-feature-flags]').screenshot({ path: `${SCREENS}/bat-tat-tinh-nang-${w}.png` });
      await page.getByRole('tablist', { name: 'Mục Cấu hình' }).getByRole('tab', { name: 'Cửa hàng' }).click();
      await page.locator('[data-shop-info]').screenshot({ path: `${SCREENS}/thong-tin-cua-hang-${w}.png` });

      await page.route('**/api/admin/faqs**', async (route) => {
        const origin = route.request().headers()['origin'] ?? '';
        await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' }, body: '{}' });
      });
      await page.goto('/admin?tab=faqs');
      await expect(page.locator('[data-tab-error]')).toBeVisible();
      await page.screenshot({ path: `${SCREENS}/tab-loi-${w}.png`, fullPage: false });
      await page.unroute('**/api/admin/faqs**');
    }
  });
});
