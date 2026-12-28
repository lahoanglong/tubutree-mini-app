// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../../../next.config.mjs';
import { click, flush, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), roi: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post, put: m.put, patch: m.patch } }));
vi.mock('@/lib/admin-client', () => ({ getPromoRoi: m.roi }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message }));

import { ApiError, NetworkError } from '@/lib/client-api';
import { CreateEvent } from './create-event';
import { WHEEL_TABS, WheelAdmin } from './wheel-admin';

const event = (id: string, title: string, isActive: boolean) => ({ id, slug: id, title, themeKey: 'tet', bannerImage: null, startsAt: '2026-12-21T17:00:00.000Z', endsAt: '2026-12-31T17:00:00.000Z', isActive, freeshipThresholdVnd: 199_000, giftClaimExpireDays: 7, maxPhysicalGiftsPerUser: 1, configJson: {} });
const OFF = { ...event('evtet0000001', 'Tết', false), themeKey: 'tet-am' };
const ON = { ...event('evnoel000001', 'Giáng Sinh', true), themeKey: 'christmas' };
const PRIZE = { id: 'p1', label: 'Ly tre', type: 'POINTS', sku: null, stock: null, couponCode: null, pointsAmount: 50, weight: 7, totalQuota: null, claimedCount: 0, isMilestoneReward: false, milestoneAt: null, sortOrder: 1, isActive: true };
const MISSIONS = [
  { code: 'FOLLOW_X', title: 'Theo dõi X', url: 'https://x.vn', targetCount: 1, ticketsReward: 1, maxCompletions: 1, sortOrder: 1, isActive: true },
  { code: 'ORDER_199K', title: 'Đơn từ 199k', url: null, targetCount: 1, ticketsReward: 2, maxCompletions: 3, sortOrder: 2, isActive: false },
];
const STATS = { spins: 80, players: 30, gifts: { REDEEMED: 2 }, giftOrders: 4, giftOrdersOverThreshold: 3, attachRate: 0.75, giftStock: [], bySource: [{ source: 'zalo', campaign: 'mau', spins: 9, players: 5, claims: 3, orders: 2 }] };
const CAMPAIGN = {
  rates: [{ id: 'p1', label: 'Ly tre', ratePct: 100, setPct: 100, inPool: true, editable: true, soldOut: false, spins: 1 }],
  missions: MISSIONS.map((x) => ({ ...x, kind: x.code.startsWith('FOLLOW_') ? 'follow' : 'app', users: 4, times: 4 })),
  stats: { daily: [{ day: '2026-12-25', spins: 80 }] },
  ratesByTier: false,
};
const QUESTS = {
  event: ON,
  settings: { dailyBonusCap: 5, unverifiedDailyCap: 2, quizEnabled: true, quizPerDay: 5, quizPassScore: 4, quizTickets: 1, gameEnabled: true, gameTickets: 1, gamePassScore: 20, gameSeconds: 30 },
  quests: [],
  stats: { ticketsTotal: 0, quiz: { attempts: 0, passed: 0, tickets: 0 }, game: { runs: 0, passed: 0, tickets: 0 } },
  overlapWarnings: [],
};
let events = [OFF, ON];
const api = async (url: string) => {
  if (url.endsWith('/events')) return events;
  if (url.endsWith('/stats')) return STATS;
  if (url.endsWith('/campaign')) return CAMPAIGN;
  if (url.includes('/history')) return { items: [], nextCursor: null };
  if (url.includes('/event-quests/')) return QUESTS;
  const id = url.split('/').at(-1);
  return { ...events.find((e) => e.id === id)!, prizes: [PRIZE], missions: MISSIONS };
};

let r: Rendered | null = null;
const open = async (search = '') => {
  window.history.replaceState(null, '', `/admin/su-kien-quay-qua${search}`);
  r = render(<WheelAdmin />);
  await flush();
  return r.container;
};
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text))!;
const tab = (root: ParentNode, label: string) => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === label)!;
const panel = (root: ParentNode) => root.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
const picker = (root: ParentNode) => root.querySelector<HTMLSelectElement>('select[aria-label="Chọn sự kiện"]')!;
const params = () => new URLSearchParams(window.location.search);
const go = async (root: ParentNode, label: string) => {
  click(tab(root, label));
  await flush();
};

