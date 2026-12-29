// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  auth: { status: 'idle' as string, initialized: true, zaloLoginConfigured: true, user: null, startZaloLogin: vi.fn(), startGoogleLogin: vi.fn(), loginWithEmailOtp: vi.fn() },
  search: new URLSearchParams(),
  replace: vi.fn(),
  config: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.config(...a) } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getPublicSupport: async () => ({ hotline: '1900 1234', email: 'a@b.vn' }),
}));

import { addGuestLine, buyNowGuestLine, clearGuestCart, readGuestCart } from '@/lib/guest-cart/store';
import { rememberPendingAdd } from '@/lib/return-to';
import { ui } from '@/lib/guest-ui';
import LoginPage from './page';

const LABEL = 'Mua không cần đăng nhập';
const ON = { webGuestCheckoutEnabled: true, webGuestCartEnabled: true };
const PENDING_KEY = 'tubu_pending_add';

let mounted: Rendered[] = [];
async function open(returnTo?: string, cfg: Record<string, unknown> = ON): Promise<HTMLElement> {
  mocks.search = new URLSearchParams(returnTo === undefined ? {} : { returnTo });
  mocks.config.mockResolvedValue(cfg);
  const r = render(<LoginPage />);
  mounted.push(r);
  await flush();
  return r.container;
}
const button = (c: HTMLElement) => byText(c, 'button', LABEL) as HTMLButtonElement | null;
const cart = () => readGuestCart().map((l) => [l.variationId, l.slug, l.quantity]);

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  clearGuestCart();
  mocks.auth.status = 'idle';
  mocks.auth.initialized = true;
  mocks.auth.zaloLoginConfigured = true;
  mocks.replace.mockReset();
  mocks.config.mockReset();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.restoreAllMocks();
});

