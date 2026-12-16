import type { HttpClient } from '../http';

export type WheelPrizeType = 'PHYSICAL_GIFT' | 'VOUCHER' | 'POINTS' | 'EXTRA_SPIN';

export interface WheelMission {
  code: string;
  title: string;
  url: string | null;
  reward: number;
  done: number;
  max: number;
  progress: number;
  target: number;
  claimable: boolean;
  /** Nhiệm vụ kênh đã bấm mở: số mili giây còn phải chờ. null = chưa mở (hoặc không phải nhiệm vụ kênh). */
  waitMs: number | null;
}

export interface WheelGift {
  id: string;
  label: string;
  status: 'AVAILABLE' | 'IN_CART' | 'REDEEMED' | 'EXPIRED' | 'CANCELLED';
  expiresAt: string;
}

export interface WheelState {
  event: {
    slug: string;
    title: string;
    themeKey: string;
    color: string | null;
    bannerImage: string | null;
    endsAt: string;
    rules: string[];
    open: boolean;
  };
  prizes: { id: string; label: string; type: WheelPrizeType }[];
  milestones: { at: number; labels: string[]; opened: boolean }[];
  me: null | { tickets: number; spins: number; missions: WheelMission[]; gifts: WheelGift[] };
}

export interface WheelResult {
  id: string;
  prizeId: string;
  label: string;
  type: WheelPrizeType;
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
  expiresAt: string;
  freeshipThresholdVnd: number;
  themeKey: string;
  flatFee: number;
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
}

export const CART_EVENT_GIFT_KEY = ['event-wheel', 'cart-gift'] as const;

const at = (slug: string) => `/event-wheel/events/${encodeURIComponent(slug)}`;

export const fetchActiveWheel = (http: HttpClient) => http.get<{ slug: string | null }>('/event-wheel/active');
export const fetchWheel = (http: HttpClient, slug: string) => http.get<WheelState>(at(slug));
export const enterWheel = (http: HttpClient, slug: string) => http.post<WheelState & { welcome: number }>(`${at(slug)}/enter`);
export const spinWheel = (http: HttpClient, slug: string, key: string) => http.post<WheelOutcome>(`${at(slug)}/spin`, { key });
export const openWheelChest = (http: HttpClient, slug: string, milestone: number) => http.post<WheelOutcome>(`${at(slug)}/chests/${milestone}`);
export const startWheelMission = (http: HttpClient, slug: string, code: string) => http.post<WheelState>(`/event-wheel/missions/${encodeURIComponent(code)}/start`, { slug });
export const claimWheelMission = (http: HttpClient, slug: string, code: string) => http.post<WheelState>(`/event-wheel/missions/${encodeURIComponent(code)}/claim`, { slug });
export const setWheelGiftInCart = (http: HttpClient, claimId: string, on: boolean) => http.post<{ ok: true }>(`/event-wheel/gifts/${encodeURIComponent(claimId)}/cart`, { on });
export const fetchCartEventGift = (http: HttpClient) => http.get<CartEventGift>('/event-wheel/cart-gift');
