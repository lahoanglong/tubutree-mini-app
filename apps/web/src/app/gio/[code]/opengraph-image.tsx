import { ImageResponse } from 'next/og';
import { defaultOgImage, loadOgFont, OG_SIZE, pngHeaders } from '@/lib/og-assets';
import { fetchOgImage } from '@/lib/og-image-fetch';
import { loadSharedCart } from './load';
import { OG_MAX_THUMBS, SharedCartOgCard } from './og-card';

export const alt = 'Giỏ hàng được gửi trên Tubu Tree';
export const size = OG_SIZE;
export const contentType = 'image/png';
export const dynamic = 'force-dynamic';

/** Mọi lỗi và link không còn dùng được đều ra ảnh mặc định với mã 200: Zalo gặp 500 thì hiện link trơn không ảnh. */
export default async function Image({ params }: { params: Promise<{ code: string }> }): Promise<Response> {
  try {
    const cart = await loadSharedCart((await params).code);
    if (cart.state !== 'open') return await defaultOgImage();
    const { items } = cart.share;
    // Món còn mua được lên trước; ảnh nào tải lỗi thì bỏ, thẻ vẫn đủ chữ.
    const sources = [...items].sort((a, b) => Number(b.available > 0) - Number(a.available > 0)).flatMap((i) => i.thumbnail ?? []);
    const [font, ...thumbs] = await Promise.all([loadOgFont(), ...sources.slice(0, OG_MAX_THUMBS).map((src) => fetchOgImage(src))]);
    const thumbnails = thumbs.filter((t): t is string => t !== null);
    if (thumbnails.length === 0) return await defaultOgImage();
    // Đợi đủ byte trong try: ImageResponse chỉ dựng khi có người đọc thân, lỗi lúc đó nằm ngoài hàm này.
    const png = await new ImageResponse(<SharedCartOgCard count={items.length} thumbnails={thumbnails} />, {
      ...OG_SIZE,
      fonts: [{ name: 'BeVietnam', data: font, weight: 600, style: 'normal' }],
    }).arrayBuffer();
    return new Response(png, { headers: pngHeaders(300) });
  } catch (err) {
    console.error('gio/opengraph-image: dùng ảnh mặc định', err);
    return await defaultOgImage();
  }
}
