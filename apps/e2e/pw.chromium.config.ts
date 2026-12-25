import { devices } from '@playwright/test';
import base from './playwright.config';
export default { ...base, projects: [{ name: 'Android', use: { ...devices['Pixel 7'], baseURL: `http://localhost:${process.env.E2E_MINIAPP_PORT}` }, testMatch: /miniapp\.spec\.ts/ }] };
