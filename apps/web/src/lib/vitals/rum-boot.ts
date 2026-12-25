declare global {
  interface Window {
    /** Tỉ lệ lấy mẫu khi cờ đo tốc độ bật; không có khi cờ tắt. */
    __tubuRum?: number;
  }
}

export const RUM_READY_EVENT = 'tubu:rum';

/** Script đưa tỉ lệ lấy mẫu cho `EarlyWebVitals` ngay khi trình duyệt đọc tới, dù khối này đến trước hay sau lúc khung trang chạy. */
export function rumBootScript(samplePct: number): string {
  return `window.__tubuRum=${Number(samplePct)};window.dispatchEvent(new Event('${RUM_READY_EVENT}'))`;
}
