import { withDeadline } from './with-deadline';

/** Ảnh QR chỉ vài chục KB; quá mốc này là máy chủ ảnh treo, báo hỏng để khách tự lưu từ ảnh đang hiển thị. */
const SAVE_IMAGE_TIMEOUT_MS = 20_000;

/**
 * Lưu một ảnh về máy. Ảnh QR VietQR nằm ở tên miền khác nên thuộc tính `download` của thẻ <a> bị trình duyệt bỏ qua;
 * tải qua fetch thành blob thì mới đặt được tên file. Không tải được (máy chủ ảnh không cho đọc chéo miền, mất mạng) thì trả
 * 'failed' để nơi gọi báo khách tự lưu từ ảnh đang hiển thị. Cố ý KHÔNG `window.open` ở đây: lúc đó đã qua `await`, không còn
 * nằm trong cú bấm của khách nên trình duyệt chặn cửa sổ bật lên.
 */
export type SaveImageResult = 'saved' | 'failed';

export async function saveImage(url: string, filename: string): Promise<SaveImageResult> {
  try {
    const blob = await withDeadline(SAVE_IMAGE_TIMEOUT_MS, async (signal) => {
      const res = await fetch(url, { signal });
      if (!res.ok || typeof URL.createObjectURL !== 'function') throw new Error('không tải được ảnh');
      return res.blob();
    });
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Trình duyệt chưa kịp đọc blob nếu thu hồi ngay trong cùng tick.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    return 'saved';
  } catch {
    return 'failed';
  }
}
