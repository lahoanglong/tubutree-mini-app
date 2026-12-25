'use client';

import { useEffect } from 'react';
import { isFlashRunning, type FlashPriceItem } from '@tubutree/app-core/flash-price';
import { serverNow } from '@tubutree/app-core/server-clock';
import { useFlashListExpiry } from './use-flash-expiry';

/** Suất giỏ đã từng vẽ trong phiên trang này, theo phân loại. Ở mức mô-đun để rời giỏ rồi quay lại vẫn nhớ khách đã thấy giá nào. */
const seen = new Map<string, FlashPriceItem>();

/**
 * Suất Giờ vàng khách đã thấy trong giỏ mà nay không còn dù đợt chưa hết giờ. Máy chủ gỡ hẳn món hết suất khỏi danh sách và khỏi giá giỏ, không kèm lý do,
 * nên chỉ phía khách biết giá vừa mất. Trả về với `perUserLeft: 0` để `variationLinePreview` và `overLimitNote` coi là hết suất.
 * `known`: `offers` là kết quả thật; danh sách rỗng vì tải lỗi hay chưa tải thì phải truyền false, nếu không lỗi mạng bị báo thành hết suất.
 */
export function useSpentFlash(offers: readonly FlashPriceItem[], known: boolean): FlashPriceItem[] {
  useEffect(() => {
    // Không có hạn đọc được thì không phân biệt được hết suất với hết giờ: không nhớ.
    for (const o of offers) if (o.endAt && Number.isFinite(Date.parse(o.endAt))) seen.set(o.variationId, o);
  });
  const live = new Set(offers.map((o) => o.variationId));
  const now = serverNow();
  const spent = known ? [...seen.values()].filter((o) => !live.has(o.variationId) && isFlashRunning(o, now)).map((o) => ({ ...o, perUserLeft: 0 })) : [];
  useFlashListExpiry(spent);
  return spent;
}

/** Chỉ cho test: xoá bộ nhớ dùng chung giữa các ca. */
export function resetSpentFlash(): void {
  seen.clear();
}
