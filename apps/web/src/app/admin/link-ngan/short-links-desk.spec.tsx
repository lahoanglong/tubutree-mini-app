// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';
import LinksPage from '../link-ban-hang/page';
import { shortUrl } from './short-links-desk';
import { targetProblem } from './short-links-api';

const auth = vi.hoisted(() => ({ value: { user: { role: 'ADMIN' } as { role: string } | null, status: 'authenticated', initialized: true } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));
const copy = vi.hoisted(() => vi.fn());
vi.mock('@/lib/copy-text', () => ({ copyText: (t: string) => copy(t) }));

let mounted: Rendered[] = [];
beforeEach(() => window.history.replaceState(null, '', '/admin/link-ban-hang?tab=rut-gon'));
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  copy.mockReset();
  auth.value = { user: { role: 'ADMIN' }, status: 'authenticated', initialized: true };
});

const ROW = (over: Record<string, unknown> = {}) => ({
  id: 'L1',
  code: 'ABCD234567',
  path: '/t/ABCD234567',
  targetUrl: 'https://tubutree.com/san-pham/x',
  status: 'active',
  expiresAt: '2026-12-30T00:00:00.000Z',
  clickCount: 4,
  lastClickAt: '2026-12-13T01:00:00.000Z',
  createdAt: '2026-12-12T01:00:00.000Z',
  ...over,
});

type Route = { status?: number; body: unknown } | ((init?: RequestInit) => { status?: number; body: unknown });
async function open(routes: Record<string, Route>) {
  const f = mockFetch(routes);
  vi.stubGlobal('fetch', f.fn);
  const r = render(<LinksPage />);
  mounted.push(r);
  await flush();
  return { r, f };
}
const buttonByText = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;

describe('targetProblem (báo sớm, máy chủ vẫn kiểm)', () => {
  it.each([
    ['', 'Dán địa chỉ'],
    ['tubutree.com/x', 'https://'],
    ['http://tubutree.com/x', 'https://'],
    ['https://evil.com/x', 'chỉ rút gọn'],
    ['https://tubutree.com.evil.com/x', 'chỉ rút gọn'],
    ['https://tubutree.com@evil.com/x', 'chỉ rút gọn'],
    ['https://tubutree.com/a b', 'khoảng trắng'],
  ])('%j bị từ chối', (v, part) => {
    expect(targetProblem(v)?.toLowerCase()).toContain(part.toLowerCase());
  });
  it.each(['https://tubutree.com/', 'https://www.tubutree.com/san-pham/x?utm_source=zalo', 'https://blog.tubutree.com/a'])('%s hợp lệ', (v) => {
    expect(targetProblem(v)).toBeNull();
  });
});

