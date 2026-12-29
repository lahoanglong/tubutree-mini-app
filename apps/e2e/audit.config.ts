import { defineConfig, devices } from '@playwright/test';

// Trang dựng phía máy chủ chỉ đọc (GET) dữ liệu công khai; mọi lệnh gọi /api/ từ trình duyệt bị spec chặn và trả dữ liệu giả.
const api = 'https://api.tubutree.com/api';

export default defineConfig({
  testDir: './tests',
  testMatch: /zz-audit\..*\.spec\.ts/,
  fullyParallel: true,
  retries: 0,
  reporter: 'line',
  timeout: 90_000,
  workers: 3,
  projects: [{ name: 'Zalo Mini App', use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3391' } }],
  webServer: [
    { command: 'pnpm --filter @tubutree/miniapp exec vite --port 3391 --strictPort', url: 'http://localhost:3391', cwd: '../..', timeout: 180_000, reuseExistingServer: false },
    {
      command: 'pnpm --filter @tubutree/web exec next build && pnpm --filter @tubutree/web exec next start -p 3112',
      url: 'http://localhost:3112',
      cwd: '../..',
      timeout: 900_000,
      reuseExistingServer: false,
      env: { NEXT_PUBLIC_API_BASE_URL: api, API_BASE_URL: api, NODE_ENV: 'production' },
    },
  ],
});
