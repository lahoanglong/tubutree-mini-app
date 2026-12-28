// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render as mount, typeInto, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), toDataURL: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post, put: m.put, patch: m.patch } }));
vi.mock('qrcode', () => ({ default: { toDataURL: m.toDataURL } }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message }));

import { EventWheelDesk } from './event-wheel-desk';
import { qrInviteLink, wheelInviteLinks } from './invite-links';

const EVENT = { id: 'e1', slug: 'xmas-2026', title: 'Vòng quay Giáng sinh Xanh 2026', themeKey: 'christmas', bannerImage: null, startsAt: '2026-12-21T17:00:00.000Z', endsAt: '2026-12-31T17:00:00.000Z', isActive: false, freeshipThresholdVnd: 199_000, giftClaimExpireDays: 7, maxPhysicalGiftsPerUser: 1, configJson: {} };
const desk = () => <EventWheelDesk eventId="e1" onSaved={() => undefined} />;
const DETAIL = { ...EVENT, config: { color: null, rules: [], milestones: [3], pointsTotalCap: 5_000_000, pointsPerUserCap: 20_000 }, prizes: [], missions: [] };
const STATS = {
  spins: 80, players: 30, gifts: {}, giftOrders: 0, giftOrdersOverThreshold: 0, attachRate: null,
  bySource: [{ source: 'zalo-ban-be', campaign: 'xmas-wheel-2026', spins: 30, players: 10, claims: 3, orders: 2 }],
};

let mounted: Rendered[] = [];
const render = (ui: React.ReactElement) => {
  const r = mount(ui);
  mounted.push(r);
  return r.container;
};
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockImplementation(async (url: string) => (url.endsWith('/events') ? [EVENT] : url.endsWith('/stats') ? STATS : DETAIL));
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('cảnh báo của tab Quà nằm ngoài khối gập', () => {
  const outside = (root: ParentNode, id: string) => root.querySelector(`[data-testid=${id}]`)!.closest('details') === null;
  const show = async (detail: object) => {
    m.get.mockImplementation(async (url: string) => (url.endsWith('/stats') ? STATS : { ...DETAIL, ...detail }));
    const root = render(desk());
    await flush();
    return root;
  };
  const POINTS = { id: 'p1', label: '30.000 điểm', type: 'POINTS', sku: null, stock: null, couponCode: null, pointsAmount: 30_000, weight: 1, totalQuota: null, claimedCount: 0, isMilestoneReward: false, milestoneAt: null, sortOrder: 0, isActive: true };

  it('chưa đặt trần Điểm Xanh thì nói ngay; đặt rồi thì số đã phát nằm trong Cài đặt', async () => {
    const none = await show({});
    expect(outside(none, 'points-budget')).toBe(true);
    expect(none.querySelector('[data-testid=points-budget]')!.textContent).toContain('chưa bật được sự kiện');
    const set = await show({ budget: { totalCap: 5_000_000, perUserCap: 20_000, usedTotal: 1_000, remainingTotal: 4_999_000, topUserUsed: 100 } });
    expect(outside(set, 'points-budget')).toBe(false);
    expect(set.querySelector('[data-testid=points-budget]')!.textContent).toContain('1.000 / 5.000.000');
  });

  it('trần mỗi khách thấp hơn giải điểm lớn nhất thì cảnh báo', async () => {
    const root = await show({ configJson: { pointsPerUserCap: 20_000 }, prizes: [POINTS] });
    expect(outside(root, 'points-budget-warning')).toBe(true);
    expect(root.querySelector('[data-testid=points-budget-warning]')!.textContent).toContain('30.000');
  });

  it('lưu một giải: chữ gõ dở ở giải khác và ở Cài đặt còn nguyên', async () => {
    const other = { ...POINTS, id: 'p2', label: 'Quà hai' };
    m.put.mockResolvedValue({});
    const root = await show({ prizes: [POINTS, other] });
    typeInto(root.querySelector('[data-prize=p2] [name=label]'), 'Gõ dở');
    typeInto(root.querySelector('[data-event-settings] [name=title]'), 'Tên gõ dở');
    m.get.mockImplementation(async (url: string) => (url.endsWith('/stats') ? STATS : { ...DETAIL, prizes: [{ ...POINTS, weight: 9 }, other] }));
    click(button(root.querySelector('[data-prize=p1]')!, 'Lưu giải'));
    await flush();
    expect(root.querySelector<HTMLInputElement>('[data-prize=p1] [name=weight]')!.value).toBe('9');
    expect(root.querySelector<HTMLInputElement>('[data-prize=p2] [name=label]')!.value).toBe('Gõ dở');
    expect(root.querySelector<HTMLInputElement>('[data-event-settings] [name=title]')!.value).toBe('Tên gõ dở');
  });

  it('đã lưu mà tải lại hỏng: vẫn nói là đã lưu', async () => {
    m.put.mockResolvedValue({});
    const root = await show({ prizes: [POINTS] });
    m.get.mockRejectedValue(new Error('mất mạng'));
    click(button(root.querySelector('[data-prize=p1]')!, 'Lưu giải'));
    await flush();
    expect(root.querySelector('[role=status]')!.textContent).toBe('Đã lưu. Chưa tải lại được số mới, hãy tải lại trang.');
  });
});

