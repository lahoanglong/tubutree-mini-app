import { cache } from 'react';
import { headers } from 'next/headers';
import type { CartShareDTO } from '@tubutree/shared-types';
import { getCartShare } from '@tubutree/app-core/api/cart-share';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { isCartShareCode } from '@tubutree/app-core/commerce/cart-share';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';

/** Không lưu đệm: Next trả bản cũ cho lượt mở đầu tiên dù đã quá hạn, mà lượt đó thường là máy quét của Zalo, và Zalo giữ luôn bản xem trước hỏng. */
const CONFIG_REVALIDATE_S = 0;
const TIMEOUT_MS = 5000;

export type SharedCart = { state: 'off' } | { state: 'gone' } | { state: 'open'; share: CartShareDTO };

/** IP khách thật là phần tử CUỐI của X-Forwarded-For (proxy phía mình nối vào cuối); API đếm lượt dò mã theo nó thay vì theo IP máy chủ web. */
async function clientHeader(): Promise<Record<string, string> | undefined> {
  const ip = (await headers()).get('x-forwarded-for')?.split(',').pop()?.trim();
  return ip && /^[0-9a-fA-F:.]{2,64}$/.test(ip) ? { 'x-short-link-client': ip } : undefined;
}

/** Nạp một lần cho cả trang và metadata. Giá và tồn không lưu đệm: trang hứa "giá hôm nay". Lỗi tạm của API ném ra để hiện trang lỗi, không nói nhầm là link hỏng. */
export const loadSharedCart = cache(async (code: string): Promise<SharedCart> => {
  const cfg = await getPublicConfig(createServerHttp({ revalidate: CONFIG_REVALIDATE_S, timeoutMs: TIMEOUT_MS })).catch(() => null);
  if (cfg?.cartShareEnabled !== true) return { state: 'off' };
  if (!isCartShareCode(code)) return { state: 'gone' };
  try {
    return { state: 'open', share: await getCartShare(createServerHttp({ revalidate: 0, timeoutMs: TIMEOUT_MS }), code, await clientHeader()) };
  } catch (err) {
    if (err instanceof ApiNotFoundError) return { state: 'gone' };
    throw err;
  }
});
