import { ImageResponse } from 'next/og';
import { getOpenWheel } from '@/lib/api';
import { defaultOgImage, loadOgFont, OG_SIZE, pngHeaders } from '@/lib/og-assets';
import { WHEEL_SHARE_VARIANT, wheelShareText, wheelShareVersion } from '@/lib/wheel-share-meta';
import { WheelShareCardImage } from './share-card';

export const dynamic = 'force-dynamic';

/** Ảnh vừa dựng, nhớ theo nội dung thẻ: chỉ một sự kiện mở tại một thời điểm nên một ô là đủ, gọi dồn dập không dựng lại. */
let last: { version: string; png: Promise<ArrayBuffer> } | null = null;

/**
 * Ảnh chia sẻ của /quay-qua. Không có sự kiện mở, API lỗi hay dựng hỏng đều ra ảnh mặc định với mã 200.
 * Không đọc `?v=`: tham số đó chỉ để Facebook, Zalo tải lại khi nội dung thẻ đổi.
 */
export async function GET(): Promise<Response> {
  try {
    const wheel = await getOpenWheel();
    if (!wheel) return await defaultOgImage();
    const version = wheelShareVersion(wheel);
    if (last?.version !== version) {
      const png = loadOgFont().then((data) =>
        new ImageResponse(<WheelShareCardImage wheel={wheel} {...wheelShareText(wheel, WHEEL_SHARE_VARIANT)} />, {
          ...OG_SIZE,
          fonts: [{ name: 'BeVietnam', data, weight: 600, style: 'normal' }],
        }).arrayBuffer(),
      );
      last = { version, png };
    }
    return new Response(await last.png, { headers: pngHeaders(300) });
  } catch (err) {
    last = null;
    console.error('quay-qua/anh-chia-se: dùng ảnh mặc định', err);
    return await defaultOgImage();
  }
}