describe('ô Mùa của sự kiện', () => {
  it.each([['tet-am', 'Tết Nguyên đán'], ['tet', 'Tết'], ['mua-cu', 'mua-cu']])('sự kiện đang lưu "%s": ô hiện đúng "%s", lưu lại không đổi mùa', async (themeKey, label) => {
    m.get.mockImplementation(async (url: string) => (url.endsWith('/stats') ? STATS : { ...DETAIL, themeKey }));
    m.patch.mockResolvedValue({});
    const root = render(desk());
    await flush();
    const select = root.querySelector<HTMLSelectElement>('select[name=themeKey]')!;
    expect(select.value).toBe(themeKey);
    expect(select.selectedOptions[0]!.textContent).toBe(label);
    await act(async () => void select.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(m.patch).toHaveBeenCalledWith('/admin/event-wheel/events/e1', expect.objectContaining({ themeKey }));
  });
});

describe('tồn kho quà đã trúng', () => {
  const row = { variationId: 'v1', label: 'Ly tre', sku: 'LY', stock: 2, sellable: true, held: 5, open: 4, missing: 3 };
  async function table(giftStock: object[]) {
    m.get.mockImplementation(async (url: string) => (url.endsWith('/events') ? [EVENT] : url.endsWith('/stats') ? { ...STATS, giftStock } : DETAIL));
    const root = render(desk());
    await flush();
    return root.querySelector('[data-testid=wheel-gift-stock]');
  }
  const cells = (tr: Element) => [...tr.querySelectorAll('td')].map((td) => td.textContent);

  it('từng quà: tồn, đã trúng chưa giao, suất còn lại; thiếu hàng thì báo đỏ', async () => {
    const rows = [...(await table([row, { ...row, variationId: 'v2', label: 'Túi vải', stock: 9, held: 1, open: null, missing: 0 }]))!.querySelectorAll('tbody tr')];
    expect(cells(rows[0]!)).toEqual(['Ly treThiếu 3 quà cho khách đã trúng', '2', '5', '4']);
    expect(rows[0]!.querySelector('.text-red-700')?.textContent).toBe('Thiếu 3 quà cho khách đã trúng');
    expect(cells(rows[1]!)).toEqual(['Túi vải', '9', '1', 'Không giới hạn']);
    expect(rows[1]!.querySelector('.text-red-700')).toBeNull();
  });

  it('món ngừng bán: nói rõ lý do; sự kiện không có quà hiện vật thì không vẽ bảng', async () => {
    expect((await table([{ ...row, sellable: false, stock: 9, missing: 5 }]))!.textContent).toContain('Món đang ngừng bán. Thiếu 5 quà cho khách đã trúng');
    expect(await table([])).toBeNull();
  });
});

describe('link mời theo kênh', () => {
  it('mọi kênh, kể cả Zalo, mở trang quay trên web (Mini App chưa phát hành); đều có src và utm', () => {
    const links = wheelInviteLinks({ web: 'https://tubutree.com/' });
    const zalo = links.find((l) => l.src === 'zalo-ban-be')!;
    expect(zalo.url).toBe('https://tubutree.com/quay-qua?src=zalo-ban-be&utm_source=zalo&utm_medium=tin-nhan&utm_campaign=xmas-wheel-2026');
    expect(links.find((l) => l.src === 'zalo-nhat-ky')!.url).toBe('https://tubutree.com/quay-qua?src=zalo-nhat-ky&utm_source=zalo&utm_medium=nhat-ky&utm_campaign=xmas-wheel-2026');
    expect(links.every((l) => l.url.startsWith('https://tubutree.com/quay-qua?'))).toBe(true);
    const fb = links.find((l) => l.src === 'fb-page')!;
    expect(fb.url).toBe('https://tubutree.com/quay-qua?src=fb-page&utm_source=facebook&utm_medium=social&utm_campaign=xmas-wheel-2026');
    expect(links.map((l) => l.src)).toEqual(['zalo-ban-be', 'zalo-nhat-ky', 'email', 'fb-ca-nhan', 'fb-page', 'fb-ads']);
  });
});

describe('quét để quay: link mã QR', () => {
  it('đặt tên nơi thành src=qr-<nơi>, utm in ấn, mở trang quay web', () => {
    const r = qrInviteLink('Cửa hàng Q1!', { web: 'https://tubutree.com/' })!;
    expect(r.place).toBe('cua-hang-q1');
    expect(r.url).toBe('https://tubutree.com/quay-qua?src=qr-cua-hang-q1&utm_source=qr&utm_medium=print&utm_campaign=xmas-wheel-2026');
  });
  it('rỗng sau khi làm sạch thì không có link; nguồn qr-<nơi> không quá 40 ký tự (khuôn nguồn của trang quay)', () => {
    expect(qrInviteLink('!!!', { web: 'w' })).toBeNull();
    expect(qrInviteLink('a'.repeat(60), { web: 'w' })!.src).toHaveLength(40);
  });
});

describe('bàn quản trị: giải quà, hạng, nhịp ngày, QR', () => {
  const GIFT = { sellableCount: 5, items: [{ variationId: 'v1', productId: 'p1', sku: 'NRC-100', name: 'Nước rửa chén 100ml', stock: 40, thumbnail: null }] };
  async function openDesk() {
    m.get.mockImplementation(async (url: string) =>
      url.includes('gift-products') ? GIFT : url.endsWith('/events') ? [EVENT] : url.endsWith('/stats') ? STATS : DETAIL,
    );
    m.post.mockResolvedValue({ synced: 12 });
    m.put.mockResolvedValue({});
    m.patch.mockResolvedValue({});
    const root = render(desk());
    await flush();
    return root;
  }
  const prizeForm = (root: ParentNode) => [...root.querySelectorAll('form')].find((f) => button(f, 'Lưu giải'))!;
  const field = (root: ParentNode, name: string) => root.querySelector<HTMLInputElement>(`[name=${name}]`);
  const putBody = () => m.put.mock.calls.find((c) => String(c[0]).endsWith('/prizes'))![1];
  async function fillGift(root: ParentNode) {
    const f = prizeForm(root);
    typeInto(f.querySelector('[name=label]'), 'Nước rửa chén');
    typeInto(f.querySelector('[name=type]'), 'PHYSICAL_GIFT');
    await flush();
    return f;
  }

  it('chọn quà hiện vật bằng ô tìm: gõ >= 2 ký tự, bấm dòng kết quả, lưu gửi sku', async () => {
    const root = await openDesk();
    const f = await fillGift(root);
    typeInto(f.querySelector('input[aria-label="Tìm quà theo tên hoặc SKU"]'), 'nư');
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    await flush();
    expect(m.get).toHaveBeenCalledWith('/admin/event-wheel/gift-products?q=n%C6%B0');
    expect(f.textContent).toContain('NRC-100');
    expect(f.textContent).toContain('còn 40');
    click(button(f, 'Nước rửa chén 100ml · NRC-100 · còn 40'));
    click(button(f, 'Lưu giải'));
    await flush();
    expect(putBody().sku).toBe('NRC-100');
  });

  it('nhãn ngắn trên ô: gõ thì gửi nguyên chuỗi, để trống thì gửi null (máy tự rút gọn từ tên)', async () => {
    const root = await openDesk();
    const f = await fillGift(root);
    typeInto(f.querySelector('input[aria-label="Tìm quà theo tên hoặc SKU"]'), 'nư');
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    await flush();
    click(button(f, 'Nước rửa chén 100ml · NRC-100 · còn 40'));
    typeInto(f.querySelector('input[name="shortLabel"]'), 'Rửa chén/100ml');
    click(button(f, 'Lưu giải'));
    await flush();
    expect(putBody().shortLabel).toBe('Rửa chén/100ml');
  });

  it('nhãn ngắn để trống: gửi null để máy tự rút gọn từ tên', async () => {
    const root = await openDesk();
    const f = await fillGift(root);
    typeInto(f.querySelector('input[aria-label="Tìm quà theo tên hoặc SKU"]'), 'nư');
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    await flush();
    click(button(f, 'Nước rửa chén 100ml · NRC-100 · còn 40'));
    click(button(f, 'Lưu giải'));
    await flush();
    expect(putBody().shortLabel).toBeNull();
  });

  it('không gọi tìm khi gõ dưới 2 ký tự', async () => {
    const root = await openDesk();
    const f = await fillGift(root);
    m.get.mockClear();
    typeInto(f.querySelector('input[aria-label="Tìm quà theo tên hoặc SKU"]'), 'n');
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(m.get).not.toHaveBeenCalledWith(expect.stringContaining('gift-products'));
  });

  it('Đồng bộ từ Pancake báo số món mới đang bán', async () => {
    const root = await openDesk();
    const f = await fillGift(root);
    let n = 0;
    m.get.mockImplementation(async (url: string) => (url.includes('gift-products') ? { sellableCount: n++ === 0 ? 5 : 9, items: [] } : DETAIL));
    click(button(f, 'Đồng bộ từ Pancake'));
    await flush();
    expect(m.post).toHaveBeenCalledWith('/admin/pancake/sync');
    expect(f.textContent).toContain('Đã đồng bộ 12 món từ Pancake, thêm 4 món đang bán.');
  });

  it('trọng số theo hạng: điền thiếu thì chặn lưu', async () => {
    const root = await openDesk();
    const f = await fillGift(root);
    typeInto(field(f, 'tierNew'), '5');
    click(button(f, 'Lưu giải'));
    await flush();
    expect(m.put).not.toHaveBeenCalled();
    expect(f.textContent).toContain('Điền đủ 3 hạng hoặc để trống cả 3.');
  });

  it('trọng số theo hạng: trống cả 3 gửi null, đủ 3 gửi số nguyên', async () => {
    const root = await openDesk();
    const f = await fillGift(root);
    click(button(f, 'Lưu giải'));
    await flush();
    expect(putBody().tierWeights).toBeNull();
    m.put.mockClear();
    const again = prizeForm(root);
    typeInto(field(again, 'tierNew'), '5');
    typeInto(field(again, 'tierBuyer'), '3');
    typeInto(field(again, 'tierLoyal'), '0');
    typeInto(again.querySelector('[name=label]'), 'Nước rửa chén');
    click(button(again, 'Lưu giải'));
    await flush();
    expect(putBody().tierWeights).toEqual({ new: 5, buyer: 3, loyal: 0 });
  });

  it('cấu hình sự kiện gửi dailyPacing và ngưỡng hạng thân thiết', async () => {
    const root = await openDesk();
    const form = [...root.querySelectorAll('form')].find((f) => button(f, 'Lưu sự kiện'))!;
    expect(field(form, 'loyalOrders')!.value).toBe('3');
    expect(field(form, 'loyalWindowDays')!.value).toBe('180');
    expect(field(form, 'loyalSpendVnd')!.value).toBe('1000000');
    click(field(form, 'dailyPacing'));
    click(field(form, 'requireZalo'));
    typeInto(field(form, 'loyalOrders'), '4');
    click(button(form, 'Lưu sự kiện'));
    await flush();
    const body = m.patch.mock.calls[0]![1];
    expect(body.config.dailyPacing).toBe(true);
    expect(body.config.requireZalo).toBe(true);
    expect(body.config.tiers).toEqual({ loyalOrders: 4, loyalWindowDays: 180, loyalSpendVnd: 1_000_000 });
  });

  it('Quét để quay: nhập nơi đặt mã, dựng link src=qr-... và hiện ảnh QR', async () => {
    m.toDataURL.mockResolvedValue('data:image/png;base64,QQ');
    const root = await openDesk();
    typeInto(field(root, 'qrPlace'), 'Cửa hàng Q1');
    click(button(root, 'Tạo mã QR'));
    await flush();
    // Mã in ra không thu hồi được: luôn là trang quay web tubutree.com, dù bàn quản trị mở ở tên miền nào.
    expect(m.toDataURL.mock.calls[0]![0]).toBe('https://tubutree.com/quay-qua?src=qr-cua-hang-q1&utm_source=qr&utm_medium=print&utm_campaign=xmas-wheel-2026');
    expect(root.textContent).toContain('https://tubutree.com/quay-qua?src=zalo-ban-be&');
    expect(root.textContent).not.toContain('zalo.me/s/');
    const img = root.querySelector<HTMLImageElement>('img[alt*="cua-hang-q1"]')!;
    expect(img.src).toBe('data:image/png;base64,QQ');
    const dl = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Tải ảnh QR')!;
    expect(dl.getAttribute('download')).toBe('quay-qua-qr-cua-hang-q1.png');
    expect(root.textContent).toContain('src=qr-cua-hang-q1');
  });
});
