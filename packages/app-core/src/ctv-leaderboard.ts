import type { CtvLeaderboard, CtvLeaderboardPeriod } from './api/affiliate';
import { formatVnNumber } from './number-format';

/**
 * Chữ và luật hiển thị của tab "Xếp hạng" ở trang CTV (Mini /affiliate?tab=rank, web /ctv?tab=rank). Hai app chỉ vẽ.
 * Luật đếm, xếp và thưởng nằm ở API (apps/api/src/modules/affiliate/ctv-leaderboard.ts); thưởng ở đây chỉ để xem, chưa cộng.
 */
export const CTV_RANK_COPY = {
  title: 'Bảng xếp hạng CTV',
  rule: 'Xếp theo số đơn đã giao trong tháng, mỗi đơn từ {min} tiền hàng. Đơn bị trả không tính. Bằng số đơn thì ai đạt trước đứng trên.',
  previousNote: 'Bảng tháng trước còn đổi nếu có đơn bị trả trong hạn đổi trả.',
  prizeNote: 'Thưởng Điểm Xanh cho 10 CTV dẫn đầu, Tubu trao sau khi chốt tháng.',
  periodLabel: 'Chọn tháng',
  empty: 'Tháng này chưa có CTV nào có đơn giao. Đơn giao đầu tiên sẽ đứng đầu bảng.',
  emptyPrevious: 'Tháng trước chưa có CTV nào có đơn giao.',
  optInLabel: 'Hiện tên tôi trên bảng',
  optInOff: 'Đang ẩn tên. Bảng hiện bạn là {anon}.',
  optInOn: 'Bảng hiện tên: {name}.',
  optInNoName: 'Hồ sơ chưa có tên, bảng vẫn hiện bạn là {anon}.',
  optInError: 'Chưa lưu được lựa chọn. Bạn thử lại nhé.',
  you: 'Bạn',
} as const;

export const CTV_RANK_PERIODS: readonly { key: CtvLeaderboardPeriod; label: string }[] = [
  { key: 'current', label: 'Tháng này' },
  { key: 'previous', label: 'Tháng trước' },
];

/** "2026-12" → "tháng 12/2026" (chuỗi lạ giữ nguyên). */
export function rankMonthLabel(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  return m ? `tháng ${Number(m[2])}/${m[1]}` : monthKey;
}

export function rankPrizeText(points: number): string {
  return points > 0 ? `${formatVnNumber(points)} điểm` : '';
}

export function rankOrdersText(n: number): string {
  return `${formatVnNumber(n)} đơn`;
}

/** Luật đếm dưới bảng; tháng trước thêm câu nhắc bảng còn đổi tới khi hết hạn đổi trả (thưởng chốt sau đó). */
export function rankRuleText(lb: Pick<CtvLeaderboard, 'period' | 'minOrderValue'>): string {
  const rule = CTV_RANK_COPY.rule.replace('{min}', `${formatVnNumber(lb.minOrderValue)}đ`);
  return lb.period === 'previous' ? `${rule} ${CTV_RANK_COPY.previousNote}` : rule;
}

/** Dòng tóm tắt vị trí của mình, đặt ngay dưới chọn tháng. */
export function rankMeLine(lb: Pick<CtvLeaderboard, 'period' | 'monthKey' | 'me'>): string {
  const { me } = lb;
  const month = rankMonthLabel(lb.monthKey);
  if (lb.period === 'previous') {
    return me.rank
      ? `${cap(month)} bạn đứng hạng ${me.rank} với ${rankOrdersText(me.deliveredOrders)}.`
      : `${cap(month)} bạn chưa có đơn giao.`;
  }
  if (me.rank && me.ordersToEnter === 0) {
    return `Bạn đang hạng ${me.rank} với ${rankOrdersText(me.deliveredOrders)}. Giữ vững để nhận ${rankPrizeText(me.prizePoints)}.`;
  }
  const need = me.ordersToEnter ?? 1;
  const head = me.rank ? `Bạn đang hạng ${me.rank} với ${rankOrdersText(me.deliveredOrders)}.` : 'Tháng này bạn chưa có đơn giao.';
  return `${head} Thêm ${rankOrdersText(need)} để vào nhóm 10 người dẫn đầu.`;
}

/** Chữ phụ dưới công tắc hiện tên: nói rõ bảng đang hiện mình thế nào. */
export function rankOptInHint(me: CtvLeaderboard['me']): string {
  if (!me.optIn) return CTV_RANK_COPY.optInOff.replace('{anon}', me.anonLabel);
  if (!me.publicName) return CTV_RANK_COPY.optInNoName.replace('{anon}', me.anonLabel);
  return CTV_RANK_COPY.optInOn.replace('{name}', me.publicName);
}

/** Nhãn đọc cho cả dòng (trình đọc màn hình): hạng, tên, số đơn, thưởng. */
export function rankRowAria(r: CtvLeaderboard['rows'][number]): string {
  const who = r.isMe ? `${r.label} (${CTV_RANK_COPY.you})` : r.label;
  const prize = r.prizePoints > 0 ? `, thưởng ${rankPrizeText(r.prizePoints)}` : '';
  return `Hạng ${r.rank}: ${who}, ${rankOrdersText(r.deliveredOrders)}${prize}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
