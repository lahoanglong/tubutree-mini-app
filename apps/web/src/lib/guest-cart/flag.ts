'use client';

import type { QueryClient } from '@tanstack/react-query';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { coreHttp } from '../core-http';
import { usePublicConfig } from '../use-public-config';

/** Thời gian tối đa chờ cấu hình công khai khi khách bấm mua lúc nó chưa về: quá hạn thì giữ hành vi cũ (sang đăng nhập). */
export const GUEST_CART_FLAG_WAIT_MS = 1_500;

/** Chỉ đúng boolean `true` từ máy chủ mới bật; API cũ không trả trường thì tắt. */
export function guestCartOn(cfg: Pick<PublicConfig, 'webGuestCartEnabled'> | null | undefined): boolean {
  return cfg?.webGuestCartEnabled === true;
}

/**
 * Cờ `web.guest_cart_enabled` cho màn đang vẽ. `pending` khi cấu hình đang tải lần đầu: trang giỏ chờ thay vì chớp tường đăng nhập rồi đổi
 * sang giỏ khách. Cấu hình lỗi thì coi như tắt (hành vi cũ).
 */
export function useGuestCartFlag(opts?: { enabled?: boolean }): { enabled: boolean; pending: boolean } {
  const cfg = usePublicConfig(undefined, opts);
  return { enabled: cfg.isLoaded && guestCartOn(cfg), pending: cfg.isPending };
}

/**
 * Trang sản phẩm: mạng 4G chậm thì cấu hình về sau khi nút mua đã hiện vài giây. Sang đăng nhập sớm là mất khách lạ, nên nút báo đang xử lý và chờ
 * lâu hơn mốc chung.
 */
export const GUEST_BUY_FLAG_WAIT_MS = 6_000;

/** Đọc cờ lúc khách bấm: lấy bản đã có trong bộ nhớ đệm, chưa có thì hỏi máy chủ nhưng chờ không quá `GUEST_CART_FLAG_WAIT_MS`. */
export async function guestCartFlagNow(qc: QueryClient, waitMs: number = GUEST_CART_FLAG_WAIT_MS): Promise<boolean> {
  return guestCartOn(await publicConfigNow(qc, waitMs));
}

/** Cả cấu hình công khai lúc khách bấm, cùng cách chờ; quá hạn hay lỗi thì null. */
export async function publicConfigNow(qc: QueryClient, waitMs: number): Promise<PublicConfig | null> {
  const cached = qc.getQueryData<PublicConfig>(publicConfigQuery(coreHttp).queryKey);
  if (cached) return cached;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  try {
    return await Promise.race([qc.ensureQueryData({ ...publicConfigQuery(coreHttp), staleTime: 5 * 60_000 }), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
