import { expect, type Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { wheelState } from './event-wheel-mocks';

const mission = (code: string, title: string, over: object = {}) => ({ code, title, url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null, ...over });
const own = (code: string, title: string, sub: string, label: string) => mission(code, title, { url: null, kind: 'go', sub, label });

const LONG_SHOP = 'Sokfarm Mật Hoa Dừa Trà Vinh';
const LONG_TASK = 'Chia sẻ vòng quay Giáng Sinh cho ba người bạn thân';
const SUBSCRIBE = 'Đăng ký kênh YouTube Tubu Tree';
/** Dài hơn cả cột chữ nên được cắt "…": hai tên admin có thể đặt, và một nhiệm vụ có sẵn của mùa mới (SUBSCRIBE). Các tên còn lại phải hiện đủ. */
const MAY_CUT = [LONG_SHOP, LONG_TASK, SUBSCRIBE];

const MISSIONS = [
  mission('FOLLOW_SHOPEE_TUBUTREE', 'Follow Shopee Tubu Tree'),
  mission('FOLLOW_FACEBOOK_TUBUTREE', 'Follow Fanpage Facebook Tubu Tree'),
  mission('FOLLOW_YOUTUBE_TUBUTREE', 'Subscribe YouTube Tubu Tree'),
  mission('FOLLOW_INSTAGRAM_TUBUTREE', 'Follow Instagram Tubu Tree', { sub: '+10 lượt' }),
  mission('FOLLOW_TIKTOK_FUWA3E_HCM', 'Follow TikTok Fuwa3e HCM'),
  mission('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps'),
  mission('FOLLOW_SHOPEE_SOKFARM_TV', `Follow Shopee ${LONG_SHOP}`, { sub: '+100 lượt' }),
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
  expect(cut, 'phép đo phải nhận ra tên bị cắt thật').toContain(LONG_SHOP);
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
      const cut: string[] = [];
      const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const own = n.parentElement!;
        if (own.closest('button')) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const clips = getComputedStyle(own).overflow !== 'visible';
        const bottom = clips ? own.getBoundingClientRect().bottom : Infinity;
        // So bề rộng lẻ: scrollWidth và clientWidth làm tròn khác chiều nhau nên WebKit báo tràn 1px cả khi chữ vừa khít.
        if (clips && (range.getBoundingClientRect().width > own.getBoundingClientRect().width + 0.1 || own.scrollHeight > own.clientHeight + 1)) cut.push(n.textContent ?? '');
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
  // LONG_SHOP và SUBSCRIBE: tên chiếm hết dòng đầu, số lượt xuống đứng cạnh dòng phụ nên dòng phụ có thể hết chỗ (SUBSCRIBE: chỉ ở máy 360). Phải rút tên mới hết.
  const narrow = page.viewportSize()!.width <= 360;
  const hintMayCut = (row: string, text: string) => row.includes(LONG_SHOP) || (narrow && row.includes(SUBSCRIBE) && text === 'Theo dõi YouTube');
  const unexpected = rows.flatMap((r) => r.cut.filter((text) => !MAY_CUT.includes(text) && !hintMayCut(r.text, text)));
  expect(unexpected, `${region}: tên hoặc dòng phụ bị cắt`).toEqual([]);
  return rows.flatMap((r) => r.cut);
}

/** Dạng mã máy chủ sinh cho quà miễn phí giao (rewardCouponCode ở apps/api): dài nhất trong các loại quà. */
const REAL_CODE = 'REWARD-FRESHIP-ABCDEFGH';
const NOW = new Date().toISOString();
const gift = (id: string, giftName: string, couponCode: string, couponEndAt: string | null) => ({
  id, giftId: id, giftKind: 'VOUCHER', giftName, pointsCost: 20_000, status: 'FULFILLED', code: null, claimExpiresAt: null, claimPoint: null, fulfilledAt: NOW,
  cancelledAt: null, cancelReason: null, refundedPoints: null, couponCode, couponEndAt, createdAt: NOW,
});

/** Giỏ trống để "Dùng ngay" chuyển thẳng sang danh sách món, không cần máy chủ duyệt mã. */
export function mockGifts(api: MockApi): void {
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200_000, itemCount: 0 });
  api.get('/me/loyalty/rewards/mine', [
    gift('g1', 'Miễn phí vận chuyển', REAL_CODE, new Date(Date.now() + 30 * 86_400_000).toISOString()),
    gift('g2', 'Giảm 50.000đ cho đơn từ 300.000đ', 'FS-AN123', null),
  ]);
}

