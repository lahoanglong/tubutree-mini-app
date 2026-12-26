import type { CampaignLinkType } from '@tubutree/shared-types';
import type { HttpClient } from '../http';
import type { PageResponse, ProductCard } from './catalog';
import type { CouponDTO } from './loyalty';

export type CampaignPlacement = 'HOME_TOP' | 'OFFERS_TOP';
// Định nghĩa ở shared-types (một nguồn cho API và app); giữ tên export cũ.
export type { CampaignLinkType };
export type CampaignAudience = 'ALL' | 'NEW' | 'RETURNING';

/** Một banner đang chạy (`GET /campaigns`, cũng là khối `campaigns` của `GET /home`). `image` luôn dùng được: API bỏ chiến dịch có ảnh hỏng. */
export interface CampaignBanner {
  id: string;
  slug: string;
  title: string;
  image: string;
  linkType: CampaignLinkType;
  linkValue: string | null;
  audience: CampaignAudience;
  startAt: string;
  endAt: string;
}

export interface CampaignCouponDTO {
  code: string;
  type: CouponDTO['type'];
  value: number;
  minOrder: number | null;
  maxDiscount: number | null;
  endAt: string;
}

/** `GET /campaigns/:slug`. `image` null khi ảnh không phục vụ được: trang vẫn mở để khách xem mã và sản phẩm. */
export interface CampaignDetail extends Omit<CampaignBanner, 'image'> {
  image: string | null;
  subtitle: string | null;
  productCount: number;
  coupons: CampaignCouponDTO[];
}

// Công khai và cache được: `anonymous` để khách đã đăng nhập không bị preflight CORS/refresh token vì dữ liệu không theo người.
export const fetchCampaigns = (http: HttpClient, placement: CampaignPlacement) =>
  http.get<CampaignBanner[]>('/campaigns', { query: { placement }, anonymous: true });

export const fetchCampaign = (http: HttpClient, slug: string) =>
  http.get<CampaignDetail>(`/campaigns/${encodeURIComponent(slug)}`, { anonymous: true });

export const fetchCampaignProducts = (http: HttpClient, slug: string, q: { page?: number; limit?: number } = {}) =>
  http.get<PageResponse<ProductCard>>(`/campaigns/${encodeURIComponent(slug)}/products`, {
    query: { ...(q.page ? { page: q.page } : {}), ...(q.limit ? { limit: q.limit } : {}) },
    anonymous: true,
  });

/** Trang landing Tết `/tet` (`GET /campaigns/tet-landing`): cờ tắt thì chỉ `enabled: false`, không có ngày hay mã. Chỉ web đọc. */
export interface TetLanding {
  enabled: boolean;
  /** Mốc kết thúc đếm ngược (ISO). */
  countdownTo: string | null;
  /** Mã công khai đang hiệu lực để lên banner; null = không banner. */
  coupon: CampaignCouponDTO | null;
  /** Cờ `campaign.tet_gift_sets_enabled`: trang vẽ bộ quà theo mức tiền và người nhận thay khối combo. Chỉ có ở landing Tết. */
  giftSets?: boolean;
  /** Hạn đặt để kịp nhận trước Tết (ISO); null = chưa đặt hoặc đã qua. API cũ không trả. */
  orderBy?: string | null;
}

// wave-preflight-ignore mock-api-fallback: chỉ web gọi, và chỉ ở máy chủ dựng trang /tet và sitemap (không có lời gọi phía trình duyệt, không có trong Mini App)
export const fetchTetLanding = (http: HttpClient) => http.get<TetLanding>('/campaigns/tet-landing', { anonymous: true });

/** Trang landing mùa lễ `/mua-le` (`GET /campaigns/holiday-landing`): cùng dạng với landing Tết, cờ tắt thì chỉ `enabled: false`. Chỉ web đọc. */
export type HolidayLanding = Omit<TetLanding, 'orderBy'> & {
  /** Cờ `event_wheel.enabled`: tắt (hoặc API cũ chưa trả) thì trang không nhắc và không mời quay quà. */
  wheelEnabled?: boolean;
};

// wave-preflight-ignore mock-api-fallback: chỉ web gọi, và chỉ ở máy chủ dựng trang /mua-le và sitemap (không có lời gọi phía trình duyệt, không có trong Mini App)
export const fetchHolidayLanding = (http: HttpClient) => http.get<HolidayLanding>('/campaigns/holiday-landing', { anonymous: true });

/** Khối 12.12 Trang chủ (`GET /campaigns/sale-1212`, tubu-w140): tắt hoặc quá hạn thì chỉ `enabled: false`. Chỉ gọi khi `PublicConfig.sale1212Enabled`. */
export interface Sale1212 {
  enabled: boolean;
  /** Hạn của khối (ISO); null khi tắt hay quá hạn. */
  endsAt: string | null;
  coupon: TetLanding['coupon'];
}
export const fetchSale1212 = (http: HttpClient) => http.get<Sale1212>('/campaigns/sale-1212', { anonymous: true });
