import type { ScanFunnelStep, ScanShopStep } from '@tubutree/shared-types';
import { trackWebEvent } from '@/lib/analytics';

/**
 * Đếm ẩn danh phễu /quet-ma (`scan_funnel`): các bước trước lúc gửi mã (bước gửi đã có ở bảng lượt thử) và các bước mua tiếp sau khi quét. Chỉ gửi tên bước: không mã đơn, không SĐT,
 * không nội dung khách gõ, không tên món. Sau cờ `loyalty.scan_funnel_events_enabled` (mặc định tắt), do `ScanView` bật sau khi đọc cấu hình công khai. Mỗi bước một lần mỗi phiên
 * trình duyệt (sessionStorage) nên một phiên không quá 8 sự kiện. Khách bật Do Not Track thì `trackWebEvent` không gửi gì.
 */
const STORAGE_KEY = 'tubu_scan_funnel_steps';
/** Bản trùng của `SCAN_FUNNEL_STEPS` (shared-types): không nhập giá trị từ gói đó để lib này không kéo thêm vào JS tải đầu; spec so hai bên. */
export const KNOWN_STEPS: readonly ScanFunnelStep[] = ['view', 'form', 'camera', 'manual', 'decoded'];
const SHOP_STEPS: readonly ScanShopStep[] = ['shelf', 'add', 'order'];
type Step = ScanFunnelStep | ScanShopStep;

let enabled = false;
let memSeen: Step[] = [];

export function setScanFunnelEnabled(on: boolean): void {
  enabled = on;
}

function readSeen(store: Pick<Storage, 'getItem'> | null): Step[] {
  try {
    const raw = store?.getItem(STORAGE_KEY);
    if (raw) {
      const v: unknown = JSON.parse(raw);
      if (Array.isArray(v)) return v.filter((x): x is Step => [...KNOWN_STEPS, ...SHOP_STEPS].includes(x as Step));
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

function record(step: Step, allowed: (seen: readonly Step[]) => boolean): void {
  try {
    const store = session();
    const seen = readSeen(store);
    if (seen.includes(step) || !allowed(seen)) return;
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

/** Ghi nhận một bước. Cờ tắt hoặc bước đã ghi trong phiên này: không làm gì. Không bao giờ ném. */
export function trackScanStep(step: Exclude<Step, 'order'>): void {
  if (enabled) record(step, () => true);
}

/**
 * Gọi khi đặt đơn thành công. Trang quét đã đóng nên không xét `enabled`: bước `add` có trong sổ của phiên nghĩa là cờ đo đã bật lúc khách thêm giỏ.
 * Phiên không có `add` (mọi đơn không đi từ kệ sau quét) thì không gửi gì.
 */
export function trackScanOrder(): void {
  record('order', (seen) => seen.includes('add'));
}

/** Chỉ cho test. */
export function resetScanFunnel(): void {
  enabled = false;
  memSeen = [];
}