describe('/dang-nhap: lối mua không cần đăng nhập', () => {
  it.each(['/gio-hang', '/thanh-toan'])('tới từ %s, giỏ còn món: bấm thì về thanh toán, giỏ còn nguyên', async (from) => {
    addGuestLine({ variationId: 'v1', slug: 'dau-goi', quantity: 2 });
    const c = await open(from);
    expect(button(c)!.className).toBe(`${ui.btnSecondary} w-full`);
    click(button(c)!);
    expect(mocks.replace.mock.calls).toEqual([['/thanh-toan']]);
    expect(cart()).toEqual([['v1', 'dau-goi', 2]]);
  });

  it('tới từ trang món với món đang mua dở: món vào giỏ đúng số lượng, sang thanh toán, món chờ đã xoá nên đăng nhập sau đó không thêm lần nữa', async () => {
    rememberPendingAdd({ variationId: 'v2', quantity: 3, buyNow: true, slug: 'dau-goi', maxQty: 9 });
    const c = await open('/san-pham/dau-goi');
    expect(cart()).toEqual([]);
    click(button(c)!);
    expect(cart()).toEqual([['v2', 'dau-goi', 3]]);
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
    expect(mocks.replace.mock.calls).toEqual([['/thanh-toan']]);
  });

  it('giỏ có món khác: món đang Mua ngay dở thì chỉ món đó đi thanh toán; món chỉ thêm giỏ thì thanh toán cả giỏ', async () => {
    const picked = () => JSON.parse(sessionStorage.getItem('tubu_guest_checkout_selection') ?? 'null');
    addGuestLine({ variationId: 'v1', slug: 'mon-cu', quantity: 1 });
    rememberPendingAdd({ variationId: 'v2', quantity: 1, buyNow: true, slug: 'dau-goi', maxQty: 9 });
    click(button(await open('/san-pham/dau-goi'))!);
    expect(picked()).toEqual({ itemIds: ['v2'] });

    rememberPendingAdd({ variationId: 'v3', quantity: 1, slug: 'dau-goi', maxQty: 9 });
    click(button(await open('/san-pham/dau-goi'))!);
    expect(picked()).toEqual({ itemIds: null });
  });

  it('tới từ thanh toán khi đang mua một phần giỏ: giữ nguyên phần đó', async () => {
    addGuestLine({ variationId: 'v1', slug: 'mon-cu', quantity: 1 });
    addGuestLine({ variationId: 'v2', slug: 'dau-goi', quantity: 1 });
    sessionStorage.setItem('tubu_guest_checkout_selection', JSON.stringify({ itemIds: ['v2'] }));
    click(button(await open('/thanh-toan'))!);
    expect(JSON.parse(sessionStorage.getItem('tubu_guest_checkout_selection')!)).toEqual({ itemIds: ['v2'] });
  });

  it('Mua ngay lần nữa món vừa mua ngay: thay số lượng của lần trước, không cộng đôi', async () => {
    addGuestLine({ variationId: 'v2', slug: 'dau-goi', quantity: 1 });
    buyNowGuestLine({ variationId: 'v2', slug: 'dau-goi', quantity: 2, maxQty: 9 });
    rememberPendingAdd({ variationId: 'v2', quantity: 2, buyNow: true, slug: 'dau-goi', maxQty: 9 });
    const c = await open('/san-pham/dau-goi');
    click(button(c)!);
    expect(cart()).toEqual([['v2', 'dau-goi', 3]]);
    expect(mocks.replace.mock.calls).toEqual([['/thanh-toan']]);
  });

  it('bấm đúp chỉ thêm món một lần', async () => {
    rememberPendingAdd({ variationId: 'v2', quantity: 3, slug: 'dau-goi' });
    const c = await open('/san-pham/dau-goi');
    const b = button(c)!;
    click(b);
    click(b);
    expect(cart()).toEqual([['v2', 'dau-goi', 3]]);
    expect(mocks.replace.mock.calls.every(([to]) => to === '/thanh-toan')).toBe(true);
  });

  it('món chờ quá hạn lúc trang còn mở, giỏ có món khác: về trang món, không mở thanh toán thiếu món', async () => {
    addGuestLine({ variationId: 'y1', slug: 'mon-khac', quantity: 1 });
    rememberPendingAdd({ variationId: 'v2', quantity: 1, slug: 'dau-goi' });
    const c = await open('/san-pham/dau-goi');
    const late = Date.now() + 31 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(late);
    click(button(c)!);
    expect(mocks.replace.mock.calls).toEqual([['/san-pham/dau-goi']]);
    expect(cart()).toEqual([['y1', 'mon-khac', 1]]);
  });

  it('giỏ đã có đủ số còn hàng của món: không vượt tồn, vẫn sang thanh toán', async () => {
    addGuestLine({ variationId: 'v2', slug: 'dau-goi', quantity: 2 });
    rememberPendingAdd({ variationId: 'v2', quantity: 1, slug: 'dau-goi', maxQty: 2 });
    const c = await open('/san-pham/dau-goi');
    click(button(c)!);
    expect(cart()).toEqual([['v2', 'dau-goi', 2]]);
    expect(mocks.replace).toHaveBeenCalledWith('/thanh-toan');
  });

  it('giỏ khách đã đầy dòng: báo tại chỗ, không rời trang, món chờ còn nguyên', async () => {
    for (let i = 0; i < 30; i++) addGuestLine({ variationId: `x${i}`, slug: 'mon-khac', quantity: 1 });
    rememberPendingAdd({ variationId: 'v2', quantity: 1, slug: 'dau-goi' });
    const c = await open('/san-pham/dau-goi');
    click(button(c)!);
    await flush();
    expect(c.querySelector('[role="alert"]')!.textContent).toBe('Giỏ chưa đăng nhập giữ tối đa 30 món. Đăng nhập để thêm tiếp.');
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_KEY)).not.toBeNull();
  });

  it('trình duyệt không ghi được giỏ: báo tại chỗ, không đưa khách sang thanh toán trống', async () => {
    rememberPendingAdd({ variationId: 'v2', quantity: 1, slug: 'dau-goi' });
    const c = await open('/san-pham/dau-goi');
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    click(button(c)!);
    await flush();
    set.mockRestore();
    expect(c.querySelector('[role="alert"]')!.textContent).toBe('Chưa thêm được vào giỏ. Bạn thử lại nhé.');
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_KEY)).not.toBeNull();
  });

  it.each([
    ['cờ mua không đăng nhập tắt', { webGuestCheckoutEnabled: false, webGuestCartEnabled: true }],
    ['cờ giỏ khách tắt', { webGuestCheckoutEnabled: true, webGuestCartEnabled: false }],
    ['API cũ không trả cờ', {}],
  ])('%s: không có nút', async (_n, cfg) => {
    addGuestLine({ variationId: 'v1', slug: 'dau-goi', quantity: 1 });
    expect(button(await open('/thanh-toan', cfg))).toBeNull();
  });

  it.each([
    ['tự mở trang đăng nhập', undefined],
    ['thanh toán báo đơn này phải đăng nhập', '/thanh-toan?can-dang-nhap=1'],
    ['tới từ tài khoản', '/tai-khoan'],
    ['tới từ trang chuyển khoản của đơn đã đặt', '/thanh-toan/chuyen-khoan/TUBU1'],
    ['nơi quay lại ngoài site', 'https://evil.com/gio-hang'],
    ['tới từ trang món để làm việc khác (không có món đang mua dở)', '/san-pham/dau-goi'],
  ])('%s: không có nút dù giỏ còn món', async (_n, from) => {
    addGuestLine({ variationId: 'v1', slug: 'dau-goi', quantity: 1 });
    expect(button(await open(from))).toBeNull();
  });

  it('đăng nhập để đặt định kỳ (nơi quay lại có tham số): không có nút dù trước đó có món mua dở của cùng trang', async () => {
    rememberPendingAdd({ variationId: 'v2', quantity: 1, slug: 'dau-goi' });
    expect(button(await open('/san-pham/dau-goi?tiep=dinh-ky'))).toBeNull();
  });

  it('món đang chờ thuộc trang khác: không có nút', async () => {
    rememberPendingAdd({ variationId: 'v2', quantity: 1, slug: 'sua-tam' });
    expect(button(await open('/san-pham/dau-goi'))).toBeNull();
  });

  it('giỏ trống: không có nút', async () => {
    expect(button(await open('/thanh-toan'))).toBeNull();
  });

  it.each([
    ['đang khôi phục phiên', { initialized: false, status: 'idle' }],
    ['đã đăng nhập', { initialized: true, status: 'authenticated' }],
  ])('%s: không có nút', async (_n, auth) => {
    addGuestLine({ variationId: 'v1', slug: 'dau-goi', quantity: 1 });
    Object.assign(mocks.auth, auth);
    expect(button(await open('/thanh-toan'))).toBeNull();
  });

  it('đăng nhập web đang tạm ngưng: vẫn có nút mua', async () => {
    addGuestLine({ variationId: 'v1', slug: 'dau-goi', quantity: 1 });
    mocks.auth.zaloLoginConfigured = false;
    const c = await open('/thanh-toan', { ...ON, emailLoginConfigured: false, googleLoginConfigured: false });
    expect(c.textContent).toContain('tạm ngưng');
    click(button(c)!);
    expect(mocks.replace).toHaveBeenCalledWith('/thanh-toan');
  });
});
