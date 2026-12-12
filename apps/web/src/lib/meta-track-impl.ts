import { metaParams, type MetaEvent, type MetaLine } from './meta-track-core';
import { pixelAllowedHere } from './meta-pixel-policy';

const QUEUE_MAX = 10;

/** Phần làm việc của `trackMeta` (tải lười, nằm ngoài JS tải đầu): kiểm trang được phép rồi gửi, hoặc xếp hàng khi chưa rõ khách có đồng ý. */
export function sendMeta(name: MetaEvent, lines: readonly MetaLine[], value?: number): void {
  if (window.__tubuMetaOn === false || !pixelAllowedHere(window.location.pathname, window.location.search)) return;
  const params = metaParams(lines, value);
  if (window.__tubuMetaOn === true && typeof window.fbq === 'function') window.fbq('track', name, params);
  else if (window.__tubuMetaOn === undefined) {
    // Cấu hình hay lựa chọn đồng ý chưa về: giữ vài sự kiện của trang đang mở, bộ nạp pixel gửi (đã đồng ý) hoặc bỏ (từ chối).
    const q = (window.__tubuMetaQ ??= []);
    if (q.length < QUEUE_MAX) q.push([name, params]);
  }
}
