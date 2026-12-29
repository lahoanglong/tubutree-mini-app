import { expect, type Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { wheelState } from './event-wheel-mocks';

const mission = (code: string, title: string, over: object = {}) => ({ code, title, url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null, ...over });
const own = (code: string, title: string, sub: string, label: string) => mission(code, title, { url: null, kind: 'go', sub, label });

const LONG_SHOP = 'Sokfarm Mật Hoa Dừa Trà Vinh';
const LONG_TASK = 'Chia sẻ vòng quay Giáng Sinh cho ba người bạn thân';
const SUBSCRIBE = 'Đăng ký kênh YouTube Tubu Tree';
/** Tên admin tự đặt, dài hơn cả cột chữ: được cắt "…", các tên còn lại phải hiện đủ. */
const MAY_CUT = [LONG_SHOP, LONG_TASK, SUBSCRIBE];

const MISSIONS = [
  mission('FOLLOW_SHOPEE_TUBUTREE', 'Follow Shopee Tubu Tree'),
  mission('FOLLOW_FACEBOOK_TUBUTREE', 'Follow Fanpage Facebook Tubu Tree'),
  mission('FOLLOW_YOUTUBE_TUBUTREE', 'Subscribe YouTube Tubu Tree'),
  mission('FOLLOW_INSTAGRAM_TUBUTREE', 'Follow Instagram Tubu Tree', { sub: '+10 lượt' }),
  mission('FOLLOW_TIKTOK_FUWA3E_HCM', 'Follow TikTok Fuwa3e HCM'),
  mission('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps'),
  mission('FOLLOW_SHOPEE_SOKFARM_TV', `Follow Shopee ${LONG_SHOP}`, { sub: '+10 lượt' }),
  own('VIEW_PRODUCTS_3', 'Xem 3 sản phẩm hoặc đọc 1 bài Cẩm nang', '+1 lượt · 1/3', 'Xem sản phẩm'),
  own('DAILY_CHECKIN', 'Điểm danh mỗi ngày', '+1 lượt', 'Điểm danh'),
  own('FRIEND_FIRST_ORDER', 'Bạn bè đặt đơn đầu', '+2 lượt', 'Mời bạn'),
  own('ORDER_199K', 'Đặt đơn từ 199.000đ', '+2 lượt', 'Mua sắm'),
  own('SHARE_WHEEL', LONG_TASK, '+10 lượt', 'Chia sẻ'),
];

const quest = (id: string, kind: string, platform: string, title: string, max = 1) => ({
  id, kind, platform, title, url: kind === 'SOCIAL' || kind === 'ZALO_OA' ? 'https://zalo.me/tubutree' : null, reward: 1, period: 'ONCE', max,
  verify: kind === 'SHARE_WIN' ? 'share' : kind === 'INVITE' ? 'invite' : 'link', done: 0, openedAt: null, waitMs: null,
});
/** Đúng bộ nhiệm vụ mẫu của một mùa mới (DEFAULT_QUESTS ở apps/api). */
const QUESTS = [
  quest('q1', 'ZALO_OA', 'zalo', 'Quan tâm Zalo OA Tubu Tree'),
  quest('q2', 'SOCIAL', 'facebook', 'Theo dõi Fanpage Facebook Tubu Tree'),
  quest('q3', 'SOCIAL', 'tiktok', 'Theo dõi TikTok Tubu Tree'),
  quest('q4', 'SOCIAL', 'youtube', SUBSCRIBE),
  quest('q5', 'SOCIAL', 'instagram', 'Theo dõi Instagram Tubu Tree'),
  quest('q6', 'SHARE_WIN', 'other', 'Chia sẻ thẻ trúng thưởng'),
  quest('q7', 'INVITE', 'other', 'Mời bạn mới vào quay cùng', 3),
];

export function mockMissions(api: MockApi): void {
  const s = wheelState(3, 0);
  const state = { ...s, me: { ...s.me, groups: [{ title: 'Nhiệm vụ', collapsed: false, items: MISSIONS }] } };
  api.get('/event-wheel/active', { slug: 'christmas-2026' });
  api.get('/event-wheel/events/christmas-2026', state);
  api.post('/event-wheel/events/christmas-2026/enter', state);
  api.get('/event-quests/christmas-2026', {
    enabled: true, open: true, dailyBonusCap: 3, quests: QUESTS,
    quiz: { enabled: false, perDay: 0, passScore: 0, tickets: 0 },
    game: { enabled: false, seconds: 0, passScore: 0, tickets: 0 },
    me: { usedToday: 0, roomToday: 3, quizToday: null, gameWonToday: false },
  });
}

export async function expectMissionsWithinTwoLines(page: Page): Promise<void> {
  const cut = await expectRowsWithinTwoLines(page, 'Nhiệm vụ', MISSIONS.length);
  expect(cut.some((text) => text.includes(LONG_SHOP)), 'phép đo phải nhận ra tên bị cắt thật').toBe(true);
  await expectRowsWithinTwoLines(page, 'Thêm lượt quay', QUESTS.length);
}

/** Đếm dòng chữ thấy được của từng nhiệm vụ, không tính chữ trên nút. Hai đoạn chữ là cùng dòng khi tâm của chúng lệch nhau chưa tới nửa chiều cao. */
async function expectRowsWithinTwoLines(page: Page, region: string, count: number): Promise<string[]> {
  const box = page.getByRole('region', { name: region, exact: true });
  await box.getByRole('button', { name: /^Xem thêm/ }).click({ timeout: 60_000 });
  await expect(box.getByRole('listitem')).toHaveCount(count);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const rows = await box.getByRole('listitem').evaluateAll((items) =>
    items.map((li) => {
      const row = li.firstElementChild!;
      const rects: DOMRect[] = [];
      let cut = false;
      const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const own = n.parentElement!;
        if (own.closest('button')) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const clips = getComputedStyle(own).overflow !== 'visible';
        const bottom = clips ? own.getBoundingClientRect().bottom : Infinity;
        // So bề rộng lẻ: scrollWidth và clientWidth làm tròn khác chiều nhau nên WebKit báo tràn 1px cả khi chữ vừa khít.
        if (clips && (range.getBoundingClientRect().width > own.getBoundingClientRect().width + 0.1 || own.scrollHeight > own.clientHeight + 1)) cut = true;
        rects.push(...Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.top + r.height / 2 < bottom));
      }
      const lines: number[] = [];
      for (const r of rects.sort((a, b) => a.top - b.top)) {
        const mid = r.top + r.height / 2;
        if (!lines.some((m) => Math.abs(m - mid) < r.height / 2)) lines.push(mid);
      }
      return { text: row.textContent ?? '', lines: lines.length, cut };
    }),
  );
  expect(rows.filter((r) => r.lines > 2), `${region}: dòng cao quá hai dòng chữ`).toEqual([]);
  expect(rows.filter((r) => r.cut && !MAY_CUT.some((name) => r.text.includes(name))), `${region}: tên hoặc dòng phụ bị cắt`).toEqual([]);
  return rows.filter((r) => r.cut).map((r) => r.text);
}