beforeEach(() => {
  vi.clearAllMocks();
  events = [OFF, ON];
  window.sessionStorage.clear();
  m.get.mockImplementation(api);
  m.put.mockResolvedValue(CAMPAIGN);
  m.roi.mockResolvedValue({ generatedAt: '2026-12-26T03:00:00.000Z', events: [], window: null, wheel: null, shop: null, assumptions: { shipFeeVnd: 0, vndPerPoint: 1, shopFreeThresholdVnd: 0, marginPct: null } });
});
afterEach(() => {
  r?.unmount();
  r = null;
});

describe('một trang vòng quay', () => {
  it('mở ra có ngay sự kiện đang bật, tab Quà; đúng một ô chọn sự kiện ở mọi tab và mọi tab dùng cùng sự kiện', async () => {
    const root = await open();
    expect(picker(root).value).toBe(ON.id);
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['Quà', 'Tỉ lệ trúng', 'Nhiệm vụ', 'Lãi lỗ', 'Nhật ký']);
    expect(tab(root, 'Quà').getAttribute('aria-selected')).toBe('true');
    for (const label of ['Tỉ lệ trúng', 'Nhiệm vụ', 'Lãi lỗ', 'Nhật ký']) await go(root, label);
    expect(root.querySelectorAll('select[aria-label="Chọn sự kiện"]')).toHaveLength(1);
    for (const url of [`/admin/event-wheel/events/${ON.id}/campaign`, `/admin/event-quests/events/${ON.id}`, `/admin/event-wheel/events/${ON.id}/history`]) expect(m.get).toHaveBeenCalledWith(url);
    expect(m.roi).toHaveBeenCalledWith(ON.id, null);
    expect(m.get.mock.calls.filter(([u]) => u === '/admin/event-wheel/events')).toHaveLength(1);
  });

  it('chỉ tải tab đang xem', async () => {
    await open('?tab=ti-le');
    expect(m.get).toHaveBeenCalledWith(`/admin/event-wheel/events/${ON.id}/campaign`);
    expect(m.get).not.toHaveBeenCalledWith(`/admin/event-wheel/events/${ON.id}/history`);
    expect(m.roi).not.toHaveBeenCalled();
  });

  it('sự kiện và tab nằm trên URL: tải lại đúng chỗ; tab lạ về Quà, sự kiện lạ về sự kiện đang bật', async () => {
    const root = await open(`?tab=nhiem-vu&su-kien=${OFF.id}`);
    expect(picker(root).value).toBe(OFF.id);
    expect(tab(root, 'Nhiệm vụ').getAttribute('aria-selected')).toBe('true');
    await go(root, 'Nhật ký');
    expect(params().get('tab')).toBe('nhat-ky');
    selectValue(picker(root), ON.id);
    await flush();
    expect(params().get('su-kien')).toBe(ON.id);
    expect(m.get).toHaveBeenCalledWith(`/admin/event-wheel/events/${ON.id}/history`);
    r!.unmount();
    const again = await open('?tab=la&su-kien=khong-co');
    expect(tab(again, 'Quà').getAttribute('aria-selected')).toBe('true');
    expect(picker(again).value).toBe(ON.id);
  });

  it('ba link cũ chuyển hướng tới tab có thật; link không kèm sự kiện thì mở lại sự kiện vừa chọn', async () => {
    const list = await nextConfig.redirects!();
    const keys = WHEEL_TABS.map((t) => t.key as string);
    for (const [source, key] of [['/admin/su-kien-quay-qua/nhiem-vu', 'nhiem-vu'], ['/admin/chien-dich-vong-quay', 'ti-le'], ['/admin/hieu-qua-khuyen-mai', 'lai-lo']] as const) {
      expect(list).toContainEqual({ source, destination: `/admin/su-kien-quay-qua?tab=${key}`, permanent: false });
      expect(keys).toContain(key);
    }
    selectValue(picker(await open()), OFF.id);
    await flush();
    r!.unmount();
    expect(picker(await open('?tab=ti-le')).value).toBe(OFF.id);
  });

  it('chữ gõ dở còn nguyên khi sang tab khác rồi quay lại', async () => {
    const root = await open('?tab=ti-le');
    typeInto(root.querySelector('#rate-p1'), '40');
    await go(root, 'Quà');
    await go(root, 'Tỉ lệ trúng');
    expect(root.querySelector<HTMLInputElement>('#rate-p1')!.value).toBe('40');
  });

  it('lưu ở một tab thì tab kia tải lại: ô Trọng số cũ không ghi đè tỉ lệ vừa đổi', async () => {
    const root = await open();
    expect(root.querySelector<HTMLInputElement>('[data-prize] [name=weight]')!.value).toBe('7');
    await go(root, 'Tỉ lệ trúng');
    m.get.mockImplementation(async (u: string) => (u.endsWith(`/events/${ON.id}`) ? { ...ON, prizes: [{ ...PRIZE, weight: 10_000 }], missions: MISSIONS } : api(u)));
    click(button(panel(root), 'Lưu tỉ lệ'));
    await flush();
    expect(panel(root).textContent).toContain('Đã lưu tỉ lệ trúng.');
    await go(root, 'Quà');
    expect(root.querySelector<HTMLInputElement>('[data-prize] [name=weight]')!.value).toBe('10000');
  });

  it.each([
    ['hết giờ chờ (có thể máy chủ đã ghi): tab Quà đọc lại', new NetworkError(true), '10000'],
    ['máy chủ từ chối 400: tab Quà giữ nguyên', new ApiError('Tổng phải đúng 100%', 400), '7'],
  ])('lưu tỉ lệ hỏng vì %s', async (_, error, weight) => {
    const root = await open();
    await go(root, 'Tỉ lệ trúng');
    m.get.mockImplementation(async (u: string) => (u.endsWith(`/events/${ON.id}`) ? { ...ON, prizes: [{ ...PRIZE, weight: 10_000 }], missions: MISSIONS } : api(u)));
    m.put.mockRejectedValue(error);
    click(button(panel(root), 'Lưu tỉ lệ'));
    await flush();
    expect(panel(root).querySelector('[role=status]')!.textContent).toBe(error.message);
    await go(root, 'Quà');
    expect(root.querySelector<HTMLInputElement>('[data-prize] [name=weight]')!.value).toBe(weight);
  });

  it('đang lưu thì khoá ô chọn sự kiện và mọi ô nhập, xong thì mở lại và lỗi vẫn hiện', async () => {
    const root = await open();
    await go(root, 'Tỉ lệ trúng');
    let fail!: (e: Error) => void;
    m.put.mockImplementation(() => new Promise((_, no) => (fail = no)));
    click(button(panel(root), 'Lưu tỉ lệ'));
    await flush();
    await go(root, 'Quà');
    for (const el of [picker(root), button(root, 'Tạo sự kiện'), root.querySelector('[data-prize] [name=label]')!, button(panel(root), 'Lưu giải')]) expect(el.matches(':disabled')).toBe(true);
    await act(async () => fail(new ApiError('Tổng phải đúng 100%', 400)));
    await flush();
    expect(picker(root).matches(':disabled')).toBe(false);
    await go(root, 'Tỉ lệ trúng');
    expect(panel(root).textContent).toContain('Tổng phải đúng 100%');
  });

  it('không tải được danh sách sự kiện: báo lỗi có nút Thử lại, không im', async () => {
    m.get.mockRejectedValueOnce(new Error('mất mạng'));
    const root = await open();
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('mất mạng');
    click(button(root, 'Thử lại'));
    await flush();
    expect(picker(root).value).toBe(ON.id);
  });
});

