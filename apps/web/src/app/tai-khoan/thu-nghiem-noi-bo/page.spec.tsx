// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

// Cùng ý nghĩa internal-preview.tsx của Mini App: khách thường không thấy gì, người có quyền thấy hàng của khu.

const mocks = vi.hoisted(() => ({
  phase: 'authenticated' as 'authenticated' | 'guest' | 'loading' | 'unavailable',
  get: vi.fn(),
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ retrySession: vi.fn() }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));

import InternalPreviewPage from './page';

const card = (id: string, name: string) => ({ id, slug: `sp-${id}`, brand: 'Tubu', name, thumbnail: null, basePrice: 100000, salePrice: null, isFeatured: false, inStock: true });

const serve = (status: { eligible: boolean; zones: string[] }, byZone: Record<string, unknown[]> = {}) =>
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/zones/internal-preview') return status;
    const m = /^\/zones\/internal-preview\/([a-z]+)\/products$/.exec(path);
    if (m) return { data: byZone[m[1]!] ?? [], page: 1, limit: 24, total: 0, totalPages: 0 };
    throw new Error(`lời gọi lạ ${path}`);
  });

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<InternalPreviewPage />);
  mounted.push(r);
  await flush(4);
  return r.container;
};

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.get.mockReset();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/tai-khoan/thu-nghiem-noi-bo', () => {
  it('khách chưa đăng nhập: bắt đăng nhập, không gọi API nào', async () => {
    mocks.phase = 'guest';
    const c = await mount();
    expect(c.textContent).toContain('Đăng nhập');
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it('không có quyền: trang trống, không gọi API lấy hàng', async () => {
    serve({ eligible: false, zones: [] });
    const c = await mount();
    expect(c.textContent).toContain('Chưa có khu nào để thử nghiệm.');
    expect(mocks.get.mock.calls.map((x) => x[0])).toEqual(['/zones/internal-preview']);
  });
  it('có quyền nhưng chưa khu nào khai gian hàng: trang trống', async () => {
    serve({ eligible: true, zones: [] });
    expect((await mount()).textContent).toContain('Chưa có khu nào để thử nghiệm.');
  });
  it('có quyền, một khu: hiện hàng của khu, không hiện thanh chọn khu', async () => {
    serve({ eligible: true, zones: ['food'] }, { food: [card('a', 'Cá thu một nắng')] });
    const c = await mount();
    expect(c.textContent).toContain('Cá thu một nắng');
    expect(c.querySelector('[role="region"][aria-label="Chọn khu"]')).toBeNull();
  });
  it('có quyền, hai khu: đổi khu thì gọi đúng khu đó', async () => {
    serve({ eligible: true, zones: ['food', 'flower'] }, { food: [card('a', 'Cá thu một nắng')], flower: [card('b', 'Bó hồng đỏ')] });
    const c = await mount();
    expect(c.textContent).toContain('Cá thu một nắng');
    const hoa = Array.from(c.querySelectorAll('button')).find((b) => b.textContent?.includes('Hoa'))!;
    await click(hoa);
    await flush(4);
    expect(c.textContent).toContain('Bó hồng đỏ');
    expect(mocks.get).toHaveBeenCalledWith('/zones/internal-preview/flower/products', expect.anything());
  });
  it('khu có quyền nhưng chưa có món đang bán: báo rỗng', async () => {
    serve({ eligible: true, zones: ['food'] }, { food: [] });
    expect((await mount()).textContent).toContain('Khu này chưa có món đang bán để thử.');
  });
});
