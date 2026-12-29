import type { Page } from '@playwright/test';
import { mockSession, type MockApi } from './mock-api';
import { tourEntries } from './tour';
import { mockTourWorld, tourUser } from './tour-world';
import { solidPng } from './noise-png';

const IMAGE_PNG = solidPng(150, 60, [47, 107, 79]);

type Shot = { file: string; key: '/dealer' | '/brand/:slug' | '/s/:slug'; web: string; miniapp: string | null; guest?: boolean; click?: string; following?: boolean };
export const SHOTS: Shot[] = [
  { file: 'dai-ly-khach', key: '/dealer', web: '/dai-ly', miniapp: null, guest: true },
  { file: 'thuong-hieu', key: '/brand/:slug', web: '/brand/visante', miniapp: '/brand/visante' },
  { file: 'thuong-hieu-dang-theo-doi', key: '/brand/:slug', web: '/brand/visante', miniapp: '/brand/visante', following: true },
];

export async function shoot(page: Page, api: MockApi, shot: Shot, app: 'web' | 'miniapp'): Promise<void> {
  const tour = tourEntries().find((e) => e.key === shot.key)!;
  const user = tourUser(tour.role);
  if (app === 'miniapp') mockSession(api, user);
  mockTourWorld(api, user);
  tour.setup?.(api);
  if (shot.key === '/dealer') api.get('/dealer/credit-ledger', { balance: 1_000_000, entries: [] });
  if (shot.key === '/brand/:slug') {
    api.get('/brand/public/:slug', {
      id: 'b1', slug: 'visante', name: 'Visante', logoUrl: null, coverUrl: null, tagline: 'Chăm sóc tóc & da chiết xuất sâm thiên nhiên', story: null, storyImages: [],
      origin: 'Khánh Hòa (Nha Trang)', isVerified: true, followerCount: 12, certifications: [], promotions: [], products: [], dealerRewards: [],
    });
  }
  if (shot.following) api.get('/brand/:slug/follow-state', { following: true, followerCount: 13 });
  await page.route(
    (url) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/'),
    (route) => route.fulfill({ contentType: 'image/png', body: IMAGE_PNG }),
  );
  if (app === 'web' && !shot.guest) await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  const url = app === 'web' ? shot.web : shot.miniapp!;
  for (const width of shot.key === '/brand/:slug' ? [360, 390, 1280] : [390, 1280]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
    await page.goto(url);
    await page.waitForTimeout(3500);
    if (shot.click) {
      await page.getByRole('button', { name: shot.click, exact: true }).first().click();
      await page.waitForTimeout(2000);
    }
    await page.screenshot({ path: `anh-dai-ly/${app}-${shot.file}-${width}.png`, fullPage: !shot.click });
  }
}