/** Kéo chuột và bấm đúp trên chữ mã phải chọn, chép được mã mà không chạy "Dùng ngay". Đang bôi đen thì cú bấm kế tiếp vào phiếu chỉ bỏ chọn, cú sau mới dùng mã. */
export async function expectCodeCopyable(page: Page): Promise<void> {
  const ticket = page.locator('[data-redemption] [role="group"]').filter({ hasText: REAL_CODE });
  const code = ticket.getByTestId('voucher-code');
  await code.waitFor({ timeout: 60_000 });
  await code.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const url = page.url();
  let copied = '';
  await page.exposeFunction('noteCopy', (value: string) => { copied = value; });
  await page.evaluate(() => document.addEventListener('copy', () => (window as unknown as { noteCopy: (value: string) => void }).noteCopy(String(getSelection()))));
  const selected = () => page.evaluate(() => String(getSelection()).trim());

  const lines = await code.evaluate((el) => Array.from(el.getClientRects()).map((r) => ({ left: r.left, right: r.right, y: r.top + r.height / 2 })));
  const from = lines[0]!;
  const to = lines[lines.length - 1]!;
  const start = { x: from.left, y: from.y };
  const end = { x: to.right, y: to.y };
  const drag = async (a: typeof start, b: typeof start) => {
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    // Tay người giữ một nhịp rồi mới kéo: đủ lâu để hiệu ứng nhấn (nếu có) làm chữ xê dịch dưới con trỏ.
    await page.waitForTimeout(150);
    await page.mouse.move((a.x + b.x) / 2, b.y, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    return selected();
  };
  const sloppy: [string, typeof start, typeof start][] = [
    ['quá mép phải 2px', { ...start, x: start.x + 1 }, { ...end, x: end.x + 2 }],
    ['quá mép phải 12px', { ...start, x: start.x + 1 }, { ...end, x: end.x + 12 }],
    ['kéo ngược quá mép trái 8px', { ...end, x: end.x - 1 }, { ...start, x: start.x - 8 }],
    ['từ trước mã 5px tới sau mã 12px', { ...start, x: start.x - 5 }, { ...end, x: end.x + 12 }],
    ['từ trước mã 8px tới sau mã 12px', { ...start, x: start.x - 8 }, { ...end, x: end.x + 12 }],
  ];
  for (const [how, a, b] of sloppy) {
    const got = await drag(a, b);
    expect.soft(got, how).toContain(REAL_CODE);
    expect.soft(got, how).not.toContain('Dùng ngay');
    await page.waitForTimeout(300);
    expect(page.url(), `${how}: không được chạy Dùng ngay`).toBe(url);
  }
  // Trúng khe giữa hai đoạn chữ thì trình duyệt có thể không chọn được gì (bản cũ cũng vậy), nhưng một cú kéo dài không bao giờ là cú bấm.
  await drag({ ...start, x: start.x - 2 }, { ...end, x: end.x + 12 });
  await page.waitForTimeout(300);
  expect(page.url(), 'kéo từ trước mã 2px: không được chạy Dùng ngay').toBe(url);
  expect(await drag({ ...start, x: start.x + 1 }, { ...end, x: end.x - 1 }), 'kéo chuột qua mã').toBe(REAL_CODE);
  // iPhone giả lập không nhận phím chép (bản cũ cũng vậy): ở đó chỉ kiểm được chữ đang chọn, đúng thứ mà menu Sao chép của máy lấy.
  if (page.context().browser()?.browserType().name() === 'chromium') {
    await page.keyboard.press('ControlOrMeta+C');
    await expect.poll(() => copied.trim(), { message: 'chữ đã chép' }).toBe(REAL_CODE);
  }

  await page.evaluate(() => getSelection()?.removeAllRanges());
  await page.mouse.dblclick(from.left + 20, from.y);
  const word = await selected();
  expect(word, 'bấm đúp trên mã').not.toBe('');
  expect(REAL_CODE, 'bấm đúp trên mã').toContain(word);

  const card = (await ticket.boundingBox())!;
  const tapStub = () => page.mouse.click(card.x + card.width * 0.08, card.y + card.height / 2);
  await tapStub();
  await page.waitForTimeout(600);
  expect(page.url(), 'chọn mã rồi bấm ra ngoài không được chạy Dùng ngay').toBe(url);
  expect(await selected(), 'bấm ra ngoài thì bỏ chọn').toBe('');
  await tapStub();
  await expect.poll(() => page.url(), { message: 'bấm cuống phiếu là Dùng ngay' }).not.toBe(url);
}

/** Bấm cuống, tên quà, các mép đều chạy "Dùng ngay"; mọi điểm trên nút đều trúng nút và chữ mã không được chạm khung nút. */
export async function expectWholeTicketTappable(page: Page): Promise<void> {
  const tickets = page.locator('[data-redemption] [role="group"]');
  await expect(tickets).toHaveCount(2, { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const ticket of await tickets.all()) {
    await ticket.scrollIntoViewIfNeeded();
    const result = await ticket.evaluate((el) => {
      const b = el.querySelector('button')!.getBoundingClientRect();
      const spots: [string, number, number][] = [];
      for (let x = 0; x <= 8; x++) for (let y = 0; y <= 4; y++) spots.push([`nút ${x}/8 ${y}/4`, b.left + 2 + ((b.width - 4) * x) / 8, b.top + 2 + ((b.height - 4) * y) / 4]);
      const text = document.createRange();
      text.selectNodeContents(el.querySelector('[data-testid="voucher-code"]')!);
      return {
        missed: spots.filter(([, x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent !== 'Dùng ngay').map(([spot]) => spot),
        codeOnButton: Array.from(text.getClientRects()).some((c) => c.right > b.left && c.left < b.right && c.bottom > b.top && c.top < b.bottom),
      };
    });
    expect(result).toEqual({ missed: [], codeOnButton: false });
  }

  const url = page.url();
  const spots: [string, number, number][] = [['cuống', 0.08, 0.5], ['tên quà', 0.35, 0.2], ['mép trên', 0.5, 0.05], ['mép dưới', 0.6, 0.95], ['cạnh phải', 0.99, 0.5]];
  for (const [spot, x, y] of spots) {
    const ticket = tickets.filter({ hasText: REAL_CODE });
    await ticket.scrollIntoViewIfNeeded();
    const r = (await ticket.boundingBox())!;
    await page.mouse.click(r.x + r.width * x, r.y + r.height * y);
    await expect.poll(() => page.url(), { message: `bấm ${spot} phải là Dùng ngay` }).not.toBe(url);
    await page.goto(url);
    await expect(tickets).toHaveCount(2, { timeout: 60_000 });
  }
}
