import type { FlowerOccasionKey } from '@tubutree/shared-types';
import type { HttpClient } from '../http';

/** Cùng tập dịp với bộ lọc /hoa-tuoi: thêm dịp ở `FLOWER_OCCASIONS` thì máy chủ (bảng câu mẫu, thẻ nguồn) báo lỗi kiểu nếu chưa theo. */
export type ConciergeOccasion = FlowerOccasionKey;
export type ConciergeTone = 'am-ap' | 'vui' | 'trang-trong';

export interface ConciergeProduct {
  id: string;
  name: string;
  slug: string;
  thumbnail: string | null;
  price: number;
  /** Phân loại còn hàng rẻ nhất: thêm vào giỏ bằng id này. */
  variationId: string;
}
export interface FlowerPickResult {
  products: ConciergeProduct[];
  overBudget: boolean;
}
export interface MealKitBasket {
  items: ConciergeProduct[];
  total: number;
  /** Mốc miễn phí giao của kiện chứa giỏ (gian hàng đặt); null = kiện không có mốc, không nói gì về miễn phí giao. Thiếu khi API cũ. */
  freeshipFrom?: number | null;
  freeship: boolean;
  freeshipGap: number;
}
export interface MealKitResult {
  baskets: MealKitBasket[];
}
export interface FlowerCardResult {
  cards: string[];
  source: 'ai' | 'template';
}

/** Ngân sách bữa cơm theo yêu cầu sản phẩm: 150k-250k, máy chủ cũng kiểm lại. */
export const MEALKIT_BUDGETS = [150_000, 199_000, 250_000] as const;
/** Theo giá thật của tiệm hoa: mẫu rẻ nhất 600k (sinh nhật), 1,7tr (Noel), 2tr (khai trương), 3,2tr (chia buồn). */
export const FLOWER_BUDGETS = [800_000, 1_500_000, 3_000_000, 5_000_000] as const;
/** Mức chọn sẵn mà mọi dịp đều có mẫu (máy chủ cho vượt tối đa 20%). */
export const FLOWER_DEFAULT_BUDGET: (typeof FLOWER_BUDGETS)[number] = 3_000_000;

export const pickFlowers = (http: HttpClient, occasion: ConciergeOccasion, budget: number) =>
  http.post<FlowerPickResult>('/ai-advisor/flower-pick', { occasion, budget });
export const suggestMealKit = (http: HttpClient, budget: number) => http.post<MealKitResult>('/ai-advisor/meal-kit', { budget });
export const writeFlowerCard = (http: HttpClient, input: { occasion: ConciergeOccasion; tone: ConciergeTone; recipient?: string; note?: string }) =>
  http.post<FlowerCardResult>('/ai-advisor/flower-card', input);
