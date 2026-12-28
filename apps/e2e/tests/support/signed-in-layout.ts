import { expect, type Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { wheelState } from './event-wheel-mocks';

const mission = (code: string, title: string, over: object = {}) => ({ code, title, url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null, ...over });
const own = (code: string, title: string, sub: string, label: string) => mission(code, title, { url: null, kind: 'go', sub, label });

/** Mỗi loại dòng nhiệm vụ có tên hoặc dòng phụ dài nhất của nó: đủ để bắt dòng nào cao quá hai dòng chữ. */
const MISSIONS = [
  mission('FOLLOW_SHOPEE_TUBUTREE', 'Follow Shopee Tubu Tree'),
  mission('FOLLOW_FACEBOOK_TUBUTREE', 'Follow Fanpage Facebook Tubu Tree'),
  mission('FOLLOW_YOUTUBE_TUBUTREE', 'Subscribe YouTube Tubu Tree'),
  mission('FOLLOW_INSTAGRAM_TUBUTREE', 'Follow Instagram Tubu Tree'),
  mission('FOLLOW_TIKTOK_FUWA3E_HCM', 'Follow TikTok Fuwa3e HCM'),
  mission('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps'),
  own('VIEW_PRODUCTS_3', 'Xem 3 sản phẩm hoặc đọc 1 bài Cẩm nang', '+1 lượt · 1/3', 'Xem sản phẩm'),
  own('DAILY_CHECKIN', 'Điểm danh mỗi ngày', '+1 lượt', 'Điểm danh'),
  own('FRIEND_FIRST_ORDER', 'Bạn bè đặt đơn đầu', '+2 lượt', 'Mời bạn'),
  own('ORDER_199K', 'Đặt đơn từ 199.000đ', '+2 lượt', 'Mua sắm'),
];

export function mockMissions(api: MockApi): void {
  const s = wheelState(3, 0);
  const state = { ...s, me: { ...s.me, groups: [{ title: 'Nhiệm vụ', collapsed: false, items: MISSIONS }] } };
  api.get('/event-wheel/active', { slug: 'christmas-2026' });
  api.get('/event-wheel/events/christmas-2026', state);
  api.post('/event-wheel/events/christmas-2026/enter', state);
}

/** Đếm dòng chữ của từng nhiệm vụ, không tính chữ trên nút. Hai đoạn chữ là cùng dòng khi tâm của chúng lệch nhau chưa tới nửa chiều cao. */
export async function expectMissionsWithinTwoLines(page: Page): Promise<void> {
  const box = page.getByRole('region', { name: 'Nhiệm vụ', exact: true });
  await box.getByRole('button', { name: /^Xem thêm/ }).click({ timeout: 60_000 });
  await expect(box.getByRole('listitem')).toHaveCount(MISSIONS.length);
  const rows = await box.getByRole('listitem').evaluateAll((items) =>
    items.map((li) => {
      const row = li.firstElementChild!;
      const rects: DOMRect[] = [];
      const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.parentElement!.closest('button')) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        rects.push(...Array.from(range.getClientRects()).filter((r) => r.width > 1));
      }
      const lines: number[] = [];
      for (const r of rects.sort((a, b) => a.top - b.top)) {
        const mid = r.top + r.height / 2;
        if (!lines.some((m) => Math.abs(m - mid) < r.height / 2)) lines.push(mid);
      }
      return { name: row.children[1]!.textContent, lines: lines.length };
    }),
  );
  expect(rows.filter((r) => r.lines > 2)).toEqual([]);
}

/** Bấm vào cuống, giữa thân và các mép của phiếu đều phải trúng nút "Dùng ngay". */
export async function expectWholeTicketTappable(page: Page): Promise<void> {
  const ticket = page.locator('[data-redemption] [role="group"]').first();
  await ticket.waitFor({ timeout: 60_000 });
  await ticket.scrollIntoViewIfNeeded();
  const hits = await ticket.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const spots: [string, number, number][] = [
      ['cuống', 0.08, 0.5],
      ['giữa thân', 0.45, 0.5],
      ['mép trên', 0.5, 0.06],
      ['mép dưới', 0.5, 0.94],
      ['cạnh phải', 0.99, 0.5],
    ];
    return spots.map(([spot, x, y]) => ({ spot, hit: document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)?.closest('button')?.textContent ?? null }));
  });
  expect(hits.filter((h) => h.hit !== 'Dùng ngay')).toEqual([]);
}
