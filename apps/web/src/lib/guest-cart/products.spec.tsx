// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../client-api', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), apiFetch: mocks.apiFetch }));

import { ApiError } from '../client-api';
import { fetchGuestProduct, guestProductKey, useGuestCartProducts, type GuestProductState } from './products';

/** P-T-TG-WEB-GUEST-CART: tải chi tiết món trong giỏ khách (404 = đã gỡ, lỗi khác = cho thử lại). Fixture tự dựng. */
const PRODUCT = { id: 'p1', slug: 'tra-xanh', name: 'Trà xanh' };
let mounted: Rendered | null = null;
beforeEach(() => mocks.apiFetch.mockReset());
afterEach(() => { mounted?.unmount(); mounted = null; });

describe('fetchGuestProduct', () => {
  it('gọi đúng đường dẫn đã mã hoá, không gửi token (khách chưa đăng nhập)', async () => {
    mocks.apiFetch.mockResolvedValue(PRODUCT);
    expect(await fetchGuestProduct('tra xanh/đặc biệt')).toEqual(PRODUCT);
    expect(mocks.apiFetch).toHaveBeenCalledWith(`/products/${encodeURIComponent('tra xanh/đặc biệt')}`, { auth: false });
  });

  it('404 (sản phẩm đã gỡ): null; 500, 401 và lỗi mạng: ném nguyên để màn cho thử lại', async () => {
    mocks.apiFetch.mockRejectedValueOnce(new ApiError('gone', 404));
    expect(await fetchGuestProduct('x')).toBeNull();
    const e500 = new ApiError('boom', 500);
    mocks.apiFetch.mockRejectedValueOnce(e500);
    await expect(fetchGuestProduct('x')).rejects.toBe(e500);
    const e401 = new ApiError('auth', 401);
    mocks.apiFetch.mockRejectedValueOnce(e401);
    await expect(fetchGuestProduct('x')).rejects.toBe(e401);
    const net = new TypeError('Failed to fetch');
    mocks.apiFetch.mockRejectedValueOnce(net);
    await expect(fetchGuestProduct('x')).rejects.toBe(net);
  });

  it('khoá đệm theo slug', () => {
    expect(guestProductKey('a')).toEqual(['guest-cart-product', 'a']);
  });
});

function Probe({ slugs }: { slugs: string[] }) {
  const map = useGuestCartProducts(slugs);
  return <pre data-testid="s">{JSON.stringify([...map].map(([k, v]) => [k, v.status]))}</pre>;
}
let latest: ReadonlyMap<string, GuestProductState> | null = null;
function Capture({ slugs }: { slugs: string[] }) {
  latest = useGuestCartProducts(slugs);
  return null;
}
const states = () => JSON.parse(mounted!.container.querySelector('[data-testid="s"]')!.textContent!) as [string, string][];
const client = () => new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });

describe('useGuestCartProducts', () => {
  it('mỗi slug một yêu cầu; lúc chờ là loading; xong là ok kèm sản phẩm; 404 là missing', async () => {
    mocks.apiFetch.mockImplementation(async (...args: unknown[]) => {
      const path = String(args[0]);
      if (path.endsWith('gone')) throw new ApiError('gone', 404);
      return { ...PRODUCT, slug: path.split('/').pop() };
    });
    mounted = render(<Probe slugs={['a', 'gone']} />, client());
    expect(states()).toEqual([['a', 'loading'], ['gone', 'loading']]);
    await flush();
    expect(states()).toEqual([['a', 'ok'], ['gone', 'missing']]);
    expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
  });

  it('lỗi 500: thử lại đúng 1 lần rồi báo error kèm refetch; refetch gọi lại API', async () => {
    mocks.apiFetch.mockRejectedValue(new ApiError('boom', 500));
    mounted = render(<Capture slugs={['a']} />, client());
    await flush(10);
    expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
    const st = latest!.get('a')!;
    expect(st.status).toBe('error');
    mocks.apiFetch.mockResolvedValue(PRODUCT);
    (st as Extract<GuestProductState, { status: 'error' }>).refetch();
    await flush(10);
    expect(latest!.get('a')).toMatchObject({ status: 'ok' });
  });

  it('danh sách slug rỗng: Map rỗng, không gọi API; slug trùng lặp trong danh sách vẫn một khoá đệm', async () => {
    mocks.apiFetch.mockResolvedValue(PRODUCT);
    mounted = render(<Probe slugs={[]} />, client());
    await flush();
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    mounted.unmount();
    mounted = render(<Probe slugs={['a', 'a']} />, client());
    await flush();
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
  });

  it('dùng lại bản đệm trong 30 giây: mở lại giỏ không gọi lại API', async () => {
    mocks.apiFetch.mockResolvedValue(PRODUCT);
    const qc = client();
    mounted = render(<Probe slugs={['a']} />, qc);
    await flush();
    mounted.unmount();
    mounted = render(<Probe slugs={['a']} />, qc);
    await flush();
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
    expect(states()).toEqual([['a', 'ok']]);
  });
});
