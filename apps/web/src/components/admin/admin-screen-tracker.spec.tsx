// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { AdminPageTracker, AdminScreenTracker, screenOfPath } from './admin-screen-tracker';
import { ScreenViewsCard } from './admin-screen-views-card';

const nav = vi.hoisted(() => ({ path: '/admin/cam-nang' as string | null, auth: { initialized: true, status: 'authenticated', user: { role: 'ADMIN' } as { role: string } | null } }));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), usePathname: () => nav.path }));
vi.mock('@/lib/auth-context', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/auth-context')>()), useOptionalAuth: () => nav.auth }));

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  nav.path = '/admin/cam-nang';
  nav.auth = { initialized: true, status: 'authenticated', user: { role: 'ADMIN' } };
});
const stub = (routes: Parameters<typeof mockFetch>[0] = { '/admin/screen-views': { body: null } }) => {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
  return api.calls;
};
const mount = (ui: ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(ui, client);
  mounted.push(r);
  return { ...r, rerender: (next: ReactElement) => act(() => r.root.render(<QueryClientProvider client={client}>{next}</QueryClientProvider>)) };
};
const sent = (calls: { url: string; init?: RequestInit }[]) => calls.map((x) => JSON.parse(String(x.init?.body)));

describe('Đếm lượt mở màn quản trị', () => {
  it('đường dẫn trang riêng → tên màn: bỏ mã bài phía sau; trang tab và ngoài quản trị không tính', () => {
    expect(screenOfPath('/admin/cam-nang')).toBe('cam-nang');
    expect(screenOfPath('/admin/cam-nang/bai-123')).toBe('cam-nang');
    for (const p of ['/admin', '/admin/', '/san-pham/x', null]) expect(screenOfPath(p)).toBeNull();
  });

  it('mở màn gửi đúng một lượt, chỉ có tên màn; vẽ lại cùng màn không đếm thêm, đổi màn thì đếm', async () => {
    const calls = stub();
    const r = mount(<AdminScreenTracker screen="orders" />);
    await flush();
    r.rerender(<AdminScreenTracker screen="orders" />);
    await flush();
    expect(sent(calls)).toEqual([{ screen: 'orders' }]);
    r.rerender(<AdminScreenTracker screen="faqs" />);
    await flush();
    expect(sent(calls)).toEqual([{ screen: 'orders' }, { screen: 'faqs' }]);
  });

  it('máy chủ lỗi: im lặng, không hiện gì cho người dùng', async () => {
    stub({ '/admin/screen-views': { status: 500, body: { message: 'x' } } });
    const r = mount(<AdminScreenTracker screen="orders" />);
    await flush();
    expect(r.container.innerHTML).toBe('');
  });

  it('trang riêng: chỉ đếm khi đã đăng nhập với vai quản trị viên hoặc nhân viên', async () => {
    const calls = stub();
    nav.auth = { initialized: true, status: 'unauthenticated', user: null };
    mount(<AdminPageTracker />);
    nav.auth = { initialized: true, status: 'authenticated', user: { role: 'CUSTOMER' } };
    mount(<AdminPageTracker />);
    await flush();
    expect(calls).toHaveLength(0);
    nav.auth = { initialized: true, status: 'authenticated', user: { role: 'STAFF' } };
    mount(<AdminPageTracker />);
    await flush();
    expect(sent(calls)).toEqual([{ screen: 'cam-nang' }]);
  });
});

describe('Thẻ số lượt mở màn', () => {
  it('xếp theo lượt mở, tách theo vai, và nêu các màn chưa ai mở kèm ngày bắt đầu đếm', async () => {
    stub({
      '/admin/screen-views?days=30': {
        body: { days: 30, from: '2026-11-25', since: '2026-12-20', screens: [{ screen: 'orders', views: 7, lastDay: '2026-12-24', roles: [{ role: 'KHO', views: 4 }, { role: 'ADMIN', views: 3 }] }] },
      },
    });
    const { container: c } = mount(<ScreenViewsCard />);
    await flush();
    const row = c.querySelector('tbody tr')!.textContent!;
    expect(row).toContain('Đơn hàng');
    expect(row).toContain('7');
    expect(row).toContain('KHO 4');
    expect(row).toContain('Quản trị viên 3');
    expect(c.textContent).toContain('Đếm từ 20/12/2026');
    const unused = c.querySelector('details')!.textContent!;
    expect(unused).toContain('Kiểm tra sản phẩm');
    expect(unused).not.toContain('Đơn hàng');
  });

  it('lượt mở của các trang đã gộp vẫn hiện tên thường ngày, không hiện đoạn đường dẫn', async () => {
    const old = (screen: string) => ({ screen, views: 2, lastDay: '2026-12-24', roles: [{ role: 'ADMIN', views: 2 }] });
    stub({ '/admin/screen-views?days=30': { body: { days: 30, from: '2026-11-25', since: '2026-12-20', screens: ['link-ngan', 'xem-truoc-tin-nhac', 'chien-dich-vong-quay', 'hieu-qua-khuyen-mai'].map(old) } } });
    const { container: c } = mount(<ScreenViewsCard />);
    await flush();
    const rows = [...c.querySelectorAll('tbody tr')].map((r) => r.textContent!);
    expect(rows[0]).toContain('Link rút gọn');
    expect(rows[1]).toContain('Xem trước tin nhắc');
    expect(rows[2]).toContain('Chiến dịch vòng quay');
    expect(rows[3]).toContain('Hiệu quả khuyến mãi');
  });

  it('lượt mở cũ của trang ảnh đã gộp vẫn có tên tiếng Việt, và trang đó không nằm trong danh sách chưa ai mở', async () => {
    const report = (screen: string) => ({ body: { days: 30, from: '2026-11-25', since: '2026-12-20', screens: [{ screen, views: 2, lastDay: '2026-12-24', roles: [{ role: 'ADMIN', views: 2 }] }] } });
    stub({ '/admin/screen-views?days=30': report('catalog-wp-images') });
    const old = mount(<ScreenViewsCard />);
    await flush();
    expect(old.container.querySelector('tbody tr')!.textContent).toContain('Bổ sung ảnh hàng loạt');
    stub({ '/admin/screen-views?days=30': report('orders') });
    const now = mount(<ScreenViewsCard />);
    await flush();
    expect(now.container.querySelector('details')!.textContent).not.toContain('Bổ sung ảnh hàng loạt');
  });

  it('chưa có số nào hoặc tải lỗi: nói rõ, không thành báo động', async () => {
    stub({ '/admin/screen-views': { body: { days: 30, from: '2026-11-25', since: null, screens: [] } } });
    const empty = mount(<ScreenViewsCard />);
    await flush();
    expect(empty.container.textContent).toContain('Chưa có lượt mở nào');
    stub({ '/admin/screen-views': { status: 500, body: {} } });
    const bad = mount(<ScreenViewsCard />);
    await flush();
    expect(bad.container.textContent).toContain('Không tải được số lượt mở');
    expect(bad.container.querySelector('[role="alert"]')).toBeNull();
  });
});
