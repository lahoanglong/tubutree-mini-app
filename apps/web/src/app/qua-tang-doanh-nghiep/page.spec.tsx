// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/qua-tang-doanh-nghiep',
}));
vi.mock('@/lib/core-http-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-http-server')>()),
  createServerHttp: () => ({ get: mocks.get }),
}));

import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError } from '@/lib/core-http-server';
import CorporateGiftsPage, { generateMetadata } from './page';

const TIERS = [
  { minQty: 20, discountPct: 5 },
  { minQty: 50, discountPct: 8 },
  { minQty: 100, discountPct: 12 },
  { minQty: 300, discountPct: 15 },
];

beforeEach(() => {
  mocks.get.mockReset();
  vi.unstubAllEnvs();
});

describe('/qua-tang-doanh-nghiep', () => {
  it('cờ tắt (cấu hình không có b2bGifting): 404, metadata không lộ tên hay mô tả trang', async () => {
    mocks.get.mockResolvedValue({});
    await expect(CorporateGiftsPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(JSON.stringify(await generateMetadata())).not.toMatch(/doanh nghiệp|qua-tang/i);
  });

  it('API chưa lên lúc next build: dựng như đang tắt; lỗi tạm lúc chạy thì ném để Next giữ bản trước', async () => {
    mocks.get.mockRejectedValue(new ApiUnavailableError('/config/public', 503));
    await expect(CorporateGiftsPage()).rejects.toBeInstanceOf(ApiUnavailableError);
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    await expect(CorporateGiftsPage()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('image API cũ chưa có /config/public lúc next build: dựng như đang tắt, không hỏng bản build', async () => {
    mocks.get.mockRejectedValue(new ApiNotFoundError('/config/public'));
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    await expect(CorporateGiftsPage()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('form có nút gửi thật để phím Enter gửi được', async () => {
    mocks.get.mockResolvedValue({ b2bGifting: { tiers: TIERS } });
    const box = document.createElement('div');
    box.innerHTML = renderToStaticMarkup(await CorporateGiftsPage());
    expect(box.querySelectorAll('form button[type="submit"]')).toHaveLength(1);
  });

  it('cờ bật: HTML máy chủ có ngay bảng 5/8/12/15% và canonical', async () => {
    mocks.get.mockResolvedValue({ b2bGifting: { tiers: TIERS } });
    const html = renderToStaticMarkup(await CorporateGiftsPage());
    for (const text of ['20–49 phần', 'Giảm 5%', '50–99 phần', 'Giảm 8%', '100–299 phần', 'Giảm 12%', 'Từ 300 phần', 'Giảm 15%']) expect(html).toContain(text);
    const meta = await generateMetadata();
    expect(meta).toMatchObject({ title: 'Quà tặng doanh nghiệp', alternates: { canonical: '/qua-tang-doanh-nghiep' } });
    expect(meta.description).toMatch(/quà Tết/);
    expect(JSON.stringify(meta)).not.toMatch(/hộp quà/i);
  });
});
