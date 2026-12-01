// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => {
  class FakeNotFound extends Error {}
  return { get: vi.fn(), FakeNotFound };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/cam-nang/video' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn() } }));
vi.mock('@/lib/core-http-server', () => ({ ApiNotFoundError: mocks.FakeNotFound, createServerHttp: () => ({ get: mocks.get }) }));

import ClipListPage, { metadata } from './page';
import { clipIdRows, clipPath } from '@/lib/clips';

const clip = (n: number) => ({
  id: `clip-${n}`,
  mp4Url: `https://video.test/${n}.mp4`,
  posterUrl: `https://video.test/${n}.jpg`,
  durationSec: 30 + n,
  title: `Mẹo ${n}`,
  caption: '',
  indexable: false,
  publishedAt: '2026-12-01T03:00:00.000Z',
  products: [],
});

const render = async () => {
  const el = (await ClipListPage()) as ReactElement;
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

beforeEach(() => mocks.get.mockReset());
afterEach(() => vi.clearAllMocks());

describe('/cam-nang/video — lưới Video mẹo (server)', () => {
  it('trang 1 có trong HTML: mỗi thẻ là link tới trang video, có ảnh bìa dọc, độ dài và tiêu đề; còn video thì có nút "Xem thêm"', async () => {
    mocks.get.mockResolvedValue({ items: [clip(1), clip(2)], nextCursor: 'abc' });
    const box = await render();
    expect(mocks.get).toHaveBeenCalledWith('/clips', { query: { limit: '10' }, anonymous: true });
    expect(box.querySelector('h1')!.textContent).toBe('Video mẹo');
    const cards = box.querySelectorAll('[data-testid="clip-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0]!.getAttribute('href')).toBe('/cam-nang/video/clip-1');
    expect(cards[0]!.querySelector('img')!.getAttribute('src')).toBe('https://video.test/1.jpg');
    expect(cards[0]!.textContent).toContain('0:31');
    expect(cards[0]!.textContent).toContain('Mẹo 1');
    expect(box.textContent).toContain('Xem thêm');
  });

  it('hết video thì không có nút "Xem thêm"; video thiếu mp4 hay ảnh bìa hợp lệ không lên lưới', async () => {
    mocks.get.mockResolvedValue({ items: [clip(1), { ...clip(2), mp4Url: 'javascript:alert(1)' }], nextCursor: null });
    const box = await render();
    expect(box.querySelectorAll('[data-testid="clip-card"]')).toHaveLength(1);
    expect(box.textContent).not.toContain('Xem thêm');
  });

  it('chưa có video (hay API bản cũ trả 404): trang rỗng có lối xem sản phẩm, không ném lỗi', async () => {
    mocks.get.mockResolvedValue({ items: [], nextCursor: null });
    let box = await render();
    expect(box.textContent).toContain('Chưa có video nào');
    mocks.get.mockRejectedValueOnce(new mocks.FakeNotFound('/clips'));
    box = await render();
    expect(box.textContent).toContain('Chưa có video nào');
  });

  it('API lỗi tạm lúc chạy thì ném (Next giữ bản đã dựng thay vì lưu trang rỗng)', async () => {
    mocks.get.mockRejectedValueOnce(new Error('503'));
    await expect(ClipListPage()).rejects.toThrow('503');
  });

  it('metadata: canonical của chính trang; clipPath mã hoá id; clipIdRows bỏ dòng hỏng', () => {
    expect(metadata.alternates).toEqual({ canonical: '/cam-nang/video' });
    expect(clipPath('a b')).toBe('/cam-nang/video/a%20b');
    expect(clipIdRows([{ id: 'x', updatedAt: 'd' }, { id: '' }, { slug: 'y' }, null, 'z'])).toEqual([{ id: 'x', updatedAt: 'd' }]);
    expect(clipIdRows({ id: 'x' })).toEqual([]);
  });
});
