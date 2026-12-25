'use client';

import { useEffect } from 'react';
import type { RumConfig } from './rum-config';
import { RUM_READY_EVENT } from './rum-boot';
import { startWebVitals } from './web-vitals';

/**
 * Bắt đầu đo từ khung trang. Đứng ngoài ranh giới Suspense: khi trang bị dựng đi dựng lại, React không dựng xong ranh giới nào, nên bộ đo nằm trong
 * đó chỉ chạy sau khi trang đã hết đứng. Cờ đến bằng script trong HTML (`rumBootScript`), không chờ React.
 */
export function EarlyWebVitals() {
  useEffect(() => {
    const begin = () => {
      const pct = window.__tubuRum;
      if (typeof pct === 'number') startWebVitals(pct);
    };
    begin();
    window.addEventListener(RUM_READY_EVENT, begin);
    return () => window.removeEventListener(RUM_READY_EVENT, begin);
  }, []);
  return null;
}

/** Đường dự phòng khi script trong HTML không chạy. Cờ tắt thì không làm gì (không tải thư viện đo, không gửi request). */
export function WebVitalsReporter({ enabled, samplePct }: RumConfig) {
  useEffect(() => {
    if (enabled) startWebVitals(samplePct);
  }, [enabled, samplePct]);
  return null;
}
