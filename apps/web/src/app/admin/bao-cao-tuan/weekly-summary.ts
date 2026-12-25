import type { WeeklyGrowthDrop, WeeklyGrowthDTO, WeeklyGrowthMetric, WeeklyGrowthMetricKey, WeeklyGrowthRange } from '@tubutree/shared-types';
import { formatCount, formatPct } from '@/components/admin/launch-watch-format';
import { PURCHASE_STEP_LABELS } from '@/components/admin/purchase-funnel-block';
import { sourceLabel } from '@/components/admin/purchase-funnel-source-block';
import { cancelReasonLabel } from '@/lib/cancel-reason-labels';

export const METRIC_LABELS: Record<WeeklyGrowthMetricKey, string> = {
  sessions: 'Phiên',
  product_viewed: 'Xem sản phẩm',
  add_or_buy: 'Thêm giỏ',
  checkout_started: 'Bắt đầu thanh toán',
  orders: 'Đơn đã thu tiền',
  repeat_orders: 'Đơn của khách mua lại',
};

const dayMonth = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`;

/** '14/12 – 20/12/2026'; vắt qua năm mới thì ghi cả hai năm. */
export function rangeLabel(r: WeeklyGrowthRange): string {
  const [a, b] = [r.from.slice(0, 4), r.to.slice(0, 4)];
  return `${dayMonth(r.from)}${a === b ? '' : `/${a}`} – ${dayMonth(r.to)}/${b}`;
}

/** Phần trăm có dấu; không có phần trăm thì đưa số tuần trước để người xem tự so. */
export function changeLabel(m: WeeklyGrowthMetric): string {
  if (m.changePct === null) return `tuần trước ${formatCount(m.previous)}`;
  return `${m.changePct > 0 ? '+' : ''}${formatPct(m.changePct)}`;
}

export function hasEnoughSessions(d: WeeklyGrowthDTO): boolean {
  const s = d.metrics.find((m) => m.key === 'sessions');
  return !!s && Math.min(s.current, s.previous) >= d.minSessions;
}

export const dropSteps = (x: WeeklyGrowthDrop): string =>
  `${x.from === 'sessions' ? 'Vào cửa hàng' : PURCHASE_STEP_LABELS[x.from]} → ${PURCHASE_STEP_LABELS[x.to]}`;
export const dropAmount = (x: WeeklyGrowthDrop): string =>
  `mất ${formatCount(x.lost)} trên ${formatCount(x.entered)} phiên (${formatPct(x.lostPct)})`;

/**
 * Bản chữ để chủ tự dán vào Zalo. Ô tìm là chữ khách tự gõ, cụm chỉ một người tìm có thể là tên hay địa chỉ của họ: chỉ chép cụm có từ hai
 * người tìm.
 */
export function weeklySummary(d: WeeklyGrowthDTO): string {
  const lines = [`Tubu Tree tuần ${rangeLabel(d.week)} (so với ${rangeLabel(d.previousWeek)})`];
  if (!hasEnoughSessions(d)) lines.push(`Chưa đủ dữ liệu để so phần trăm với tuần trước (dưới ${d.minSessions} phiên một tuần)`);
  for (const m of d.metrics) {
    const pending = m.key === 'orders' && d.pendingOrders > 0 ? `, còn ${formatCount(d.pendingOrders)} đơn chưa thu tiền` : '';
    lines.push(`${METRIC_LABELS[m.key]}: ${formatCount(m.current)} (${changeLabel(m)})${pending}`);
  }
  if (d.worstDrop) lines.push('', `Rơi nhiều nhất: ${dropSteps(d.worstDrop)}, ${dropAmount(d.worstDrop)}`);
  const sources = d.sources.map((s) => `${sourceLabel(s.key)} ${formatCount(s.sessions)} phiên`);
  if (d.unknownSourceSessions > 0) sources.push(`không rõ nguồn ${formatCount(d.unknownSourceSessions)} phiên`);
  const lists: Array<[string, string[]]> = [
    ['Nguồn', sources],
    ['Bài được bấm sản phẩm nhiều', d.articles.map((a) => `${a.title} (${formatCount(a.productTaps)} lượt, ${formatCount(a.orders)} đơn)`)],
    ['Tìm không ra', d.zeroResults.filter((z) => z.people >= 2).map((z) => `${z.term} (${formatCount(z.count)})`)],
    ['Đơn huỷ', (d.cancelReasons ?? []).map((r) => `${cancelReasonLabel(r.key)} (${formatCount(r.orders)})`)],
  ];
  const filled = lists.filter(([, items]) => items.length > 0);
  if (filled.length > 0) lines.push('', ...filled.map(([label, items]) => `${label}: ${items.join(', ')}`));
  return lines.join('\n');
}
