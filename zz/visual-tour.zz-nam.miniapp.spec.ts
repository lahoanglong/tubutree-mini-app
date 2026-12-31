import type { Page } from '@playwright/test';
import { mockSession, test, type MockApi } from './support/mock-api';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';
import { cancelWorld, giftOnlyWorld, groupWorld, prepare, rulesWorld, see, shot, toBottom } from './support/nam-common';

test.setTimeout(90_000);

const path = (key: string) => tourEntries().find((e) => e.key === key)!.miniapp;

async function open(page: Page, api: MockApi, key: string, over?: (a: MockApi) => void, height?: number) {
  await prepare(page, height);
  const user = tourUser('CUSTOMER');
  mockSession(api, user);
  mockTourWorld(api, user);
  over?.(api);
  await page.goto(path(key));
  await page.waitForTimeout(2500);
}

test('nam mua-chung', async ({ page, api }) => {
  await open(page, api, '/group-buy', groupWorld);
  await see(page, 'Mở nhóm mới');
  await shot(page, 'miniapp', '1-mua-chung');
});

test('nam trang-chu', async ({ page, api }) => {
  await open(page, api, '/');
  await toBottom(page);
  await shot(page, 'miniapp', '2-trang-chu-cuoi');
});

test('nam the-le-trang', async ({ page, api }) => {
  await open(page, api, '/recycle/rules', rulesWorld, 1100);
  await shot(page, 'miniapp', '3a-the-le-trang');
});

test('nam the-le-sheet', async ({ page, api }) => {
  await open(page, api, '/recycle', rulesWorld, 1300);
  await page.locator('.tubu-waste-howto-head button').first().click({ timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot(page, 'miniapp', '3b-the-le-sheet');
});

test('nam gio-chi-qua', async ({ page, api }) => {
  await open(page, api, '/cart', giftOnlyWorld);
  await see(page, 'Ly tre Pineboo');
  await shot(page, 'miniapp', '5a-gio-chi-qua');
});

test('nam thanh-toan-chi-qua', async ({ page, api }) => {
  await open(page, api, '/checkout', giftOnlyWorld);
  await see(page, 'Ly tre Pineboo');
  await shot(page, 'miniapp', '5b-thanh-toan-chi-qua');
  await page.getByRole('region', { name: 'Quà tặng sự kiện' }).first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  await shot(page, 'miniapp', '5c-thanh-toan-dong-qua');
});

test('nam thong-bao', async ({ page, api }) => {
  await open(page, api, '/notifications', cancelWorld);
  await see(page, 'Đơn đã huỷ');
  await shot(page, 'miniapp', '6-thong-bao');
});

test('nam ca-nhan', async ({ page, api }) => {
  await open(page, api, '/profile');
  await shot(page, 'miniapp', '7a-ca-nhan');
});

test('nam sua-ho-so', async ({ page, api }) => {
  await open(page, api, '/edit-profile', undefined, 1000);
  await shot(page, 'miniapp', '7b-sua-ho-so');
  await toBottom(page);
  await shot(page, 'miniapp', '7c-sua-ho-so-cuoi');
});
