export type BrowserPosition = { lat: number; lng: number };

export class BrowserLocationError extends Error {}

const TIMEOUT_MS = 15_000;

/**
 * Một lần đọc vị trí từ trình duyệt (chấm công web). Không tự thử lại: lỗi nào cũng ném `BrowserLocationError` kèm câu tiếng Việt
 * để người dùng bấm lại có chủ đích. Không lưu vào bộ nhớ nào.
 */
export function getBrowserPosition(geo: Pick<Geolocation, 'getCurrentPosition'> | undefined = typeof navigator === 'undefined' ? undefined : navigator.geolocation): Promise<BrowserPosition> {
  return new Promise((resolve, reject) => {
    if (!geo) {
      reject(new BrowserLocationError('Trình duyệt này không hỗ trợ lấy vị trí.'));
      return;
    }
    geo.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => {
        const text = e.code === 1 ? 'Bạn cần cho phép trình duyệt dùng vị trí để chấm công.' : e.code === 3 ? 'Lấy vị trí quá lâu. Bật GPS và thử lại.' : 'Không lấy được vị trí. Bật GPS và thử lại.';
        reject(new BrowserLocationError(text));
      },
      { enableHighAccuracy: true, timeout: TIMEOUT_MS, maximumAge: 0 },
    );
  });
}
