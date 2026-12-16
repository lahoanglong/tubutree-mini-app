// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render as mount, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), push: vi.fn(), add: vi.fn(), phase: 'authenticated' as string }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => m.phase }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message, loadErrorText: (e: Error) => e.message }));
vi.mock('@/lib/shop-client', () => ({ addToCart: m.add, formatVnd: (n: number) => `${n.toLocaleString('vi-VN')}đ` }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({
  AuthLoading: () => null,
  SessionUnavailable: () => null,
  LoginRequired: ({ returnTo }: { returnTo: string }) => <p>đăng nhập rồi về {returnTo}</p>,
}));

import EventGiftCard from './gift-card';
import { EventWheelView } from './wheel-view';

let mounted: Rendered[] = [];
const render = (ui: React.ReactElement) => {
  const r = mount(ui);
  mounted.push(r);
  return r.container;
};
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

const mission = () => ({ code: 'FOLLOW_SHOPEE_PINEBOO', title: 'Follow Shopee Pineboo', url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null });
const state = (me: object = {}) => ({
  event: { slug: 'christmas-2026', title: 'Vòng quay Giáng Sinh 2026', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, endsAt: '2027-01-01T00:00:00Z', rules: [], open: true },
  prizes: [
    { id: 'p1', label: '50 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '50 Điểm Xanh', fill: '#8c1c13' },
    { id: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 270, text: 'Ly tre', fill: '#1f4d35' },
  ],
  milestones: [{ at: 3, name: 'Rương Bạc', labels: [], opened: false }, { at: 5, name: 'Rương Vàng', labels: [], opened: false }],
  me: { tickets: 3, spins: 0, groups: [{ title: 'Shopee · Ưu tiên', collapsed: false, items: [mission()] }], gifts: [], ...me },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.phase = 'authenticated';
  m.get.mockResolvedValue({ slug: 'christmas-2026' });
  m.add.mockResolvedValue({});
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
  vi.useRealTimers();
  document.body.innerHTML = '';
});

async function openWheel(welcome = 0) {
  m.post.mockResolvedValue({ ...state(), welcomeText: welcome ? `Chào mừng! Bạn nhận ngay ${welcome} lượt quay Giáng Sinh miễn phí` : '' });
  const root = render(<EventWheelView />);
  await flush();
  await flush();
  return root;
}

describe('Trang quay quà (web)', () => {
  it('khách chưa đăng nhập: mời đăng nhập và quay lại đúng trang, không gọi máy chủ', () => {
    m.phase = 'guest';
    const root = render(<EventWheelView slug="christmas-2026" />);
    expect(root.textContent).toContain('đăng nhập rồi về /su-kien/christmas-2026');
    expect(m.post).not.toHaveBeenCalled();
  });

  it('lần đầu vào: báo 3 lượt chào mừng', async () => {
    const root = await openWheel(3);
    expect(root.textContent).toContain('Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí');
    expect(button(root, 'Quay (còn 3 lượt)').disabled).toBe(false);
  });

  it('nhiệm vụ kênh: mở tab mới ngay trong lần bấm, trước khi máy chủ trả lời', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const root = await openWheel();
    m.post.mockReturnValue(new Promise(() => undefined));
    click(button(root, 'Mở & Follow'));
    expect(open).toHaveBeenCalledWith('https://shopee.vn/pineboo', '_blank', 'noopener,noreferrer');
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/missions/FOLLOW_SHOPEE_PINEBOO/start', { slug: 'christmas-2026' });
    open.mockRestore();
  });

  it('trúng quà hiện vật: chờ vòng dừng rồi hiện Nhận quà ngay, bấm thì quà vào giỏ', async () => {
    const root = await openWheel();
    vi.useFakeTimers();
    m.post.mockResolvedValue({ result: { id: 's1', prizeId: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT' }, state: state({ tickets: 2, spins: 1, gifts: [{ id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận' }] }) });
    await act(async () => click(button(root, 'Quay (còn 3 lượt)')));
    expect(root.querySelector('[role=dialog]')).toBeNull();
    await act(async () => void vi.advanceTimersByTime(4300));
    m.post.mockResolvedValue({ ok: true });
    const dialog = root.querySelector('[role=dialog]')!;
    await act(async () => click(button(dialog, 'Nhận quà ngay')));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/gifts/c1/cart', { on: true });
    expect(m.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('mất mạng lúc quay: bấm lại gửi đúng khoá cũ', async () => {
    const root = await openWheel();
    m.post.mockClear();
    m.post.mockRejectedValue(new Error('mất mạng'));
    await act(async () => click(button(root, 'Quay (còn 3 lượt)')));
    await act(async () => click(button(root, 'Quay (còn 3 lượt)')));
    expect(m.post).toHaveBeenCalledTimes(2);
    expect(m.post.mock.calls[0]![1]).toEqual(m.post.mock.calls[1]![1]);
  });
});

describe('Quà 0đ ở giỏ và thanh toán (web)', () => {
  const gift = { claimId: 'c1', label: 'Ly tre', productName: 'Ly tre Pineboo', imageUrl: null, expiresAt: '2026-12-30T00:00:00Z', freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đơn đã được miễn phí giao', moreLine: 'Mua thêm {0} để được miễn phí giao' };
  const suggestions = [1, 2, 3].map((n) => ({ variationId: `v${n}`, name: `Món nhỏ ${n}`, price: 30_000, imageUrl: null }));
  const show = async (props: { subtotal: number; free?: boolean; cart?: boolean; empty?: boolean }) => {
    const root = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <EventGiftCard {...props} />
      </QueryClientProvider>,
    );
    await flush();
    await flush();
    return root;
  };
  beforeEach(() => m.get.mockResolvedValue({ gift, suggestions }));

  it('dưới 199k: dòng quà 0đ, câu mua thêm, ba gợi ý một chạm', async () => {
    const root = await show({ cart: true, subtotal: 150_000 });
    expect(root.textContent).toContain('Quà tặng sự kiện · 0đ · số lượng 1');
    expect(root.querySelector('[role=status]')?.textContent).toBe('Mua thêm 49.000đ để được miễn phí giao');
    const add = [...root.querySelectorAll('button')].filter((b) => b.textContent === 'Thêm');
    expect(add).toHaveLength(3);
    await act(async () => click(add[1]!));
    expect(m.add).toHaveBeenCalledWith('v2', 1);
  });

  it('từ 199k: báo đã miễn phí giao, không còn gợi ý', async () => {
    const root = await show({ cart: true, subtotal: 199_000 });
    expect(root.textContent).toContain('Đơn đã được miễn phí giao');
    expect(button(root, 'Thêm')).toBeUndefined();
  });

  it('phí giao đã 0đ (hạng có mức thấp hơn, mã freeship): không mời mua thêm dù tiền hàng dưới mức của sự kiện', async () => {
    const root = await show({ cart: true, subtotal: 150_000, free: true });
    expect(root.querySelector('[role=status]')?.textContent).toBe(gift.freeLine);
    expect(root.textContent).not.toContain('Mua thêm');
    expect(button(root, 'Thêm')).toBeUndefined();
  });

  it('giỏ trống có quà: link đặt đơn nhận quà tới thanh toán', async () => {
    const root = await show({ cart: true, empty: true, subtotal: 0 });
    const link = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Đặt đơn nhận quà');
    expect(link?.getAttribute('href')).toBe('/thanh-toan');
  });

  it('thanh toán: không có nút bỏ quà hay gợi ý', async () => {
    const root = await show({ subtotal: 0 });
    expect(root.textContent).toContain('Ly tre Pineboo');
    expect(root.querySelectorAll('button')).toHaveLength(0);
  });
});