describe('Màn Link rút gọn', () => {
  it('không phải ADMIN (nhân viên) hay chưa đăng nhập: không gọi API, báo rõ', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    const f = mockFetch({});
    vi.stubGlobal('fetch', f.fn);
    const r = render(<LinksPage />);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).toContain('Chỉ quản trị viên');
    expect(f.calls).toHaveLength(0);
    auth.value = { user: null, status: 'unauthenticated', initialized: true };
    const r2 = render(<LinksPage />);
    mounted.push(r2);
    await flush();
    expect(r2.container.textContent).toContain('Cần đăng nhập');
    expect(f.calls).toHaveLength(0);
  });

  it('danh sách: link đầy đủ, đích, lượt mở, trạng thái; hết hạn/thu hồi không có nút thao tác', async () => {
    const { r } = await open({ '/admin/short-links': { body: [ROW(), ROW({ id: 'L2', code: 'ZZZZ234567', path: '/t/ZZZZ234567', status: 'expired' }), ROW({ id: 'L3', code: 'YYYY234567', path: '/t/YYYY234567', status: 'revoked' })] } });
    const first = r.container.querySelector('[data-short-link="ABCD234567"]')!;
    expect(first.textContent).toContain(shortUrl('/t/ABCD234567'));
    expect(first.textContent).toContain('Đang dùng');
    expect(first.textContent).toContain('4 lượt mở');
    expect(first.textContent).toContain('https://tubutree.com/san-pham/x');
    for (const code of ['ZZZZ234567', 'YYYY234567']) expect(r.container.querySelector(`[data-short-link="${code}"]`)!.querySelectorAll('button')).toHaveLength(0);
    expect(r.container.querySelector('[data-short-link="ZZZZ234567"]')!.textContent).toContain('Hết hạn');
    expect(r.container.querySelector('[data-short-link="YYYY234567"]')!.textContent).toContain('Đã thu hồi');
    // Chỉ dò phần dưới hàng tiêu đề: nút "?" và chip tab dùng `min-h-[44px]`, bộ dò chỉ nhận `min-h-11`.
    expect(smallTouchTargets(r.container.querySelector('main')!.lastElementChild as HTMLElement)).toEqual([]);
  });

  it('danh sách rỗng và lỗi tải', async () => {
    const { r } = await open({ '/admin/short-links': { body: [] } });
    expect(r.container.textContent).toContain('Chưa có link nào');
    const { r: r2 } = await open({ '/admin/short-links': { status: 500, body: { message: 'x' } } });
    expect(r2.container.textContent).toContain('Không tải được danh sách link');
  });

  it('đích ngoài allowlist: báo ngay, KHÔNG gọi POST', async () => {
    const { r, f } = await open({ '/admin/short-links': { body: [] } });
    typeInto(r.container.querySelector('input[type="url"]'), 'https://evil.com/x');
    click(buttonByText(r.container, 'Tạo link'));
    await flush();
    expect(r.container.querySelector('[data-short-link-problem]')?.textContent).toContain('Chỉ rút gọn');
    expect(f.calls.filter((c) => c.init?.method === 'POST')).toHaveLength(0);
  });

  it('tạo link: gửi đích đã cắt khoảng trắng + hạn đã chọn, tự sao chép link, hiện mã QR, làm mới danh sách', async () => {
    copy.mockResolvedValue(true);
    let created = false;
    const { r, f } = await open({
      '/admin/short-links': (init) => {
        if (init?.method === 'POST') {
          created = true;
          return { body: { id: 'L9', code: 'NEW1234567', expiresAt: '2027-01-12T00:00:00.000Z', path: '/t/NEW1234567' } };
        }
        return { body: created ? [ROW({ id: 'L9', code: 'NEW1234567', path: '/t/NEW1234567' })] : [] };
      },
    });
    typeInto(r.container.querySelector('input[type="url"]'), '  https://tubutree.com/tet?utm_source=zalo  ');
    const sel = r.container.querySelector('select')!;
    sel.value = '90';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    click(buttonByText(r.container, 'Tạo link'));
    await flush(8);
    const post = f.calls.find((c) => c.init?.method === 'POST')!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ targetUrl: 'https://tubutree.com/tet?utm_source=zalo', ttlDays: 90 });
    expect(copy).toHaveBeenCalledWith(shortUrl('/t/NEW1234567'));
    expect(r.container.querySelector('[data-short-link-created]')?.textContent).toContain('Đã tạo và sao chép');
    expect(r.container.querySelector('[data-short-link="NEW1234567"]')).not.toBeNull();
    expect(r.container.querySelector('[data-short-link="NEW1234567"] [data-short-link-qr] img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect((r.container.querySelector('input[type="url"]') as HTMLInputElement).value).toBe('');
  });

  it('máy chủ từ chối (400): hiện lỗi, giữ chữ đã nhập', async () => {
    const { r } = await open({ '/admin/short-links': (init) => (init?.method === 'POST' ? { status: 400, body: { message: 'host không nằm trong danh sách cho phép' } } : { body: [] }) });
    typeInto(r.container.querySelector('input[type="url"]'), 'https://tubutree.com/x');
    click(buttonByText(r.container, 'Tạo link'));
    await flush(8);
    expect(r.container.querySelector('[role="alert"]')).not.toBeNull();
    expect((r.container.querySelector('input[type="url"]') as HTMLInputElement).value).toBe('https://tubutree.com/x');
  });

  it('sao chép: báo thật khi clipboard bị chặn', async () => {
    copy.mockResolvedValueOnce(false);
    const { r } = await open({ '/admin/short-links': { body: [ROW()] } });
    click(buttonByText(r.container, 'Sao chép'));
    await flush();
    expect(r.container.textContent).toContain('Chưa sao chép được');
  });

  it('thu hồi: có hộp xác nhận; huỷ thì không gọi, đồng ý thì POST /revoke rồi làm mới', async () => {
    const { r, f } = await open({ '/admin/short-links': { body: [ROW()] }, '/revoke': { body: { revoked: true } } });
    click(buttonByText(r.container, 'Thu hồi'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(f.calls.some((c) => c.url.includes('/revoke'))).toBe(false);
    click(buttonByText(r.container, 'Thu hồi'));
    await flush();
    answerConfirm(true);
    await flush(8);
    expect(f.calls.filter((c) => c.url.includes('/admin/short-links/L1/revoke'))).toHaveLength(1);
  });
});
