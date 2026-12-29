import type { Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { tourEntries } from './tour';
import { mockTourWorld, tourUser } from './tour-world';
import { mockMiniGames } from './game-mini-mocks';

const entry = (key: string) => {
  const e = tourEntries().find((x) => x.key === key);
  if (!e) throw new Error(key);
  return e;
};

export const SHOTS = [
  { file: 'vuon-cham', key: '/game', query: '' },
  { file: 'vuon-game', key: '/game', query: '?tab=games' },
  { file: 'vuon-khu', key: '/game', query: '?tab=garden' },
  { file: 'mo-van', key: '/game/play/:game', query: '' },
  { file: 'chon-chuan-xanh', key: '/game/matcher', query: '' },
  { file: 'tu-van', key: '/ai-advisor', query: '' },
  { file: 'hop-xanh', key: '/green-box', query: '' },
];

export async function shoot(page: Page, api: MockApi, shot: (typeof SHOTS)[number], app: 'web' | 'miniapp'): Promise<void> {
  const e = entry(shot.key);
  mockTourWorld(api, tourUser(e.role));
  e.setup?.(api);
  if (shot.key === '/game/play/:game') mockMiniGames(api);
  // Đường chưa mock trả 404 như cờ tắt: ảnh chụp không cần fixture đỏ vì chuyện đó.
  api.allowUnmocked('GET /game/album', 'GET /game/matcher', 'GET /game/mini/today');
  for (const width of [390, 1440]) {
    const height = width === 390 ? 844 : 900;
    await page.setViewportSize({ width, height });
    await page.goto((app === 'web' ? e.web : e.miniapp) + shot.query);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(2500);
    // Mini App không đọc ?tab= của địa chỉ: phải chạm tab.
    const tab = shot.query.includes('games') ? 'Sảnh Game' : shot.query.includes('garden') ? 'Khu vườn' : '';
    if (app === 'miniapp' && tab) {
      await page.getByRole('tab', { name: tab }).click();
      await page.waitForTimeout(1500);
    }
    await page.screenshot({ path: `anh-man-choi/${app}-${shot.file}-${width}.png` });
    await page.setViewportSize({ width, height: 1600 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `anh-man-choi/${app}-${shot.file}-${width}-dai.png` });
  }
}
