import { mkdirSync } from 'fs';
import type { Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { OUT, shot } from './chup-dang-nhap';

const PK = 'https://content.pancake.vn/mau';
const RAW: [string, string, string, string | null, string | null][] = [
  ['Nước giặt cho bé Pineboo 2,1L', 'PHYSICAL_GIFT', 'Pineboo/2,1L', `${PK}/a.webp`, 'a'],
  ['Nước giặt cho bé Pineboo 500ml', 'PHYSICAL_GIFT', 'Pineboo/500ml', `${PK}/b.webp`, 'b'],
  ['Xịt thơm hương Xuân Fuwa3e 300ml', 'PHYSICAL_GIFT', 'Xịt thơm/Fuwa3e', `${PK}/c.webp`, 'c'],
  ['Dầu gội Fuselab 500g, Hoa cam', 'PHYSICAL_GIFT', 'Dầu gội/Fuselab', `${PK}/d.webp`, 'd'],
  ['Dầu gội thảo dược PƠ LANG 300g', 'PHYSICAL_GIFT', 'Dầu gội/Pơ Lang', `${PK}/e.webp`, 'e'],
  ['2.000 Điểm Xanh', 'POINTS', '', null, null],
  ['500 Điểm Xanh', 'POINTS', '', null, null],
  ['Chúc may mắn lần sau', 'NONE', '', null, null],
];
const step = (Math.PI * 2) / RAW.length;
const at = (i: number) => `${(98 * Math.sin(i * step)).toFixed(2)} ${(-98 * Math.cos(i * step)).toFixed(2)}`;
const prizes = RAW.map(([label, type, shortLabel, imageUrl, slug], i) => ({
  id: `p${i}`, label, type, shortLabel: shortLabel || null, imageUrl, slug, text: label.slice(0, 14),
  d: `M0 0L${at(i)}A98 98 0 0 1 ${at(i + 1)}Z`, angle: ((i + 0.5) * 360) / RAW.length, fill: ['#9b1c1c', '#7a5608', '#7c2d12'][i % 3],
}));
const f = (code: string, title: string, over: object = {}) => ({ code, title, url: 'https://shopee.vn/x', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null, ...over });
const got = { kind: 'done', label: 'Đã nhận', waitMs: 0 };
const groups = [
  { title: 'Shopee · Ưu tiên', collapsed: false, items: [f('FOLLOW_SHOPEE_TUBUTREE', 'Follow Shopee Tubu Tree', got), f('FOLLOW_SHOPEE_FUWA3E_TQ', 'Follow Shopee Fuwa3e Official (Toàn Quốc)', { kind: 'claim', label: 'Nhận +1 lượt', waitMs: 0 })] },
  { title: 'TikTok', collapsed: false, items: [f('FOLLOW_TIKTOK_TUBUTREE', 'Follow TikTok Tubu Tree'), f('FOLLOW_TIKTOK_FUWA3E', 'Follow TikTok Fuwa3e')] },
  { title: 'Facebook, Zalo, YouTube', collapsed: false, items: [f('FOLLOW_FACEBOOK_TUBUTREE', 'Follow Fanpage Facebook Tubu Tree'), f('FOLLOW_YOUTUBE_TUBUTREE', 'Subscribe YouTube Tubu Tree')] },
  { title: 'Trên Tubu Tree', collapsed: false, items: [f('DAILY_CHECKIN', 'Điểm danh mỗi ngày', { url: null, kind: 'go', label: 'Điểm danh', to: 'checkin', sub: '+1 lượt · đã nhận 2 lần' })] },
  { title: 'Xem thêm kênh khác', collapsed: true, items: [f('FOLLOW_LAZADA_TUBUTREE', 'Follow Lazada Tubu Tree'), f('FOLLOW_INSTAGRAM_TUBUTREE', 'Follow Instagram Tubu Tree')] },
];
const bag = [{ id: 'c1', label: RAW[1]![0], status: 'IN_CART', expiresAt: '2027-01-05T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận', imageUrl: `${PK}/b.webp` }];
const state = (tickets: number, spins: number, gifts: object[] = [], allDone = false) => ({
  welcomeText: '',
  event: {
    slug: 'tet-xanh-2027', title: 'Tết Xanh', themeKey: 'tet-am', color: null, hero: '#9b1c1c', accent: '#7a5608', bannerImage: null, startsAt: '2026-12-28T02:00:00.000Z', endsAt: '2027-02-08T16:59:00.000Z',
    dailyCheckin: true, rules: ['Mỗi tài khoản Zalo nhận tối đa 1 quà hiện vật.'], freeshipThresholdVnd: 199_000, giftClaimExpireDays: 7, welcomeTickets: 3, open: true,
  },
  prizes,
  milestones: [{ at: 3, name: 'Rương Bạc', labels: [], opened: false }, { at: 5, name: 'Rương Vàng', labels: [], opened: false }],
  me: { tickets, spins, gifts, groups: allDone ? groups.map((g) => ({ ...g, items: g.items.map((m) => ({ ...m, ...got })) })) : groups },
});

const BASE = '/event-wheel/events/tet-xanh-2027';
const spinButton = (page: Page) => page.getByRole('button', { name: /QUAY NGAY/ });

function serve(api: MockApi, s: object): void {
  api.get('/event-wheel/active', { slug: 'tet-xanh-2027' });
  api.get(BASE, s);
  api.post(`${BASE}/enter`, s);
}

async function openWithTickets(page: Page, api: MockApi, url: string): Promise<void> {
  serve(api, state(3, 0));
  await page.goto(url);
  await spinButton(page).waitFor({ timeout: 90_000 });
}

/** Mỗi trạng thái là một ca riêng: ca này đỏ thì ảnh các ca kia vẫn còn. */
export const WHEEL_SHOTS: Record<string, (page: Page, api: MockApi, app: 'web' | 'mini', url: string) => Promise<void>> = {
  'con-luot': async (page, api, app, url) => {
    await openWithTickets(page, api, url);
    await shot(page, app, 'quay-1-con-luot');
  },
  'trung-qua': async (page, api, app, url) => {
    await openWithTickets(page, api, url);
    const after = state(2, 1, bag);
    api.post(`${BASE}/spin`, {
      result: { id: 's1', prizeId: 'p1', label: RAW[1]![0], type: 'PHYSICAL_GIFT', line: 'Quà đã nằm trong giỏ. Quà giao cùng đơn với giá 0đ.' },
      state: after,
    });
    serve(api, after);
    await spinButton(page).click();
    await page.getByRole('dialog').first().waitFor({ timeout: 25_000 }).catch(() => {});
    await page.waitForTimeout(3000);
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: `${OUT}/${app}-quay-2-trung-qua-${page.viewportSize()!.width}-dau.jpg`, type: 'jpeg', quality: 75 });
  },
  'het-nhiem-vu': async (page, api, app, url) => {
    serve(api, state(0, 3, bag, true));
    await page.goto(url);
    await page.getByText('Túi quà của tôi').first().waitFor({ timeout: 60_000 });
    await shot(page, app, 'quay-3-het-nhiem-vu');
  },
  'nhan-luot': async (page, api, app, url) => {
    await openWithTickets(page, api, url);
    const s = state(4, 0);
    const missions = groups.map((g) => ({ ...g, items: g.items.map((m) => (m.code === 'FOLLOW_SHOPEE_FUWA3E_TQ' ? { ...m, ...got } : m)) }));
    const after = { ...s, me: { ...s.me, groups: missions } };
    api.post('/event-wheel/missions/:code/claim', after);
    serve(api, after);
    await page.getByRole('button', { name: /Nhận .*lượt/ }).first().click();
    await page.waitForTimeout(1500);
    await shot(page, app, 'quay-4-vua-nhan-luot');
  },
};
