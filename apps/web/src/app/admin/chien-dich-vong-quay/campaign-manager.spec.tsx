// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CampaignManager, sumBasis, type Overview } from './campaign-manager';
import { click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const DATA: Overview = {
  event: { id: 'e1', title: 'Giáng Sinh', isActive: true, freeshipThresholdVnd: 199000 },
  rates: [
    { id: 'a', label: '50 Điểm Xanh', ratePct: 60, setPct: 54, inPool: true, editable: true, soldOut: false, spins: 12 },
    { id: 'b', label: '100 Điểm Xanh', ratePct: 40, setPct: 36, inPool: true, editable: true, soldOut: false, spins: 8 },
    // Đã đặt 0% lần trước: vẫn phải hiện và gửi lại, máy chủ đòi đủ mọi giải đang bật.
    { id: 'c', label: 'Túi vải', ratePct: 0, setPct: 0, inPool: false, editable: true, soldOut: false, spins: 0 },
    // Hết suất: không trúng được nữa (ratePct 0) nhưng giữ phần đã đặt, Lưu lại không xoá về 0.
    { id: 'd', label: 'Bình nước', ratePct: 0, setPct: 10, inPool: false, editable: true, soldOut: true, spins: 3 },
    { id: 'off', label: 'Giải đã tắt', ratePct: 0, setPct: 0, inPool: false, editable: false, soldOut: false, spins: 0 },
  ],
  missions: [
    { code: 'FOLLOW_X', title: 'Follow Shopee', ticketsReward: 1, isActive: true, kind: 'follow', users: 5, times: 5 },
    { code: 'FOLLOW_Y', title: 'Follow TikTok', ticketsReward: 1, isActive: true, kind: 'follow', users: 2, times: 2 },
    { code: 'ORDER_199K', title: 'Đơn từ 199k', ticketsReward: 2, isActive: false, kind: 'app', users: 0, times: 0 },
  ],
  stats: { spins: 20, players: 9, daily: [{ day: '2026-12-17', spins: 20 }], giftOrders: 4, giftOrdersOverThreshold: 3, upsellRate: 0.75 },
  ratesByTier: false,
};

const mount = (extra: Record<string, { status?: number; body: unknown } | ((i?: RequestInit) => { body: unknown })> = {}) => {
  const m = mockFetch({
    '/events/e1/campaign': extra['/campaign'] ?? { body: DATA },
    '/events/e1/rates': extra['/rates'] ?? { body: DATA },
    '/events/e1/missions-active': extra['/missions-active'] ?? { body: DATA },
    '/admin/event-wheel/events': { body: [{ id: 'e1', title: 'Giáng Sinh', isActive: true }] },
  });
  vi.stubGlobal('fetch', m.fn);
  const r = render(<CampaignManager />);
  mounted.push(r);
  return { r, m };
};
const btn = (r: Rendered, text: string) => Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement;
const put = (m: { calls: { url: string; init?: RequestInit }[] }, part: string) => m.calls.find((c) => c.url.includes(part) && c.init?.method === 'PUT');

describe('sumBasis', () => {
  it('cộng theo 0,01% nên 33,33+33,33+33,34 = 10.000, ô trống tính 0', () => {
    expect(sumBasis({ a: '33.33', b: '33.33', c: '33.34' })).toBe(10_000);
    expect(sumBasis({ a: '', b: 'x', c: '50' })).toBe(5_000);
  });
});

describe('CampaignManager', () => {
  it('hiện thống kê: lượt quay, người chơi, tỉ lệ nâng đơn', async () => {
    const { r } = mount();
    await flush();
    const text = r.container.textContent ?? '';
    expect(text).toContain('Lượt quay');
    expect(text).toContain('Nâng đơn từ 199.000đ');
    expect(text).toContain('75%');
    expect(text).toContain('3/4 đơn');
  });

  it('lưu tỉ lệ bị khoá khi tổng khác 100, mở khi đủ 100 và gửi đúng body', async () => {
    const { r, m } = mount();
    await flush();
    expect(btn(r, 'Lưu tỉ lệ').disabled).toBe(false);
    typeInto(r.container.querySelector('#rate-a'), '50');
    await flush();
    expect(btn(r, 'Lưu tỉ lệ').disabled).toBe(true);
    expect(r.container.textContent).toContain('Tổng: 96% (cần 100%)');
    typeInto(r.container.querySelector('#rate-a'), '55.5');
    typeInto(r.container.querySelector('#rate-b'), '34.5');
    await flush();
    click(btn(r, 'Lưu tỉ lệ'));
    await flush();
    expect(JSON.parse(String(put(m, '/rates')?.init?.body))).toEqual({
      rates: [{ id: 'a', ratePct: 55.5 }, { id: 'b', ratePct: 34.5 }, { id: 'c', ratePct: 0 }, { id: 'd', ratePct: 10 }],
    });
    expect(r.container.textContent).toContain('Đã lưu tỉ lệ trúng.');
  });

  it('sự kiện chia tỉ lệ theo hạng khách: không có ô nhập % hay nút Lưu tỉ lệ, chỉ dẫn sang trang Sự kiện quay quà', async () => {
    const { r } = mount({ '/campaign': { body: { ...DATA, ratesByTier: true } } });
    await flush();
    expect(r.container.querySelector('[id^="rate-"]')).toBeNull();
    expect(btn(r, 'Lưu tỉ lệ')).toBeUndefined();
    const sec = r.container.querySelector('[aria-labelledby="cm-rates"]')!;
    expect(sec.textContent).toContain('theo hạng khách');
    expect(sec.querySelector<HTMLAnchorElement>('a[href="/admin/su-kien-quay-qua"]')).not.toBeNull();
  });

  it('giải 0% và giải hết suất vẫn có ô nhập (lưu lại không bị 400); giải đã tắt thì không; hết suất có nhãn', async () => {
    const { r } = mount();
    await flush();
    expect(r.container.querySelector('#rate-c')).not.toBeNull();
    expect(r.container.querySelector('#rate-d')).not.toBeNull();
    expect(r.container.querySelector('#rate-off')).toBeNull();
    expect(r.container.querySelector('label[for="rate-d"]')?.textContent).toContain('Hết suất');
  });

  it('chỉ gửi nhiệm vụ đã đổi; Tắt hết áp cho đúng nhóm', async () => {
    const { r, m } = mount();
    await flush();
    expect(btn(r, 'Lưu nhiệm vụ').disabled).toBe(true);
    click(btn(r, 'Tắt hết'));
    await flush();
    click(btn(r, 'Lưu nhiệm vụ'));
    await flush();
    expect(JSON.parse(String(put(m, '/missions-active')?.init?.body))).toEqual({
      items: [{ code: 'FOLLOW_X', isActive: false }, { code: 'FOLLOW_Y', isActive: false }],
    });
  });

  it('lỗi từ máy chủ hiện ra, không báo đã lưu', async () => {
    const { r } = mount({ '/rates': { status: 400, body: { message: 'Tổng tỉ lệ phải đúng 100%' } } });
    await flush();
    click(btn(r, 'Lưu tỉ lệ'));
    await flush();
    expect(r.container.textContent).not.toContain('Đã lưu tỉ lệ trúng.');
    expect(r.container.querySelector('[role="status"]')?.textContent).toBeTruthy();
  });
});
