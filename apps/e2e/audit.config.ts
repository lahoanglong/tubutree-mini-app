import { defineConfig, devices } from '@playwright/test';

const api = 'https://api.tubutree.com/api';

export default defineConfig({
  testDir: './tests',
  testMatch: /zz-gop-y\.spec\.ts/,
  retries: 0,
  reporter: 'line',
  timeout: 180_000,
  workers: 2,
  projects: [{ name: 'anh', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'pnpm --filter @tubutree/miniapp exec vite --port 3391 --strictPort', url: 'http://localhost:3391', cwd: '../..', timeout: 180_000, reuseExistingServer: false, env: { VITE_API_BASE_URL: 'http://localhost:3001/api' } },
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
