/** Cửa sổ đo "lỗi máy chủ gần đây" của trang Theo dõi 12.12. */
export const SERVER_ERROR_WINDOW_MINUTES = 5;
/** Mỗi phút giữ tối đa chừng này khoá (phương thức + route + mã) khác nhau; vượt thì gom vào "(khác)" để bộ nhớ không phình lúc sự cố lạ. */
export const SERVER_ERROR_MAX_KEYS_PER_MINUTE = 100;
/** Số dòng route trả về mặc định. */
export const SERVER_ERROR_TOP_ROUTES = 10;
const UNKNOWN_ROUTE = '(không rõ)';
const OTHER_ROUTE = '(khác)';
const ROUTE_MAX = 120;
const MINUTE_MS = 60_000;

export interface ServerErrorSnapshot {
  windowMinutes: number;
  /** Lúc tiến trình bắt đầu đếm (ISO). Bộ đếm nằm trong bộ nhớ của tiến trình API này: khởi động lại (deploy) thì đếm lại từ 0. */
  since: string;
  /** true khi tiến trình mới chạy chưa đủ một cửa sổ: số liệu có thể thiếu so với 5 phút thật. */
  partial: boolean;
  total: number;
  byStatus: { status: number; count: number }[];
  /** Mỗi dòng một route (khuôn, không có id hay query) kèm tổng và số theo mã. */
  routes: { route: string; count: number; statuses: { status: number; count: number }[] }[];
}

/** Phần của Express Request mà `routeLabelOf` cần (nhận cấu trúc để test không phải dựng Request thật). */
export interface RouteLike {
  method?: string;
  baseUrl?: string;
  route?: { path?: unknown } | undefined;
}

/**
 * Nhãn route của một phản hồi: "GET /api/orders/:code" lấy từ KHUÔN route Express đã khớp, KHÔNG bao giờ từ URL thật (không id đơn, mã giảm giá,
 * query string, số điện thoại). Không khớp route nào (404 sớm, lỗi trước khi vào controller) hoặc route dạng RegExp thì "(không rõ)".
 */
export function routeLabelOf(req: RouteLike): string {
  const method = typeof req.method === 'string' && req.method !== '' ? req.method.toUpperCase() : '';
  const path = typeof req.route?.path === 'string' ? `${typeof req.baseUrl === 'string' ? req.baseUrl : ''}${req.route.path}` : '';
  const label = path === '' ? UNKNOWN_ROUTE : path.length > ROUTE_MAX ? `${path.slice(0, ROUTE_MAX)}…` : path;
  return method === '' ? (label === UNKNOWN_ROUTE ? UNKNOWN_ROUTE : label) : `${method} ${label}`;
}

/**
 * Đếm phản hồi 5xx theo (route, mã) trong cửa sổ trượt vài phút, hoàn toàn trong bộ nhớ: không bảng, không Redis, không ghi gì trên đường phục vụ khách
 * ngoài một lần cộng số. Mỗi phút một "bucket"; bucket quá cũ bị bỏ khi ghi hoặc đọc. Chỉ có ý nghĩa cho MỘT tiến trình API (hiện chạy một instance;
 * khi deploy chồng container, trang chỉ thấy instance đang trả lời, xem `partial`). Chỉ là chỉ báo cho người trực: chi tiết lỗi ở Sentry và log.
 */
export class ServerErrorWindow {
  private readonly buckets = new Map<number, Map<string, number>>();

  constructor(private readonly startedAt: Date = new Date()) {}

  /** Không bao giờ ném: lỗi đếm không được làm đổi phản hồi đang gửi cho khách. */
  record(route: string, status: number, now: Date = new Date()): void {
    try {
      const ms = now.getTime();
      if (!Number.isFinite(ms) || !Number.isInteger(status) || status < 500 || status > 599) return;
      const minute = Math.floor(ms / MINUTE_MS);
      this.prune(minute);
      let bucket = this.buckets.get(minute);
      if (!bucket) {
        bucket = new Map();
        this.buckets.set(minute, bucket);
      }
      let key = `${status}|${route === '' ? UNKNOWN_ROUTE : route}`;
      if (!bucket.has(key) && bucket.size >= SERVER_ERROR_MAX_KEYS_PER_MINUTE) key = `${status}|${OTHER_ROUTE}`;
      bucket.set(key, (bucket.get(key) ?? 0) + 1);
    } catch {
      // cố ý nuốt: đây là chỉ báo phụ.
    }
  }

  snapshot(now: Date = new Date(), limit: number = SERVER_ERROR_TOP_ROUTES): ServerErrorSnapshot {
    const minute = Math.floor(now.getTime() / MINUTE_MS);
    this.prune(minute);
    const first = minute - SERVER_ERROR_WINDOW_MINUTES + 1;
    const byStatus = new Map<number, number>();
    const byRoute = new Map<string, Map<number, number>>();
    let total = 0;
    for (const [m, bucket] of this.buckets) {
      if (m < first || m > minute) continue;
      for (const [key, count] of bucket) {
        const sep = key.indexOf('|');
        const status = Number(key.slice(0, sep));
        const route = key.slice(sep + 1);
        total += count;
        byStatus.set(status, (byStatus.get(status) ?? 0) + count);
        const per = byRoute.get(route) ?? new Map<number, number>();
        per.set(status, (per.get(status) ?? 0) + count);
        byRoute.set(route, per);
      }
    }
    const statusList = (m: Map<number, number>) => [...m].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count || a.status - b.status);
    const routes = [...byRoute]
      .map(([route, per]) => ({ route, count: [...per.values()].reduce((a, b) => a + b, 0), statuses: statusList(per) }))
      .sort((a, b) => b.count - a.count || (a.route < b.route ? -1 : a.route > b.route ? 1 : 0))
      .slice(0, Math.max(0, limit));
    return {
      windowMinutes: SERVER_ERROR_WINDOW_MINUTES,
      since: this.startedAt.toISOString(),
      partial: now.getTime() - this.startedAt.getTime() < SERVER_ERROR_WINDOW_MINUTES * MINUTE_MS,
      total,
      byStatus: statusList(byStatus),
      routes,
    };
  }

  /** Số bucket đang giữ (cho test: không phình theo thời gian). */
  bucketCount(): number {
    return this.buckets.size;
  }

  private prune(currentMinute: number): void {
    // Giữ thêm 1 bucket sau cửa sổ để đồng hồ lệch nhẹ giữa lúc ghi và lúc đọc không làm mất lỗi vừa xảy ra.
    const oldest = currentMinute - SERVER_ERROR_WINDOW_MINUTES;
    for (const m of this.buckets.keys()) if (m < oldest) this.buckets.delete(m);
  }
}

/** Bộ đếm dùng chung của tiến trình: middleware ghi vào đây, trang Theo dõi 12.12 đọc ra. */
export const serverErrorWindow = new ServerErrorWindow();
