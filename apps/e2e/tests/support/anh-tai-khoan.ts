import type { Page } from '@playwright/test';
import { reply, type MockApi } from './mock-api';
import { tourEntries } from './tour';
import { mockTourWorld, tourUser } from './tour-world';
import { solidPng } from './noise-png';

/** Nhánh nháp chỉ để chụp trước/sau, không gộp. */
const OUT = `anh-tai-khoan/${process.env.ANH_DOT ?? 'sau'}`;
const KEYS = ['/settings', '/loyalty', '/order/:code', '/academy', '/academy/:courseId', '/chat', '/bank-payment/:code', '/edit-profile', '/wallet', '/refill-deals'];
const PNG = solidPng(150, 60, [47, 107, 79]);
const MODES = ['du', 'loi', 'khach', 'ctv'] as const;

const entries = tourEntries().filter((e) => KEYS.includes(e.key));
export const SHOTS = [
  ...entries.flatMap((e) => MODES.map((mode) => ({ file: e.key.split('/')[1]! + (e.key.includes(':courseId') ? '-khoa' : ''), mode, e }))),
  ...MODES.map((mode) => ({ file: 'channels', mode, e: undefined })),
];
export type Shot = (typeof SHOTS)[number];

export async function shoot(page: Page, api: MockApi, shot: Shot, app: 'web' | 'miniapp'): Promise<void> {
  mockTourWorld(api, tourUser(shot.mode === 'ctv' ? 'AFFILIATE' : (shot.e?.role ?? 'CUSTOMER')));
  shot.e?.setup?.(api);
  if (shot.mode === 'khach') api.post('/auth/refresh', reply(401, { statusCode: 401, message: 'Unauthorized' }));
  if (app === 'web' && shot.mode !== 'khach') await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  if (shot.mode === 'loi') {
    await page.route(
      (u) => u.port === String(process.env.E2E_API_PORT) && u.pathname.startsWith('/api/') && !/^\/api\/(auth|config|me$)/.test(u.pathname),
      (r) =>
        r.request().method() === 'OPTIONS'
          ? r.fallback()
          : r.fulfill({ status: 500, headers: { 'access-control-allow-origin': new URL(page.url()).origin, 'access-control-allow-credentials': 'true' }, json: { statusCode: 500, message: 'Lỗi máy chủ' } }),
    );
  }
  await page.route(
    (u) => u.pathname === '/api/img' || u.pathname.startsWith('/api/public-image/'),
    (r) => r.fulfill({ contentType: 'image/png', body: PNG }),
  );
  const path = shot.e ? (app === 'web' ? shot.e.web : shot.e.miniapp) : '/channels';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  for (const width of app === 'web' ? [390, 1440] : [390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(shot.mode === 'loi' ? 3500 : 1500);
    await page.screenshot({ path: `${OUT}/${app}-${shot.file}-${shot.mode}@${width}.jpg`, type: 'jpeg', quality: 60, fullPage: true, animations: 'disabled' });
  }
}
