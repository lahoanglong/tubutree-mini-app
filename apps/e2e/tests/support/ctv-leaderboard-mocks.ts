import type { CtvLeaderboard, CtvLeaderboardRow } from '../../../../packages/app-core/src/api/affiliate';
import type { MockApi } from './mock-api';

/**
 * Bảng xếp hạng CTV giả (GET /affiliate/leaderboard?month=current|previous, POST /affiliate/leaderboard/opt-in), có trạng thái:
 * bật hiện tên thì dòng của mình đổi từ "CTV #…" sang tên, như ctv-leaderboard.ts của API. Mình đứng hạng 3.
 */
export const ME_NAME = 'Nguyễn Thị Lan Anh';
export const ME_ANON = 'CTV #0421';
const PRIZES = [300_000, 200_000, 100_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000];
const OTHERS = ['Chị Hoa Xanh Sống Lành Đà Nẵng Bán Hàng Gia Dụng', 'CTV #1187', null, 'CTV #9034', 'Minh Thư', 'CTV #5512', 'CTV #7720', 'CTV #3301', 'CTV #0098', 'CTV #6645'];
const ORDERS = [42, 37, 31, 24, 19, 17, 12, 9, 6, 3];

export function leaderboardFixture(period: 'current' | 'previous', optIn: boolean): CtvLeaderboard {
  const rows: CtvLeaderboardRow[] = ORDERS.map((n, i) => {
    const isMe = i === 2;
    const label = isMe ? (optIn ? ME_NAME : ME_ANON) : OTHERS[i]!;
    return { rank: i + 1, label, named: isMe ? optIn : !label.startsWith('CTV #'), deliveredOrders: period === 'previous' ? n + 5 : n, prizePoints: PRIZES[i]!, isMe };
  });
  return {
    period,
    monthKey: period === 'previous' ? '2026-11' : '2026-12',
    totalRanked: 27,
    minOrderValue: 100_000,
    rows,
    me: { rank: 3, deliveredOrders: rows[2]!.deliveredOrders, prizePoints: 100_000, ordersToEnter: period === 'previous' ? null : 0, optIn, publicName: ME_NAME, anonLabel: ME_ANON },
    prizes: [
      { fromRank: 1, toRank: 1, points: 300_000 },
      { fromRank: 2, toRank: 2, points: 200_000 },
      { fromRank: 3, toRank: 3, points: 100_000 },
      { fromRank: 4, toRank: 10, points: 30_000 },
    ],
  };
}

export function mockLeaderboard(api: MockApi): { optInCalls: boolean[]; periods: string[] } {
  const state = { optIn: false };
  const seen = { optInCalls: [] as boolean[], periods: [] as string[] };
  api.get('/affiliate/leaderboard', ({ call }) => {
    const period = call.query.get('month') === 'previous' ? 'previous' : 'current';
    seen.periods.push(period);
    return leaderboardFixture(period, state.optIn);
  });
  api.post('/affiliate/leaderboard/opt-in', ({ call }) => {
    const optIn = (call.body as { optIn: boolean }).optIn;
    seen.optInCalls.push(optIn);
    state.optIn = optIn;
    return { optIn };
  });
  return seen;
}