describe('tạo sự kiện: một nút, một biểu mẫu', () => {
  const start = async (from?: string) => {
    const root = await open();
    click(button(root, 'Tạo sự kiện'));
    await flush();
    const form = root.querySelector('form')!;
    if (from !== undefined) selectValue(form.querySelector('[name=from]'), from);
    await flush();
    return { root, form };
  };
  const created = event('evmoi0000001', 'Mới', false);
  const send = async (form: Element) => {
    click(button(form, 'Tạo'));
    await flush();
  };

  it('bộ Giáng sinh Xanh: không hỏi gì thêm, mở sự kiện vừa có và báo cảnh báo kho', async () => {
    const { root, form } = await start('xmas-2026');
    expect(form.querySelector('[name=title]')).toBeNull();
    m.post.mockImplementation(async () => {
      events = [created, OFF, ON];
      return { event: { id: created.id }, created: true, warnings: ['Nước rửa chén 100ml: kho còn 40, cần 100 suất.'] };
    });
    await send(form);
    expect(m.post).toHaveBeenCalledWith('/admin/event-wheel/presets/xmas-2026');
    expect(root.textContent).toContain('kho còn 40');
    expect(picker(root).value).toBe(created.id);
  });

  it('mẫu Giáng Sinh 2026 gọi seed-christmas', async () => {
    const { form } = await start('christmas-2026');
    m.post.mockImplementation(async () => {
      events = [created, OFF, ON];
      return created;
    });
    await send(form);
    expect(m.post).toHaveBeenCalledWith('/admin/event-wheel/seed-christmas');
  });

  it.each([
    ['', '/admin/event-wheel/events', 'christmas'],
    ['clone', `/admin/event-wheel/events/${ON.id}/clone`, 'christmas'],
  ])('từ "%s" gửi đủ tên, đường dẫn, mùa, ngày', async (from, url, themeKey) => {
    const { form } = await start(from);
    for (const [k, v] of [['title', 'Mới'], ['slug', 'moi'], ['startsAt', '2027-01-20T00:00'], ['endsAt', '2027-02-10T00:00']] as const) typeInto(form.querySelector(`[name=${k}]`), v);
    m.post.mockResolvedValue(created);
    await send(form);
    expect(m.post).toHaveBeenCalledWith(url, { title: 'Mới', slug: 'moi', themeKey, startsAt: new Date('2027-01-20T00:00').toISOString(), endsAt: new Date('2027-02-10T00:00').toISOString() });
  });

  it('đổi sự kiện khi biểu mẫu nhân bản đang mở: nhân bản đúng sự kiện đang ghi trên màn, chữ đã gõ còn nguyên', async () => {
    const { root, form } = await start('clone');
    for (const [k, v] of [['title', 'Mới'], ['slug', 'moi'], ['startsAt', '2027-01-20T00:00'], ['endsAt', '2027-02-10T00:00']] as const) typeInto(form.querySelector(`[name=${k}]`), v);
    selectValue(picker(root), OFF.id);
    await flush();
    expect(form.querySelector<HTMLSelectElement>('[name=from]')!.selectedOptions[0]!.textContent).toBe('Nhân bản “Tết”');
    m.post.mockResolvedValue(created);
    await send(form);
    expect(m.post).toHaveBeenCalledWith(`/admin/event-wheel/events/${OFF.id}/clone`, expect.objectContaining({ title: 'Mới', themeKey: 'tet-am' }));
  });

  it.each([['tet', 'tet-am'], ['christmas', 'tet-am'], ['tet-am', 'christmas']])('sự kiện gốc đổi mùa từ "%s" sang "%s" lúc biểu mẫu nhân bản đang mở: ô Mùa theo mùa mới', (before, after) => {
    let reload!: (themeKey: string) => void;
    function Host() {
      const [themeKey, set] = useState(before);
      reload = set;
      return <CreateEvent current={{ ...OFF, themeKey }} onCreated={() => undefined} />;
    }
    const r = render(<Host />);
    selectValue(r.container.querySelector('[name=from]'), 'clone');
    expect(r.container.querySelector<HTMLSelectElement>('[name=themeKey]')!.value).toBe(before);
    act(() => reload(after));
    expect(r.container.querySelector<HTMLSelectElement>('[name=themeKey]')!.value).toBe(after);
    r.unmount();
  });

  it('tạo xong mà tải lại danh sách hỏng: không để màn sự kiện cũ mở kèm câu "Đã tạo"; Thử lại thì mở sự kiện mới', async () => {
    const { root, form } = await start('christmas-2026');
    m.post.mockImplementation(async () => {
      events = [created, OFF, ON];
      return created;
    });
    m.get.mockRejectedValueOnce(new Error('mất mạng'));
    await send(form);
    expect(root.querySelector('[role="tabpanel"]')).toBeNull();
    click(button(root, 'Thử lại'));
    await flush();
    expect(picker(root).value).toBe(created.id);
  });

  it('danh sách đọc trước khi tạo về muộn: không đè danh sách mới', async () => {
    const root = await open();
    let late!: (rows: unknown) => void;
    m.get.mockImplementation((u: string) => (u.endsWith('/events') ? new Promise((ok) => (late = ok)) : api(u)));
    click(button(root.querySelector('[data-prize=p1]')!, 'Lưu giải'));
    await flush();
    m.get.mockImplementation(api);
    click(button(root, 'Tạo sự kiện'));
    await flush();
    const form = root.querySelector('form')!;
    selectValue(form.querySelector('[name=from]'), 'christmas-2026');
    m.post.mockImplementation(async () => {
      events = [created, OFF, ON];
      return created;
    });
    await send(form);
    await act(async () => late([OFF, ON]));
    await flush();
    expect(picker(root).value).toBe(created.id);
  });

  it('đang ở tab khác: tạo xong về tab Quà của sự kiện mới', async () => {
    const root = await open('?tab=nhat-ky');
    click(button(root, 'Tạo sự kiện'));
    await flush();
    const form = root.querySelector('form')!;
    selectValue(form.querySelector('[name=from]'), 'christmas-2026');
    m.post.mockImplementation(async () => {
      events = [created, OFF, ON];
      return created;
    });
    await send(form);
    expect(tab(root, 'Quà').getAttribute('aria-selected')).toBe('true');
    expect(m.get).toHaveBeenCalledWith(`/admin/event-wheel/events/${created.id}`);
  });

  it('tạo hỏng: báo lỗi, biểu mẫu còn nguyên', async () => {
    const { root, form } = await start('christmas-2026');
    m.post.mockRejectedValue(new Error('trùng đường dẫn'));
    await send(form);
    expect(root.querySelector('form [role="alert"]')!.textContent).toBe('trùng đường dẫn');
  });

  it('chưa có sự kiện nào: mở sẵn biểu mẫu tạo, không vẽ tab', async () => {
    events = [];
    const root = await open();
    expect(root.querySelector('form [name=from]')).not.toBeNull();
    expect(root.querySelector('[role="tab"]')).toBeNull();
  });
});

