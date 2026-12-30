import type { HttpClient } from '../http';

export type WheelPrizeType = 'PHYSICAL_GIFT' | 'VOUCHER' | 'POINTS' | 'EXTRA_SPIN' | 'NONE';

export interface WheelMission {
  code: string;
  title: string;
  url: string | null;
  sub: string;
  kind: 'done' | 'claim' | 'open' | 'go';
  label: string;
  to?: 'products' | 'checkin' | 'invite';
  /** Nhiệm vụ kênh đã bấm mở: số mili giây còn phải chờ. null = chưa mở (hoặc không phải nhiệm vụ kênh). */
  waitMs: number | null;
}

export interface WheelMissionGroup {
  title: string;
  collapsed: boolean;
  items: WheelMission[];
}

export interface WheelGift {
  id: string;
  label: string;
  status: 'AVAILABLE' | 'IN_CART' | 'REDEEMED' | 'EXPIRED' | 'CANCELLED';
  expiresAt: string;
  live: boolean;
  sub: string;
  /** Ảnh món. API cũ chưa trả → vẽ hộp quà. */
  imageUrl?: string | null;
  /** Trang món; null khi món đang ẩn hay chưa duyệt. */
  slug?: string | null;
}

export interface WheelState {
  event: {
    slug: string;
    title: string;
    themeKey: string;
    color: string | null;
    hero: string;
    accent: string;
    bannerImage: string | null;
    /** API cũ chưa trả → không vẽ dòng ngày dưới tên sự kiện. */
    startsAt?: string;
    endsAt: string;
    /** Sự kiện có nhiệm vụ điểm danh hằng ngày (cho dòng phụ dưới tên sự kiện). */
    dailyCheckin?: boolean;
    rules: string[];
    open: boolean;
    /** Số ngày giữ quà hiện vật. API cũ chưa trả → không nêu số ngày. */
    giftClaimExpireDays?: number;
    /** Lượt chào mừng mỗi SĐT (nhiệm vụ LOGIN_BONUS); 0 khi tắt. API cũ chưa trả → không nêu số lượt. */
    welcomeTickets?: number;
  };
  prizes: {
    id: string;
    label: string;
    type: WheelPrizeType;
    d: string;
    angle: number;
    text: string;
    fill: string;
    /** Nhãn ngắn do admin đặt (dòng ngăn bằng "/"). API cũ chưa trả hoặc trống → rút gọn từ `label`. */
    shortLabel?: string | null;
    /** Ảnh sản phẩm của quà hiện vật. API cũ chưa trả hoặc không phải hiện vật → vẽ icon theo loại giải. */
    imageUrl?: string | null;
    /** Đường dẫn món quà, chỉ khi món đang bán. API cũ chưa trả → thẻ quà không bấm được. */
    slug?: string | null;
  }[];
  milestones: { at: number; name: string; labels: string[]; opened: boolean }[];
  me: null | {
    tickets: number;
    spins: number;
    groups: WheelMissionGroup[];
    gifts: WheelGift[];
    /** Tài khoản không có cả Zalo lẫn số điện thoại: chưa quay được. */
    needsPhone?: boolean;
    /** Sự kiện chỉ cho tài khoản Zalo quay mà tài khoản này đăng nhập kiểu khác (email, Google). */
    needsZalo?: boolean;
  };
}

/** Nguồn khách vào trang quay, đọc từ link (?src, utm_*, ref). Máy chủ bỏ giá trị sai khuôn. */
export interface WheelAttribution {
  source?: string;
  campaign?: string;
  medium?: string;
  ref?: string;
  platform?: 'web' | 'miniapp';
}

export interface WheelResult {
  id: string;
  prizeId: string;
  label: string;
  type: WheelPrizeType;
  line: string;
  /** Ảnh sản phẩm thật của quà hiện vật (quà gắn productId). API chưa trả hay quà không phải hiện vật → thẻ trúng vẽ hộp quà. */
  imageUrl?: string | null;
}

export interface WheelOutcome {
  result: WheelResult;
  state: WheelState;
}

export interface EventGift {
  claimId: string;
  label: string;
  productName: string;
  imageUrl: string | null;
  slug?: string | null;
  /** Giá đang bán của món, chỉ để gạch ngang trước "0đ"; không vào phép tính nào. API cũ chưa trả → chỉ ghi 0đ. */
  listPrice?: number | null;
  expiresAt: string;
  freeshipThresholdVnd: number;
  flatFee: number;
  freeLine: string;
  /** `{0}` = số tiền còn thiếu, `{1}` = phí giao; app điền bằng cách định dạng tiền của nó. */
  moreLine: string;
}

export interface EventGiftSuggestion {
  variationId: string;
  name: string;
  price: number;
  imageUrl: string | null;
}

export interface CartEventGift {
  gift: EventGift | null;
  suggestions: EventGiftSuggestion[];
  /** Quà vẫn của khách nhưng kho đang hết: `gift` là null, giỏ hiện `line` thay vì ẩn quà. API cũ không trả. */
  outOfStock?: { claimId: string; label: string; line: string };
}

export const CART_EVENT_GIFT_KEY = ['event-wheel', 'cart-gift'] as const;

const at = (slug: string) => `/event-wheel/events/${encodeURIComponent(slug)}`;

/** `endsAt` chỉ có khi đang có sự kiện mở; API cũ không trả. */
export const fetchActiveWheel = (http: HttpClient) => http.get<{ slug: string | null; endsAt?: string }>('/event-wheel/active');
export const fetchWheel = (http: HttpClient, slug: string) => http.get<WheelState>(at(slug));
export const enterWheel = (http: HttpClient, slug: string) => http.post<WheelState & { welcomeText: string }>(`${at(slug)}/enter`);
export const spinWheel = (http: HttpClient, slug: string, key: string, from: WheelAttribution = {}) =>
  http.post<WheelOutcome>(`${at(slug)}/spin`, { ...from, key });
export const openWheelChest = (http: HttpClient, slug: string, milestone: number) => http.post<WheelOutcome>(`${at(slug)}/chests/${milestone}`);
export const startWheelMission = (http: HttpClient, slug: string, code: string) => http.post<WheelState>(`/event-wheel/missions/${encodeURIComponent(code)}/start`, { slug });
export const claimWheelMission = (http: HttpClient, slug: string, code: string) => http.post<WheelState>(`/event-wheel/missions/${encodeURIComponent(code)}/claim`, { slug });
export const setWheelGiftInCart = (http: HttpClient, claimId: string, on: boolean, from: WheelAttribution = {}) =>
  http.post<{ ok: true }>(`/event-wheel/gifts/${encodeURIComponent(claimId)}/cart`, { ...from, on });
/** Quà còn hạn của khách, đọc được cả khi vòng quay đã đóng (sự kiện hết, về nháp hoặc cờ tắt). */
export const fetchWheelGifts = (http: HttpClient) => http.get<{ gifts: WheelGift[] }>('/event-wheel/gifts');
export const fetchCartEventGift = (http: HttpClient) => http.get<CartEventGift>('/event-wheel/cart-gift');
