// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => {
  class FakeNotFound extends Error {}
  return { get: vi.fn(), FakeNotFound };
});

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/cam-nang/video/clip-1',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: null, retrySession: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/core-http-server', () => ({
  ApiNotFoundError: mocks.FakeNotFound,
  createServerHttp: () => ({ get: mocks.get }),
}));

import ClipPage, { generateMetadata, revalidate } from './page';

const CLIP = {
  id: 'clip-1',
  mp4Url: 'https://video.test/clips/2026/12/clip-1.mp4',
  posterUrl: 'https://video.test/clips/2026/12/clip-1.jpg',
  durationSec: 65,
  title: 'Mẹo ngâm rau củ bằng nước vo gạo',
  caption: 'Ngâm rau củ vào nước vo gạo vài phút rồi xả lại nhiều lần với nước sạch, rau tươi và gọn hơn, bé ăn cũng yên tâm hơn nhiều.',
  indexable: true,
  publishedAt: '2026-12-01T03:00:00.000Z',
  products: [
    { id: 'p1', slug: 'nuoc-rua-rau', name: 'Nước rửa rau củ', price: 50_000, salePrice: null, image: null },
    { id: 'p2', slug: 'ro-ngam-rau', name: 'Rổ ngâm rau', price: 30_000, salePrice: 25_000, image: null },
  ],
};

const params = Promise.resolve({ id: 'clip-1' });
const html = async () => {
  const el = (await ClipPage({ params })) as ReactElement;
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

beforeEach(() => {
  mocks.get.mockReset();
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/clips/clip-1') return CLIP;
    throw new mocks.FakeNotFound(path);
  });
});
afterEach(() => vi.clearAllMocks());

describe('/cam-nang/video/[id] — trang xem video (server)', () => {
  it('dựng sẵn ở server: h1 là tiêu đề, video chỉ có ảnh bìa và preload none (bấm mới tải), chú thích, thẻ sản phẩm', async () => {
    const box = await html();
    expect(box.querySelectorAll('h1')).toHaveLength(1);
    expect(box.querySelector('h1')!.textContent).toBe(CLIP.title);
    const video = box.querySelector('video')!;
    expect(video.getAttribute('preload')).toBe('none');
    expect(video.getAttribute('poster')).toBe(CLIP.posterUrl);
    expect(video.hasAttribute('autoplay')).toBe(false);
    expect(box.querySelector('button[aria-label="Phát video: Mẹo ngâm rau củ bằng nước vo gạo"]')).not.toBeNull();
    expect(box.textContent).toContain(CLIP.caption);
    const products = box.querySelector('[data-testid="clip-products"]')!;
    expect(products.querySelectorAll('[data-testid="catalog-grid"] > li')).toHaveLength(2);
    expect(revalidate).toBe(300);
  });

  it('JSON-LD VideoObject: tên, mô tả, ảnh bìa, ngày đăng, độ dài ISO 8601, địa chỉ tệp; BreadcrumbList có Video mẹo', async () => {
    const box = await html();
    const ld = JSON.parse(box.querySelector('script[type="application/ld+json"]')!.textContent!);
    const [video, crumbs] = ld['@graph'];
    expect(video['@type']).toBe('VideoObject');
    expect(video.name).toBe(CLIP.title);
    expect(video.description).toBe(CLIP.caption);
    expect(video.thumbnailUrl).toEqual([CLIP.posterUrl]);
    expect(video.uploadDate).toBe(CLIP.publishedAt);
    expect(video.duration).toBe('PT1M5S');
    expect(video.contentUrl).toBe(CLIP.mp4Url);
    expect(crumbs.itemListElement.map((c: { name: string }) => c.name)).toEqual(['Trang chủ', 'Cẩm nang', 'Video mẹo', CLIP.title]);
  });

  it('metadata video đủ chữ: canonical tự trỏ, og video với ảnh bìa, không noindex', async () => {
    const meta = await generateMetadata({ params });
    expect(meta.title).toBe(CLIP.title);
    expect(meta.alternates).toEqual({ canonical: '/cam-nang/video/clip-1' });
    expect(meta.robots).toBeUndefined();
    const og = meta.openGraph as Record<string, unknown>;
    expect(og.type).toBe('video.other');
    expect(og.images).toEqual([{ url: CLIP.posterUrl, alt: CLIP.title }]);
  });

  it('video chưa đủ chữ (indexable = false): vẫn mở được nhưng noindex, không canonical, không JSON-LD', async () => {
    mocks.get.mockResolvedValue({ ...CLIP, indexable: false });
    const meta = await generateMetadata({ params });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toBeUndefined();
    const box = await html();
    expect(box.querySelector('script[type="application/ld+json"]')).toBeNull();
    expect(box.querySelector('h1')!.textContent).toBe(CLIP.title);
  });

  it('video nháp, hẹn giờ chưa tới hay không có (API 404): trang 404, metadata noindex; API lỗi tạm thì ném', async () => {
    const missing = Promise.resolve({ id: 'khong-co' });
    await expect(ClipPage({ params: missing })).rejects.toThrow('NEXT_NOT_FOUND');
    const meta = await generateMetadata({ params: missing });
    expect(meta.robots).toEqual({ index: false, follow: true });
    mocks.get.mockRejectedValueOnce(new Error('503'));
    await expect(ClipPage({ params })).rejects.toThrow('503');
  });

  it('không gắn sản phẩm nào thì không có khối sản phẩm; thiếu tiêu đề thì dùng chú thích', async () => {
    mocks.get.mockResolvedValue({ ...CLIP, title: '', products: [] });
    const box = await html();
    expect(box.querySelector('[data-testid="clip-products"]')).toBeNull();
    expect(box.querySelector('h1')!.textContent).toBe(CLIP.caption);
  });
});