describe('tab Nhiệm vụ', () => {
  const row = (root: ParentNode, code: string) => root.querySelector<HTMLElement>(`[data-mission="${code}"]`)!;

  it('bật tắt nhiều nhiệm vụ rồi lưu một lần: chỉ gửi nhiệm vụ đã đổi', async () => {
    const root = await open('?tab=nhiem-vu');
    expect(button(root, 'Lưu nhiệm vụ').disabled).toBe(true);
    click(button(root, 'Tắt hết'));
    await flush();
    click(button(root, 'Lưu nhiệm vụ (1)'));
    await flush();
    expect(m.put).toHaveBeenCalledWith(`/admin/event-wheel/events/${ON.id}/missions-active`, { items: [{ code: 'FOLLOW_X', isActive: false }] });
  });

  it('sửa một nhiệm vụ: gửi đủ trường và đúng ô bật tắt đang thấy; lựa chọn chưa lưu ở nhiệm vụ khác còn nguyên', async () => {
    const root = await open('?tab=nhiem-vu');
    click(row(root, 'FOLLOW_X').querySelector('input[type=checkbox]'));
    const other = row(root, 'ORDER_199K');
    click(other.querySelector('input[type=checkbox]'));
    typeInto(other.querySelector('[name=ticketsReward]'), '3');
    click(button(other, 'Lưu'));
    await flush();
    expect(m.put).toHaveBeenCalledWith(`/admin/event-wheel/events/${ON.id}/missions`, { code: 'ORDER_199K', title: 'Đơn từ 199k', url: null, targetCount: 1, ticketsReward: 3, maxCompletions: 3, sortOrder: 2, isActive: true });
    expect(row(root, 'FOLLOW_X').querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
  });

  it('máy chủ không nhận số vừa gõ (nhiệm vụ kênh chỉ nhận một lần): lưu xong ô hiện số thật', async () => {
    const root = await open('?tab=nhiem-vu');
    const max = () => row(root, 'FOLLOW_X').querySelector<HTMLInputElement>('[name=maxCompletions]')!;
    typeInto(max(), '3');
    click(button(row(root, 'FOLLOW_X'), 'Lưu'));
    await flush();
    expect(max().value).toBe('1');
  });

  it('thêm nhanh "Bạn bè đặt đơn đầu"', async () => {
    const root = await open('?tab=nhiem-vu');
    await act(async () => click(button(root, '+ Thêm nhiệm vụ “Bạn bè đặt đơn đầu”')));
    await flush();
    expect(m.put).toHaveBeenCalledWith(`/admin/event-wheel/events/${ON.id}/missions`, expect.objectContaining({ code: 'FRIEND_FIRST_ORDER', ticketsReward: 2, maxCompletions: 5 }));
  });
});

describe('tab Lãi lỗ', () => {
  it('có đủ lượt quay, người tham gia, quà đã trúng, 14 ngày và bảng nguồn mời', async () => {
    const root = await open('?tab=lai-lo');
    const text = panel(root).textContent!;
    for (const s of ['Lượt quay', '80', 'Người tham gia', '30', 'Quà hiện vật đã trúng', '25/12']) expect(text).toContain(s);
    expect(root.querySelector('[data-testid=wheel-by-source]')!.textContent).toContain('zalo');
  });
});
