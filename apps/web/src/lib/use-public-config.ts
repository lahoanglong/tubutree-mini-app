'use client';

import { useQuery } from '@tanstack/react-query';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { coreHttp } from './core-http';

/**
 * Các con số nghiệp vụ do BE cấu hình. Giá trị mặc định chỉ dùng khi request chưa về (hoặc lỗi mạng) để UI không nhấp nháy;
 * BE vẫn là nguồn sự thật khi tính tiền.
 */
export const PUBLIC_CONFIG_FALLBACK: PublicConfig = {
  freeshipThreshold: 199_000,
  subscribeDiscountPct: 0.12,
  affiliateWalletMultiplier: 1.5,
  cashbackHoldDays: 30,
  waste: { enabled: false, dropoff: false, mailin: false, pickup: false },
  // Không hứa ngày giao khi server chưa xác nhận cấu hình.
  shippingEta: null,
};

/** API cũ chưa trả `waste` → lấy cờ tắt từ fallback. */
export function resolvePublicConfig(data: PublicConfig | undefined): PublicConfig {
  return data ? { ...data, waste: data.waste ?? PUBLIC_CONFIG_FALLBACK.waste } : PUBLIC_CONFIG_FALLBACK;
}

/** `isLoaded` = số liệu đến từ server thật; màn nào hứa một con số cụ thể với khách nên chờ `isLoaded`. */
/** `initial`: bản dựng sẵn ở server, chỉ làm placeholder (không vào cache) để lần dựng đầu có cờ thật mà vẫn tải lại bản mới. */
/** `opts.enabled === false`: không tự gọi máy chủ, chỉ đọc bản đã có trong bộ nhớ đệm (cho thành phần chỉ cần cờ khi khách chưa đăng nhập). */
export function usePublicConfig(initial?: PublicConfig, opts?: { enabled?: boolean }): PublicConfig & { isLoaded: boolean; isPending: boolean } {
  const q = useQuery({
    ...publicConfigQuery(coreHttp),
    staleTime: 5 * 60_000,
    ...(initial ? { placeholderData: initial } : {}),
    ...(opts?.enabled === false ? { enabled: false } : {}),
  });
  return { ...resolvePublicConfig(q.data), isLoaded: q.data != null, isPending: q.isPending };
}

/**
 * Bình luận bài Cẩm nang đang bật (`articles.comments_enabled`, qua cấu hình công khai). Đóng khi chưa biết hay API cũ không trả khoá: không gọi API bình luận,
 * nên cờ tắt không còn sinh request 404 (và dòng đỏ trong console) trên mọi trang danh sách và trang bài.
 */
export function useArticleCommentsEnabled(): boolean {
  const cfg = usePublicConfig();
  return cfg.isLoaded && cfg.articleCommentsEnabled === true;
}

/** Địa điểm biên tập trong Cẩm nang đang bật (`articles.places_enabled`). Đóng khi chưa biết: quản trị không có bảng Địa điểm và không gọi API của nó. */
export function useArticlePlacesEnabled(): boolean {
  const cfg = usePublicConfig();
  return cfg.isLoaded && cfg.articlePlacesEnabled === true;
}

/** Đóng khi chưa biết: lối vào AI chỉ hiện sau khi server xác nhận bật. */
export function useAiAdvisorEnabled(): boolean {
  const cfg = usePublicConfig();
  return cfg.isLoaded && cfg.aiAdvisorEnabled === true;
}

/** Mini App đã Live trên Zalo (`miniapp.live_enabled`). Đóng khi chưa biết: web không hiện link mở Mini App cho tới khi server xác nhận bật. */
export function useMiniappLive(): boolean {
  const cfg = usePublicConfig();
  return cfg.isLoaded && cfg.miniappLiveEnabled === true;
}
