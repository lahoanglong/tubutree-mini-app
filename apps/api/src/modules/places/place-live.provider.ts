import { Injectable } from '@nestjs/common';

/**
 * Dữ liệu chỉ hiển thị trực tiếp của nhà cung cấp bản đồ (nguồn `live` trong `PLACE_FIELD_SOURCE`).
 * Người dùng giao diện này KHÔNG được lưu kết quả vào DB, cache dài hạn, HTML máy chủ, JSON-LD hay prompt AI.
 */
export interface PlaceLiveDetails {
  rating: number | null;
  ratingCount: number | null;
  openNow: boolean | null;
  reviews: { author: string; text: string }[];
  /** Dòng ghi nguồn nhà cung cấp bắt buộc hiện cạnh dữ liệu. */
  attribution: string;
}

export interface PlaceLiveProvider {
  readonly name: string;
  /** `null` là không có dữ liệu trực tiếp; nơi gọi chỉ hiện chữ biên tập. */
  fetchLive(googlePlaceId: string): Promise<PlaceLiveDetails | null>;
}

export const PLACE_LIVE_PROVIDER = Symbol('PLACE_LIVE_PROVIDER');

/** Bản duy nhất hiện có: không gọi mạng, luôn không có dữ liệu. */
@Injectable()
export class EmptyPlaceLiveProvider implements PlaceLiveProvider {
  readonly name = 'empty';

  fetchLive(): Promise<null> {
    return Promise.resolve(null);
  }
}
