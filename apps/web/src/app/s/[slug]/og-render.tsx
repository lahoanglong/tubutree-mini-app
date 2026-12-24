import { ImageResponse } from 'next/og';
import { getStorefront } from '@/lib/api';
import { defaultOgImage, loadOgFont, OG_SIZE, pngHeaders } from '@/lib/og-assets';
import { fetchOgImage } from '@/lib/og-image-fetch';
import { ogCardData } from '@/lib/storefront-og';
import { StorefrontOgCard } from './og-card';

export { OG_SIZE };

/**
 * Ảnh chia sẻ của gian hàng. Mọi lỗi (API, font, tải ảnh, bộ dựng) và gian hàng không còn hiển thị đều ra ảnh mặc định với mã 200,
 * không bao giờ 500: trang gian hàng không còn og:image nào khác nên Zalo và Facebook sẽ không có ảnh xem trước.
 * Phải đợi bộ dựng ra đủ byte ngay trong hàm này: ImageResponse chỉ dựng khi có người đọc thân phản hồi, lỗi lúc đó nằm ngoài try.
 */
export async function renderStorefrontOgImage(params: { slug: string } | Promise<{ slug: string }>): Promise<Response> {
  try {
    const { slug } = await params;
    const sf = await getStorefront(slug);
    if (!sf) return await defaultOgImage();
    const data = ogCardData(sf);
    const [font, avatar, ...thumbs] = await Promise.all([
      loadOgFont(),
      data.avatar ? fetchOgImage(data.avatar) : null,
      ...data.thumbnails.map((src) => fetchOgImage(src)),
    ]);
    const images = { avatar, thumbnails: thumbs.filter((t): t is string => t !== null) };
    const png = await new ImageResponse(<StorefrontOgCard data={data} images={images} />, {
      ...OG_SIZE,
      fonts: [{ name: 'BeVietnam', data: font, weight: 600, style: 'normal' }],
    }).arrayBuffer();
    return new Response(png, { headers: pngHeaders(300) });
  } catch (err) {
    console.error('opengraph-image: dùng ảnh mặc định', err);
    return await defaultOgImage();
  }
}
