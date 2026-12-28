import { EventEmitter } from 'events';
import type { Page } from '@playwright/test';
import { test, expect } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { settleBeforeNavigation } from './support/settle-navigation';

/**
 * Mở trang tiếp khi trang trước còn tải dở làm WebKit huỷ hàng trăm request module của Vite cùng lúc; tiến trình mạng của nó
 * thỉnh thoảng chết ("WebKit encountered an internal error") hoặc đứng im tới hết giờ. Fixture `page` phải chờ request dở về hết rồi mới mở.
 */
test('goto và reload ngay khi trang trước còn đang tải: không request nào tới máy chủ thử bị huỷ', async ({ page, api, baseURL }) => {
  mockDiscovery(api, { returning: true });
  const cancelled: string[] = [];
  page.on('requestfailed', (r) => {
    if (r.url().startsWith(baseURL!)) cancelled.push(r.url());
  });
  await page.goto('/', { waitUntil: 'commit' });
  await page.goto('/browse', { waitUntil: 'commit' });
  await page.reload({ waitUntil: 'commit' });
  await page.goto('/');
  await expect(page.getByTestId('shortcut-grid')).toBeVisible({ timeout: 15_000 });
  expect(cancelled).toEqual([]);
});

function fakePage(): { page: Page; bus: EventEmitter; opened: string[] } {
  const bus = new EventEmitter();
  const opened: string[] = [];
  const page = Object.assign(bus, {
    goto: async (url: string) => {
      opened.push(url);
      return null;
    },
    reload: async () => {
      opened.push('reload');
      return null;
    },
  }) as unknown as Page;
  return { page, bus, opened };
}

test('lần mở đầu không chờ; lần sau chờ tới khi request dở về hết', async () => {
  const { page, bus, opened } = fakePage();
  settleBeforeNavigation(page, { quietMs: 40, maxMs: 5_000 });
  await page.goto('/a');
  expect(opened).toEqual(['/a']);

  const request = { url: () => 'http://localhost/x.js' };
  bus.emit('request', request);
  const second = page.goto('/b');
  await new Promise((r) => setTimeout(r, 150));
  expect(opened, 'request còn dở thì chưa mở').toEqual(['/a']);
  bus.emit('requestfinished', request);
  await second;
  expect(opened).toEqual(['/a', '/b']);
});

test('request bị spec cố ý giữ: quá hạn thì vẫn mở và ghi rõ địa chỉ còn dở', async () => {
  const { page, bus, opened } = fakePage();
  const leftovers: string[][] = [];
  settleBeforeNavigation(page, { quietMs: 20, maxMs: 100, onTimeout: (urls) => leftovers.push(urls) });
  bus.emit('request', { url: () => 'http://localhost/api/held' });
  await page.reload();
  expect(opened).toEqual(['reload']);
  expect(leftovers).toEqual([['http://localhost/api/held']]);
});

test('máy chậm: còn request dở mà vẫn tiến triển thì chờ quá trần, không mở sớm', async () => {
  const { page, bus, opened } = fakePage();
  const leftovers: string[][] = [];
  settleBeforeNavigation(page, { quietMs: 250, maxMs: 300, onTimeout: (urls) => leftovers.push(urls) });
  const slow = { url: () => 'http://localhost/slow.js' };
  bus.emit('request', slow);
  const opening = page.goto('/a');
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 60));
    const module = { url: () => `http://localhost/${i}.js` };
    bus.emit('request', module);
    bus.emit('requestfinished', module);
  }
  expect(opened, 'đã quá 300 ms nhưng module vẫn về đều').toEqual([]);
  const finishedAt = Date.now();
  bus.emit('requestfinished', slow);
  await opening;
  expect(opened).toEqual(['/a']);
  expect(Date.now() - finishedAt, 'request cuối về rồi vẫn phải chờ đủ khoảng lặng').toBeGreaterThanOrEqual(250);
  expect(leftovers).toEqual([]);
});

test('trang gọi lắt nhắt không lúc nào lặng: quá hạn cũng phải báo', async () => {
  const { page, bus, opened } = fakePage();
  const leftovers: string[][] = [];
  settleBeforeNavigation(page, { quietMs: 1_000, maxMs: 60, onTimeout: (urls) => leftovers.push(urls) });
  const request = { url: () => 'http://localhost/x.js' };
  bus.emit('request', request);
  bus.emit('requestfinished', request);
  await page.goto('/a');
  expect(opened).toEqual(['/a']);
  expect(leftovers).toEqual([[]]);
});
