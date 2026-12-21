import { describe, expect, it, vi } from 'vitest';
import { wheelShareMetadata } from './wheel-share-meta';

const SPIN = 'ckspin0000000000000001';
const card = { prize: 'Ly tre', themeKey: 'christmas', eventTitle: 'Vòng quay Giáng Sinh 2026', image: 'https://cdn.example.vn/ly-tre.jpg' };

describe('wheelShareMetadata — thẻ chia sẻ của trang /su-kien/<slug>', () => {
  it('có mã lượt trúng: tiêu đề "Mình vừa trúng <quà> ở Vòng quay Giáng sinh Tubu Tree", ảnh quà, không có gì của khách', async () => {
    const load = vi.fn().mockResolvedValue(card);
    const meta = await wheelShareMetadata('christmas-2026', SPIN, load);
    expect(load).toHaveBeenCalledWith('christmas-2026', SPIN);
    const title = 'Mình vừa trúng Ly tre ở Vòng quay Giáng sinh Tubu Tree';
    expect(meta.title).toEqual({ absolute: title });
    expect(meta.robots).toEqual({ index: false });
    expect(meta.openGraph).toMatchObject({ title, description: 'Vào quay thử vận may cùng mình nhé!', siteName: 'Tubu Tree', images: [{ url: card.image, alt: 'Ly tre' }] });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', title, images: [card.image] });
    expect(JSON.stringify(meta)).not.toMatch(/ref=|KHACH|09\d{8}/);
  });

  it('quà không có ảnh (máy chủ đã thử ảnh sự kiện): ảnh chia sẻ mặc định của web', async () => {
    const meta = await wheelShareMetadata('christmas-2026', SPIN, async () => ({ ...card, image: null }));
    expect(meta.openGraph).toMatchObject({ images: [{ url: '/opengraph-image.png' }] });
  });

  it('không có mã, mã sai khuôn, không tìm thấy, API lỗi: thẻ chung, không gọi API khi mã sai', async () => {
    const load = vi.fn();
    const plain = { title: 'Quay quà', robots: { index: false } };
    expect(await wheelShareMetadata('christmas-2026', undefined, load)).toEqual(plain);
    expect(await wheelShareMetadata('christmas-2026', ['a', 'b'], load)).toEqual(plain);
    expect(await wheelShareMetadata('christmas-2026', '0912345678', load)).toEqual(plain);
    expect(load).not.toHaveBeenCalled();
    expect(await wheelShareMetadata('christmas-2026', SPIN, async () => null)).toEqual(plain);
    expect(await wheelShareMetadata('christmas-2026', SPIN, async () => Promise.reject(new Error('api down')))).toEqual(plain);
  });
});
