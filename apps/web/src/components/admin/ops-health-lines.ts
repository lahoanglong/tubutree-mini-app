import type { OpsHealth } from '@/lib/admin-client';
import type { MssOpsCard } from '@/app/admin/mss-connection-card';

export type HealthTab = 'can-xem' | 'ket-noi' | 'viec-tu-chay' | 'don-dang-ket' | 'gian-lan' | 'toc-do' | 'mo-ban';

/** Một dòng lệch: `id` trùng khoá sự cố của API khi là cùng một chuyện, để không hiện hai lần. */
export interface HealthLine {
  id: string;
  tone: 'danger' | 'warning';
  text: string;
  detail?: string;
  go: HealthTab;
}

const ORDER_KEYS = new Set(['pancake.stuck', 'pancake.attention', 'pancake.webhook', 'gomdon.webhook', 'gomdon.backlog', 'gomdon.attention', 'orders.delivered_effects']);

function tabForProblem(key: string): HealthTab {
  if (ORDER_KEYS.has(key)) return 'don-dang-ket';
  if (key.startsWith('queue')) return 'viec-tu-chay';
  if (key.startsWith('web.freeze')) return 'toc-do';
  return 'ket-noi';
}

const newer = (a: string | null | undefined, b: string | null | undefined) => !!a && (!b || a > b);

/**
 * Sự cố API đã tính (vượt ngưỡng) đứng đầu; sau đó là những chỗ thẻ chi tiết tô đỏ mà chưa tới ngưỡng báo động hoặc API không báo,
 * để câu "Mọi thứ bình thường" không bao giờ đứng trên một số đỏ.
 */
export function healthLines(h: OpsHealth): HealthLine[] {
  // Câu của API viết cho chuông báo: nhãn "[Cảnh báo]" và chỉ dẫn "mở Sức khoẻ hệ thống" là thừa khi đang đứng ở chính màn này.
  const tidy = (m: string) => m.replace(/^\[Cảnh báo\]\s*/, '').replace(/ · Admin › Sức khoẻ hệ thống(?: › [^·]+)?$/, '');
  const lines: HealthLine[] = h.problems.map((p) => ({ id: p.key, tone: 'danger', text: tidy(p.message), go: tabForProblem(p.key) }));
  const seen = new Set(lines.map((l) => l.id));
  const add = (when: boolean | undefined, id: string, text: string, go: HealthTab, detail?: string | null) => {
    if (when && !seen.has(id)) lines.push({ id, tone: 'warning', text, go, detail: detail ?? undefined });
  };
  const { pancake: p, gomdon: g } = h;
  add(!p.configured, 'pancake.configured', 'Pancake chưa cấu hình', 'ket-noi');
  add((p.pushErrors?.config ?? 0) > 0, 'pancake.config', 'Khoá API Pancake lỗi, báo kỹ thuật', 'ket-noi');
  const rejected = (p.pushErrors?.data ?? 0) + (p.pushErrors?.rejected ?? 0);
  add(rejected > 0, 'pancake.data', `${rejected} đơn cần sửa mới đẩy được lên Pancake`, 'don-dang-ket');
  add(p.stuck > 0, 'pancake.stuck', `${p.stuck} đơn kẹt chưa lên Pancake`, 'don-dang-ket');
  const pancakeEvents = p.webhookFailedOpen + p.webhookStuck;
  add(pancakeEvents > 0, 'pancake.webhook', `${pancakeEvents} tin báo Pancake chưa xử lý`, 'don-dang-ket');
  add(p.attention > 0, 'pancake.attention', `${p.attention} đơn cần xử lý tay trên Pancake`, 'don-dang-ket');
  add(newer(p.catalog.lastErrorAt, p.catalog.lastOkAt), 'pancake.catalog', 'Đồng bộ danh mục Pancake lỗi', 'ket-noi', p.catalog.lastError);
  add(g.credentialsRejected, 'gomdon.credentials', 'Gomdon từ chối đăng nhập', 'ket-noi');
  add(!g.credentialsRejected && newer(g.connection?.lastErrorAt, g.connection?.lastOkAt), 'gomdon.connection', 'Kết nối Gomdon lỗi', 'ket-noi', g.connection?.lastError);
  add(g.webhookFailedOpen > 0, 'gomdon.webhook', `${g.webhookFailedOpen} tin báo Gomdon chưa xử lý`, 'don-dang-ket');
  add(g.backlog > 0, 'gomdon.backlog', `${g.backlog} đơn thu gom chờ vận đơn`, 'don-dang-ket');
  add(g.attention > 0 || g.openAlerts > 0, 'gomdon.attention', `${g.attention || g.openAlerts} việc thu gom cần xử lý`, 'don-dang-ket');
  const delivered = h.orders?.deliveredEffectsOrders.length ?? 0;
  add(delivered > 0, 'orders.delivered_effects', `${h.orders?.deliveredEffectsPending ?? delivered} đơn đã giao chưa xong việc sau giao`, 'don-dang-ket');
  const email = h.alertChannels?.email;
  add(!!email && (email.state === 'MISCONFIGURED' || newer(email.lastErrorAt, email.lastOkAt)), 'email', 'Báo động qua email đang hỏng', 'ket-noi');
  const hook = h.alertChannels?.webhook;
  add(!!hook && newer(hook.lastErrorAt, hook.lastOkAt), 'alert-webhook', 'Báo động tự động đang hỏng', 'ket-noi');
  add(!h.queues.ok, 'queues.down', 'Không đọc được hàng đợi xử lý nền', 'viec-tu-chay', h.queues.ok ? undefined : h.queues.error);
  const mss = (h as OpsHealth & { mss?: MssOpsCard | null }).mss;
  add(mss === null, 'mss.read', 'Không đọc được kết nối MSS', 'ket-noi');
  add(mss?.health?.ok === false, 'mss.health', 'MSS không phản hồi', 'ket-noi', mss?.health?.error);
  add(mss?.circuit.state === 'open', 'mss.circuit', 'Cầu dao MSS đang ngắt', 'ket-noi');
  // Biến sai dạng làm API thôi dò MSS nên không có health lỗi nào để báo: phải đọc thẳng trạng thái biến và cờ.
  const badEnv = Object.entries(mss?.env ?? {}).filter(([, s]) => s === 'invalid').map(([k]) => k);
  const onFlags = mss?.flags?.filter((f) => f.enabled) ?? [];
  add(badEnv.length > 0 || (onFlags.length > 0 && mss?.configured === false), 'mss.env', 'Biến môi trường MSS thiếu hoặc sai dạng', 'ket-noi', badEnv.join(', ') || undefined);
  const idle = onFlags.filter((f) => !f.effective).map((f) => f.key);
  add(idle.length > 0, 'mss.flags', 'Cờ MSS đang bật nhưng chưa có hiệu lực', 'ket-noi', idle.join(', '));
  add(mss?.circuit.sharedStore === 'unavailable', 'mss.redis', 'Cầu dao MSS mất kết nối Redis', 'ket-noi');
  return lines;
}
