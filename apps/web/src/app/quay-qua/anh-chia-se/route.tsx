import { ImageResponse } from 'next/og';
import { getOpenWheel } from '@/lib/api';
import { defaultOgImage, loadOgFont, OG_SIZE, pngHeaders } from '@/lib/og-assets';
import { WHEEL_SHARE_VARIANT, wheelShareText, wheelShareVersion, type OpenWheel } from '@/lib/wheel-share-meta';
import { WheelShareCardImage } from './share-card';

export const dynamic = 'force-dynamic';

interface Drawn {
  version: string;
  endsAt: number;
  png: Promise<ArrayBuffer>;
}

/** Ảnh vừa dựng, nhớ theo nội dung thẻ: chỉ một sự kiện mở tại một thời điểm nên một ô là đủ, gọi dồn dập không dựng lại. */
let last: Drawn | null = null;

function draw(wheel: OpenWheel): Drawn {
  const version = wheelShareVersion(wheel);
  if (last?.version === version) return last;
  const png = loadOgFont().then((data) =>
    new ImageResponse(<WheelShareCardImage wheel={wheel} {...wheelShareText(wheel, WHEEL_SHARE_VARIANT)} />, {
      ...OG_SIZE,
      fonts: [{ name: 'BeVietnam', data, weight: 600, style: 'normal' }],
    }).arrayBuffer(),
  );
  last = { version, endsAt: Date.parse(wheel.event.endsAt), png };
  return last;
}

/**
 * Ảnh chia sẻ của /quay-qua. Không có sự kiện mở, API lỗi hay dựng hỏng đều ra ảnh mặc định với mã 200. Riêng API lỗi mà đã có ảnh của sự
 * kiện chưa hết giờ thì trả ảnh đó: bot vừa đọc trang lúc API còn tốt, trả ảnh mặc định là Facebook và Zalo nhớ ảnh sai dưới địa chỉ này.
 * Không đọc `?v=`: tham số đó chỉ để Facebook, Zalo tải lại khi nội dung thẻ đổi.
 */
export async function GET(): Promise<Response> {
  let drawn: Drawn | null;
  try {
    const wheel = await getOpenWheel();
    drawn = wheel && draw(wheel);
  } catch (err) {
    console.error('quay-qua/anh-chia-se: không đọc được sự kiện', err);
    drawn = last && Date.now() < last.endsAt ? last : null;
  }
  if (!drawn) return defaultOgImage();
  try {
    return new Response(await drawn.png, { headers: pngHeaders(300) });
  } catch (err) {
    if (last === drawn) last = null;
    console.error('quay-qua/anh-chia-se: dựng ảnh hỏng, dùng ảnh mặc định', err);
    return defaultOgImage();
  }
}