/** Kéo chuột và bấm đúp trên chữ mã phải chọn, chép được mã mà không kích "Dùng ngay"; bấm cuống phiếu ngay sau đó vẫn kích. */
export async function expectCodeCopyable(page: Page): Promise<void> {
  const ticket = page.locator('[data-redemption] [role="group"]').first();
  const code = ticket.getByTestId('voucher-code');
  await code.waitFor({ timeout: 60_000 });
  await code.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const text = (await code.textContent())!.trim();
  let used = 0;
  let copied = '';
  await page.exposeFunction('noteUse', () => { used += 1; });
  await page.exposeFunction('noteCopy', (value: string) => { copied = value; });
  await page.evaluate(() => {
    const w = window as unknown as { noteUse: () => void; noteCopy: (value: string) => void };
    document.addEventListener('click', (e) => { if ((e.target as Element).closest('[data-redemption] button')) w.noteUse(); }, true);
    document.addEventListener('copy', () => w.noteCopy(String(getSelection())));
  });
  const selected = () => page.evaluate(() => String(getSelection()).trim());

  const box = (await code.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y, { steps: 4 });
  await page.mouse.move(box.x + box.width - 1, y, { steps: 4 });
  await page.mouse.up();
  expect(await selected(), 'kéo chuột qua mã').toBe(text);
  await page.keyboard.press('ControlOrMeta+C');
  await expect.poll(() => copied.trim(), { message: 'chữ đã chép' }).toBe(text);

  await page.evaluate(() => getSelection()?.removeAllRanges());
  await page.mouse.dblclick(box.x + box.width / 2, y);
  // Bấm đúp chọn một từ, mã có dấu gạch ("FS-AN123") thì chỉ được một phần.
  const word = await selected();
  expect(word, 'bấm đúp trên mã').not.toBe('');
  expect(text, 'bấm đúp trên mã').toContain(word);
  expect(used, 'chọn mã không được kích Dùng ngay').toBe(0);

  const card = (await ticket.boundingBox())!;
  await page.mouse.click(card.x + card.width * 0.08, card.y + card.height / 2);
  await expect.poll(() => used, { message: 'bấm cuống phiếu vẫn là Dùng ngay' }).toBe(1);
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
