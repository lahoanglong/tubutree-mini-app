import { describe, expect, it } from 'vitest';
import type { CtvLeaderboard } from './api/affiliate';
import { CTV_RANK_COPY, CTV_RANK_PERIODS, rankMeLine, rankMonthLabel, rankOptInHint, rankPrizeText, rankRowAria, rankRuleText } from './ctv-leaderboard';
import { FORBIDDEN_TERMS } from './shop-copy';

const me = (over: Partial<CtvLeaderboard['me']> = {}): CtvLeaderboard['me'] => ({
  rank: null,
  deliveredOrders: 0,
  prizePoints: 0,
  ordersToEnter: 1,
  optIn: false,
  publicName: 'Lan Anh',
  anonLabel: 'CTV #0421',
  ...over,
});

describe('ctv-leaderboard (chữ tab Xếp hạng)', () => {
  it('hai lựa chọn tháng đúng giá trị API nhận (CTV_LEADERBOARD_PERIODS, DTO kiểm ở ctv-leaderboard.spec của API)', () => {
    expect(CTV_RANK_PERIODS.map((p) => p.key)).toEqual(['current', 'previous']);
  });

  it('không dùng thuật ngữ cấm (vd "Top")', () => {
    const all = [...Object.values(CTV_RANK_COPY), ...CTV_RANK_PERIODS.map((p) => p.label)];
    for (const text of all) for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(text), `${text} ~ ${t.pattern}`).toBe(false);
  });

  it('nhãn tháng và thưởng', () => {
    expect(rankMonthLabel('2026-12')).toBe('tháng 12/2026');
    expect(rankMonthLabel('lạ')).toBe('lạ');
    expect(rankPrizeText(300_000)).toBe('300.000 điểm');
    expect(rankPrizeText(0)).toBe('');
  });

  it('luật đếm ghi mức tối thiểu từ API; tháng trước nhắc bảng còn đổi', () => {
    expect(rankRuleText({ period: 'current', minOrderValue: 100_000 })).toBe(
      'Xếp theo số đơn đã giao trong tháng, mỗi đơn từ 100.000đ tiền hàng. Đơn bị trả không tính. Bằng số đơn thì ai đạt trước đứng trên.',
    );
    expect(rankRuleText({ period: 'previous', minOrderValue: 100_000 })).toMatch(/Bằng số đơn thì ai đạt trước đứng trên\. Bảng tháng trước còn đổi nếu có đơn bị trả trong hạn đổi trả\.$/);
  });

  it('dòng của mình: trong nhóm 10, ngoài nhóm, chưa có đơn, tháng trước', () => {
    expect(rankMeLine({ period: 'current', monthKey: '2026-12', me: me({ rank: 2, deliveredOrders: 12, prizePoints: 200_000, ordersToEnter: 0 }) })).toBe(
      'Bạn đang hạng 2 với 12 đơn. Giữ vững để nhận 200.000 điểm.',
    );
    expect(rankMeLine({ period: 'current', monthKey: '2026-12', me: me({ rank: 14, deliveredOrders: 3, ordersToEnter: 4 }) })).toBe(
      'Bạn đang hạng 14 với 3 đơn. Thêm 4 đơn để vào nhóm 10 người dẫn đầu.',
    );
    expect(rankMeLine({ period: 'current', monthKey: '2026-12', me: me() })).toBe('Tháng này bạn chưa có đơn giao. Thêm 1 đơn để vào nhóm 10 người dẫn đầu.');
    expect(rankMeLine({ period: 'previous', monthKey: '2026-11', me: me({ rank: 5, deliveredOrders: 9, ordersToEnter: null }) })).toBe('Tháng 11/2026 bạn đứng hạng 5 với 9 đơn.');
    expect(rankMeLine({ period: 'previous', monthKey: '2026-11', me: me({ ordersToEnter: null }) })).toBe('Tháng 11/2026 bạn chưa có đơn giao.');
  });

  it('chữ dưới công tắc nói đúng bảng đang hiện mình thế nào', () => {
    expect(rankOptInHint(me())).toBe('Đang ẩn tên. Bảng hiện bạn là CTV #0421.');
    expect(rankOptInHint(me({ optIn: true }))).toBe('Bảng hiện tên: Lan Anh.');
    expect(rankOptInHint(me({ optIn: true, publicName: null }))).toBe('Hồ sơ chưa có tên, bảng vẫn hiện bạn là CTV #0421.');
  });

  it('nhãn đọc của dòng', () => {
    expect(rankRowAria({ rank: 1, label: 'Lan Anh', named: true, deliveredOrders: 20, prizePoints: 300_000, isMe: true })).toBe(
      'Hạng 1: Lan Anh (Bạn), 20 đơn, thưởng 300.000 điểm',
    );
    expect(rankRowAria({ rank: 11, label: 'CTV #0001', named: false, deliveredOrders: 1, prizePoints: 0, isMe: false })).toBe('Hạng 11: CTV #0001, 1 đơn');
  });
});
