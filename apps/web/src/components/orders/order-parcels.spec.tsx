// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Các kiện của lần đặt tách theo nơi giao ở Chi tiết đơn web: cùng luật và chữ với Mini OrderParcels.

const mocks = vi.hoisted(() => ({ chat: false, phase: 'authenticated', hotline: '0984 606 774', fail: false }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: true, chat: { enabled: mocks.chat } }) }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: { get: () => (mocks.fail ? Promise.reject(new Error('x')) : Promise.resolve({ hotline: mocks.hotline, email: null, zaloOaName: null })) },
}));

import { OrderParcels } from './order-parcels';

// 10:00 giờ Việt Nam ngày 2026-12-16
const NOW = Date.parse('2026-12-16T03:00:00Z');
const order = {
  code: 'TB100',
  status: 'SHIPPING',
  total: 300_000,
  fulfilment: { name: 'Tubu Tree' },
  parcel: { kind: 'tubu' as const, deliveryDate: null, slot: null },
  siblings: [
    { code: 'TB102', status: 'CONFIRMED', total: 90_000, fulfillerName: 'La Vie Est Belle', parcel: { kind: 'flower' as const, deliveryDate: '2026-12-16', slot: '10:00-12:00' } },
    { code: 'TB101', status: 'CONFIRMED', total: 150_000, fulfillerName: 'Chợ Deli', parcel: { kind: 'food' as const, deliveryDate: '2026-12-17', slot: null } },
  ],
};

let view: Rendered | null = null;
async function mount(o: Parameters<typeof OrderParcels>[0]['order'] = order, eta: string | null = 'Dự kiến giao 18/12') {
  view = render(<OrderParcels order={o} now={NOW} currentTubuEta={eta} />, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  await flush();
  return view.container;
}

beforeEach(() => {
  mocks.chat = false;
  mocks.phase = 'authenticated';
  mocks.hotline = '0984 606 774';
  mocks.fail = false;
});
afterEach(() => {
  view?.unmount();
  view = null;
});

describe('OrderParcels (web)', () => {
  it('đơn không tách thì không vẽ gì', async () => {
    const el = await mount({ ...order, siblings: [] });
    expect(el.querySelector('[data-testid="order-parcels"]')).toBeNull();
  });

  it('ba kiện theo thứ tự Tubu, Thực phẩm, Hoa; kiện đang xem không có liên kết', async () => {
    const el = await mount();
    const items = [...el.querySelectorAll('li[data-kind]')];
    expect(items.map((li) => li.getAttribute('data-kind'))).toEqual(['tubu', 'food', 'flower']);
    expect(items.map((li) => li.querySelector('h3')?.textContent)).toEqual(['Kiện Tubu Tree', 'Kiện Thực phẩm', 'Kiện Hoa']);
    expect(items[0]!.getAttribute('aria-current')).toBe('true');
    expect(items[0]!.textContent).toContain('Đang xem');
    expect(items[0]!.querySelector('a[href^="/tai-khoan/don-hang/"]')).toBeNull();
    expect(items[1]!.querySelector('a[href="/tai-khoan/don-hang/TB101"]')).not.toBeNull();
    expect(el.textContent).toContain('3 kiện giao riêng');
  });

  it('mỗi kiện hiện lịch giao riêng', async () => {
    const el = await mount();
    const etas = [...el.querySelectorAll('[data-testid="parcel-eta"]')].map((n) => n.textContent);
    expect(etas).toEqual(['Dự kiến giao 18/12', 'Dự kiến giao 17/12', 'Giao hoả tốc trong ngày (10:00–12:00)']);
  });

  it('hỗ trợ một chạm: chat bật và đã đăng nhập thì vào chat kèm mã đơn của đúng kiện', async () => {
    mocks.chat = true;
    const el = await mount();
    const links = [...el.querySelectorAll<HTMLAnchorElement>('a[data-testid="parcel-support"]')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/ho-tro/chat?order=TB100', '/ho-tro/chat?order=TB101', '/ho-tro/chat?order=TB102']);
    expect(links[1]!.getAttribute('aria-label')).toBe('Hỏi Tubu về kiện TB101');
  });

  it('chưa đăng nhập hoặc chat tắt thì gọi hotline; lỗi đọc cấu hình vẫn còn số mặc định', async () => {
    mocks.phase = 'guest';
    mocks.chat = true;
    let el = await mount();
    expect([...el.querySelectorAll('a[data-testid="parcel-support"]')].map((a) => a.getAttribute('href'))).toEqual(['tel:0984606774', 'tel:0984606774', 'tel:0984606774']);
    view?.unmount();
    mocks.fail = true;
    mocks.hotline = '1900';
    el = await mount();
    expect(el.querySelector('a[data-testid="parcel-support"]')?.getAttribute('href')).toBe('tel:0984606774');
  });

  it('kiện đã huỷ không có lịch giao; điều khiển có tên và đủ vùng chạm', async () => {
    const el = await mount({ ...order, siblings: [{ ...order.siblings[1]!, status: 'CANCELLED' }] });
    expect(el.querySelectorAll('[data-testid="parcel-eta"]')).toHaveLength(1);
    expect(unnamedControls(el)).toEqual([]);
    expect(smallTouchTargets(el)).toEqual([]);
  });
});
