import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  anonLabel,
  buildLeaderboard,
  CTV_LEADERBOARD_PRIZES,
  deliveredCommissionWhere,
  monthOf,
  ordersToEnter,
  prizeForRank,
  publicName,
  sortCandidates,
  withOptIn,
  type RankCandidate,
  type RankUser,
} from './ctv-leaderboard';
import { CtvLeaderboardService } from './ctv-leaderboard.service';
import { LeaderboardOptInDto, LeaderboardQuery } from './ctv-leaderboard.controller';
import { GUEST_ORDER_AWAITING_PAYMENT_WHERE } from './guest-commission-settlement';

const NOW = new Date('2026-12-15T05:00:00Z');
const at = (iso: string) => new Date(iso);

function user(id: string, over: Partial<RankUser> = {}): RankUser {
  return { id, role: 'AFFILIATE', isBlocked: false, affiliateRevokedAt: null, metadata: null, fullName: `Tên ${id}`, ...over };
}

function cand(userId: string, deliveredOrders: number, last = '2026-12-10T00:00:00Z'): RankCandidate {
  return { userId, deliveredOrders, lastDeliveredAt: at(last) };
}

describe('ctv-leaderboard: luật thuần', () => {
  it('thưởng theo hạng: 1/2/3 riêng, 4–10 bằng nhau, ngoài 10 không có', () => {
    expect(prizeForRank(1)).toBe(300_000);
    expect(prizeForRank(2)).toBe(200_000);
    expect(prizeForRank(3)).toBe(100_000);
    expect(prizeForRank(4)).toBe(30_000);
    expect(prizeForRank(10)).toBe(30_000);
    expect(prizeForRank(11)).toBe(0);
    expect(CTV_LEADERBOARD_PRIZES.at(-1)!.toRank).toBe(10);
  });

  it('tháng theo giờ VN: 00:30 ngày 1/12 giờ VN vẫn là tháng 12, tháng trước là 11', () => {
    const justAfter = at('2026-11-30T17:30:00Z');
    expect(monthOf('current', justAfter).key).toBe('2026-12');
    expect(monthOf('previous', justAfter).key).toBe('2026-11');
    expect(monthOf('previous', at('2027-01-05T00:00:00Z')).key).toBe('2026-12');
  });

  it('nhãn ẩn danh cố định cho mỗi tài khoản, 4 số, không chứa mã tài khoản', () => {
    expect(anonLabel('cuid_abc')).toBe(anonLabel('cuid_abc'));
    expect(anonLabel('cuid_abc')).toMatch(/^CTV #\d{4}$/);
    expect(anonLabel('cuid_abc')).not.toContain('abc');
  });

  it('tên công khai: gộp khoảng trắng, cắt 40 ký tự, bỏ tên trông như SĐT', () => {
    expect(publicName('  Nguyễn   Thị  Thư ')).toBe('Nguyễn Thị Thư');
    expect(publicName(null)).toBeNull();
    expect(publicName('   ')).toBeNull();
    expect(publicName('0912345678')).toBeNull();
    expect(publicName('Thư 0912 345 678')).toBeNull();
    expect(publicName('Shop 2 con')).toBe('Shop 2 con');
    const long = publicName('A'.repeat(60))!;
    expect(long.length).toBe(40);
    expect(long.endsWith('…')).toBe(true);
  });

  it('xếp: nhiều đơn trước; bằng đơn thì ai đạt sớm hơn trước; cuối cùng theo mã', () => {
    const sorted = sortCandidates([
      cand('b', 5, '2026-12-09T00:00:00Z'),
      cand('a', 5, '2026-12-09T00:00:00Z'),
      cand('c', 5, '2026-12-03T00:00:00Z'),
      cand('d', 9),
    ]);
    expect(sorted.map((c) => c.userId)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('số đơn còn thiếu để vào nhóm 10: đã trong nhóm = 0; bảng chưa đủ 10 = 1; còn lại hơn người hạng 10 một đơn', () => {
    const ten = Array.from({ length: 10 }, (_, i) => cand(`u${i}`, 20 - i));
    expect(ordersToEnter(ten, 3, 18)).toBe(0);
    expect(ordersToEnter(ten.slice(0, 4), null, 0)).toBe(1);
    expect(ordersToEnter(ten, 12, 4)).toBe(11 - 4 + 1);
    expect(ordersToEnter(ten, null, 0)).toBe(12);
  });

  it('gộp metadata giữ khoá khác', () => {
    const next = withOptIn({ dealerTierId: 't1', ctvLeaderboard: { optIn: false } }, true, NOW);
    expect(next).toEqual({ dealerTierId: 't1', ctvLeaderboard: { optIn: true, at: NOW.toISOString() } });
    expect(withOptIn(null, false, NOW)).toEqual({ ctvLeaderboard: { optIn: false, at: NOW.toISOString() } });
    expect(withOptIn(['x'], true, NOW)).toEqual({ ctvLeaderboard: { optIn: true, at: NOW.toISOString() } });
  });

  it('điều kiện đếm: hoa hồng còn hiệu lực, giao trong tháng, lớn hơn 0, bỏ đơn vãng lai chưa thu tiền', () => {
    const m = monthOf('current', NOW);
    expect(deliveredCommissionWhere(m)).toEqual({
      status: { in: ['LOCKED', 'APPROVED', 'PAID'] },
      lockedAt: { gte: m.start, lt: m.end },
      amount: { gt: 0 },
      NOT: { status: 'LOCKED', order: GUEST_ORDER_AWAITING_PAYMENT_WHERE },
    });
  });
});

describe('buildLeaderboard', () => {
  const month = monthOf('current', NOW);

  it('chỉ hiện tên người đã bật; còn lại "CTV #…"; dòng của mình có isMe', () => {
    const users = new Map<string, RankUser>([
      ['a', user('a', { metadata: { ctvLeaderboard: { optIn: true, at: 'x' } }, fullName: 'Lan Anh' })],
      ['b', user('b', { metadata: { ctvLeaderboard: { optIn: false, at: 'x' } }, fullName: 'Bình' })],
      ['c', user('c', { fullName: 'Cúc' })],
    ]);
    const view = buildLeaderboard({ period: 'current', month, candidates: [cand('a', 9), cand('b', 7), cand('c', 3)], users, viewer: users.get('c')! });
    expect(view.rows.map((r) => [r.rank, r.label, r.named, r.isMe, r.prizePoints])).toEqual([
      [1, 'Lan Anh', true, false, 300_000],
      [2, anonLabel('b'), false, false, 200_000],
      [3, anonLabel('c'), false, true, 100_000],
    ]);
    expect(JSON.stringify(view)).not.toContain('Bình');
    expect(view.me).toMatchObject({ rank: 3, deliveredOrders: 3, prizePoints: 100_000, ordersToEnter: 0, optIn: false, publicName: 'Cúc', anonLabel: anonLabel('c') });
    expect(view.totalRanked).toBe(3);
    expect(view.monthKey).toBe('2026-12');
  });

  it('bật mà hồ sơ không có tên dùng được thì vẫn ẩn danh', () => {
    const users = new Map([['a', user('a', { metadata: { ctvLeaderboard: { optIn: true } }, fullName: '0912345678' })]]);
    const view = buildLeaderboard({ period: 'current', month, candidates: [cand('a', 2)], users, viewer: users.get('a')! });
    expect(view.rows[0]).toMatchObject({ label: anonLabel('a'), named: false });
    expect(view.me.publicName).toBeNull();
    expect(view.me.optIn).toBe(true);
  });

  it('bỏ người bị khoá, bị thu hồi CTV, gian hàng mẫu, tài khoản đã xoá, admin/nhân viên/khách; hạng dồn lên', () => {
    const users = new Map<string, RankUser>([
      ['blocked', user('blocked', { isBlocked: true })],
      ['revoked', user('revoked', { affiliateRevokedAt: NOW })],
      ['sample', user('sample', { metadata: { sampleStorefront: true } })],
      ['gone', user('gone', { metadata: { anonymizedAt: 'x' } })],
      ['admin', user('admin', { role: 'ADMIN' })],
      ['staff', user('staff', { role: 'STAFF' })],
      ['cust', user('cust', { role: 'CUSTOMER' })],
      ['dealer', user('dealer', { role: 'DEALER' })],
      ['ok', user('ok')],
    ]);
    const candidates = [...users.keys()].map((id, i) => cand(id, 50 - i));
    candidates.push(cand('missing', 99));
    const view = buildLeaderboard({ period: 'current', month, candidates, users, viewer: users.get('ok')! });
    expect(view.rows.map((r) => r.rank)).toEqual([1, 2]);
    expect(view.rows.map((r) => r.label)).toEqual([anonLabel('dealer'), anonLabel('ok')]);
    expect(view.totalRanked).toBe(2);
  });

  it('chỉ trả 10 dòng; người ngoài nhóm thấy hạng và số đơn còn thiếu', () => {
    const ids = Array.from({ length: 14 }, (_, i) => `u${String(i).padStart(2, '0')}`);
    const users = new Map(ids.map((id) => [id, user(id)]));
    const candidates = ids.map((id, i) => cand(id, 30 - i));
    const view = buildLeaderboard({ period: 'current', month, candidates, users, viewer: users.get('u12')! });
    expect(view.rows).toHaveLength(10);
    expect(view.rows.some((r) => r.isMe)).toBe(false);
    expect(view.me).toMatchObject({ rank: 13, deliveredOrders: 18, prizePoints: 0, ordersToEnter: 21 - 18 + 1 });
  });

  it('tháng trước: không có "còn thiếu"; người chưa có đơn: hạng null, 0 đơn', () => {
    const users = new Map([['a', user('a')]]);
    const viewer = user('me');
    const prev = buildLeaderboard({ period: 'previous', month: monthOf('previous', NOW), candidates: [cand('a', 1)], users, viewer });
    expect(prev.me).toMatchObject({ rank: null, deliveredOrders: 0, ordersToEnter: null });
    const empty = buildLeaderboard({ period: 'current', month, candidates: [], users: new Map(), viewer });
    expect(empty.rows).toEqual([]);
    expect(empty.me.ordersToEnter).toBe(1);
  });
});

describe('CtvLeaderboardService', () => {
  function prismaWith(opts: { viewer: RankUser | null; groups?: unknown[]; users?: RankUser[]; lockedMeta?: unknown; storefront?: unknown; commission?: unknown }) {
    const update = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue(opts.lockedMeta === undefined ? [{ metadata: null }] : [{ metadata: opts.lockedMeta }]),
      user: { update },
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(opts.viewer),
        findMany: jest.fn().mockResolvedValue(opts.users ?? []),
      },
      storefront: { findFirst: jest.fn().mockResolvedValue(opts.storefront ?? null) },
      commission: {
        findFirst: jest.fn().mockResolvedValue(opts.commission ?? null),
        groupBy: jest.fn().mockResolvedValue(opts.groups ?? []),
      },
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return { prisma, tx, update, svc: new CtvLeaderboardService(prisma as unknown as PrismaService) };
  }

  it('khách thường, đại lý không còn dấu vết CTV, CTV bị thu hồi: 403', async () => {
    await expect(prismaWith({ viewer: user('c', { role: 'CUSTOMER' }) }).svc.get('c', 'current', NOW)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(prismaWith({ viewer: user('d', { role: 'DEALER' }) }).svc.get('d', 'current', NOW)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(prismaWith({ viewer: user('r', { affiliateRevokedAt: NOW }) }).svc.get('r', 'current', NOW)).rejects.toThrow('thu hồi');
    await expect(prismaWith({ viewer: null }).svc.setOptIn('x', true, NOW)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('đọc một lượt gộp theo CTV với điều kiện đếm của tháng xem, rồi một lượt người dùng', async () => {
    const me = user('me');
    const { prisma, svc } = prismaWith({
      viewer: me,
      groups: [
        { affiliateUserId: 'me', _count: { _all: 4 }, _max: { lockedAt: at('2026-11-20T00:00:00Z') } },
        { affiliateUserId: 'x', _count: { _all: 6 }, _max: { lockedAt: at('2026-11-21T00:00:00Z') } },
      ],
      users: [me, user('x')],
    });
    const view = await svc.get('me', 'previous', NOW);
    const month = monthOf('previous', NOW);
    expect(prisma.commission.groupBy).toHaveBeenCalledWith({
      by: ['affiliateUserId'],
      where: deliveredCommissionWhere(month),
      _count: { _all: true },
      _max: { lockedAt: true },
    });
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['me', 'x'] } });
    expect(view).toMatchObject({ period: 'previous', monthKey: '2026-11', totalRanked: 2, me: { rank: 2, deliveredOrders: 4, prizePoints: 200_000 } });
  });

  it('không ai có đơn: không đọc bảng người dùng', async () => {
    const { prisma, svc } = prismaWith({ viewer: user('me') });
    const view = await svc.get('me', 'current', NOW);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(view.rows).toEqual([]);
  });

  it('bật hiện tên: khoá dòng users, gộp vào metadata hiện có', async () => {
    const { tx, update, svc } = prismaWith({ viewer: user('me'), lockedMeta: { dealerTierId: 't1' } });
    await expect(svc.setOptIn('me', true, NOW)).resolves.toEqual({ optIn: true });
    expect(String(tx.$queryRaw.mock.calls[0][0].join('?'))).toContain('FOR NO KEY UPDATE');
    expect(update).toHaveBeenCalledWith({ where: { id: 'me' }, data: { metadata: { dealerTierId: 't1', ctvLeaderboard: { optIn: true, at: NOW.toISOString() } } } });
  });

  it('bấm lại cùng giá trị: không ghi', async () => {
    const { update, svc } = prismaWith({ viewer: user('me'), lockedMeta: { ctvLeaderboard: { optIn: true, at: 'x' } } });
    await expect(svc.setOptIn('me', true, NOW)).resolves.toEqual({ optIn: true });
    expect(update).not.toHaveBeenCalled();
  });

  it('đại lý còn gian hàng CTV xem được', async () => {
    const { svc } = prismaWith({ viewer: user('d', { role: 'DEALER' }), storefront: { id: 's' } });
    await expect(svc.get('d', 'current', NOW)).resolves.toMatchObject({ rows: [] });
  });
});

describe('DTO', () => {
  const errs = <T extends object>(cls: new () => T, plain: object) => validateSync(plainToInstance(cls, plain) as object).length;
  it('tháng chỉ nhận current/previous hoặc bỏ trống', () => {
    expect(errs(LeaderboardQuery, {})).toBe(0);
    expect(errs(LeaderboardQuery, { month: 'previous' })).toBe(0);
    expect(errs(LeaderboardQuery, { month: '2026-10' })).toBe(1);
  });
  it('optIn phải là boolean', () => {
    expect(errs(LeaderboardOptInDto, { optIn: true })).toBe(0);
    expect(errs(LeaderboardOptInDto, { optIn: 'yes' })).toBe(1);
    expect(errs(LeaderboardOptInDto, {})).toBe(1);
  });
});
