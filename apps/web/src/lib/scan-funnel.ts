import type { ScanFunnelStep } from '@tubutree/shared-types';
import { trackWebEvent } from '@/lib/analytics';

/**
 * Đếm ẩn danh các bước phần TRÊN của phễu /quet-ma (`scan_funnel`, trước lúc gửi mã; bước gửi đã có ở bảng lượt thử). Chỉ gửi tên bước: không mã đơn, không SĐT, không nội dung khách gõ.
 * Sau cờ `loyalty.scan_funnel_events_enabled` (mặc định tắt), do `ScanView` bật sau khi đọc cấu hình công khai. Mỗi bước một lần mỗi phiên trình duyệt (sessionStorage) nên một phiên
 * không quá 5 sự kiện. Khách bật Do Not Track thì `trackWebEvent` không gửi gì.
 */
const STORAGE_KEY = 'tubu_scan_funnel_steps';
/** Bản trùng của `SCAN_FUNNEL_STEPS` (shared-types): không nhập giá trị từ gói đó để lib này không kéo thêm vào JS tải đầu; spec so hai bên. */
export const KNOWN_STEPS: readonly ScanFunnelStep[] = ['view', 'form', 'camera', 'manual', 'decoded'];

let enabled = false;
let memSeen: ScanFunnelStep[] = [];

export function setScanFunnelEnabled(on: boolean): void {
  enabled = on;
}

function readSeen(store: Pick<Storage, 'getItem'> | null): ScanFunnelStep[] {
  try {
    const raw = store?.getItem(STORAGE_KEY);
    if (raw) {
      const v: unknown = JSON.parse(raw);
      if (Array.isArray(v)) return v.filter((x): x is ScanFunnelStep => (KNOWN_STEPS as readonly unknown[]).includes(x));
    }
  } catch {
    /* sổ hỏng hay storage bị chặn: dùng sổ trong bộ nhớ */
  }
  return memSeen;
}

function session(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Ghi nhận một bước. Cờ tắt hoặc bước đã ghi trong phiên này: không làm gì. Không bao giờ ném. */
export function trackScanStep(step: ScanFunnelStep): void {
  try {
    if (!enabled) return;
    const store = session();
    const seen = readSeen(store);
    if (seen.includes(step)) return;
    const next = [...seen, step];
    memSeen = next;
    try {
      store?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* storage bị chặn */
    }
    trackWebEvent('scan_funnel', { step });
  } catch {
    /* đo không được làm hỏng trang */
  }
}

/** Chỉ cho test. */
export function resetScanFunnel(): void {
  enabled = false;
  memSeen = [];
}
