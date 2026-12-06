import { debitReferralReward } from './referral-reward';
import type { PointExpiryTxn } from '../loyalty/loyalty-expiry.service';

// P-T2-512: thu hồi thưởng giới thiệu chỉ lấy lại phần lô thưởng CÒN (theo sổ lô, lotRecoverable); phần cron đã trừ vì hết hạn không thu lần hai từ điểm khác.
const mockLoad = jest.fn<Promise<PointExpiryTxn[]>, []>();
jest.mock('../loyalty/loyalty-expiry.service', () => ({
  ...jest.requireActual('../loyalty/loyalty-expiry.service'),
  loadPointExpiryTxns: () => mockLoad(),
}));

const PAST = new Date('2026-01-01T00:00:00Z');
const BEFORE = new Date('2025-06-01T00:00:00Z');
const AFTER = new Date('2026-02-01T00:00:00Z');
const txn = (o: Partial<PointExpiryTxn> & { id: string; delta: number }): PointExpiryTxn => ({ expiresAt: null, createdAt: BEFORE, refType: 'REFERRAL', ...o });

/** Thưởng ORDER2 5.000 đã hết hạn và cron đã trừ -5.000 sau đó; số dư thật của người mời còn 8.000 (điểm khác). */
const expiredLedger = [
  txn({ id: 'g1', delta: 5000, expiresAt: PAST, reason: 'REFERRAL_ORDER2:ref1' }),
  txn({ id: 'x1', delta: -5000, createdAt: AFTER, reason: 'POINTS_EXPIRED', refType: 'POINTS_EXPIRED' }),
];
const aliveLedger = [txn({ id: 'g1', delta: 5000, expiresAt: new Date('2099-01-01T00:00:00Z'), reason: 'REFERRAL_ORDER2:ref1' })];

function setup(balance: number) {
  const createMany = jest.fn().mockResolvedValue({ count: 1 });
  const create = jest.fn().mockResolvedValue({});
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ pointsBalance: balance, pointsConvertedBalance: 0 }]),
    coinTransaction: { findFirst: jest.fn().mockResolvedValue(null) },
    pointsTransaction: { findFirst: jest.fn().mockResolvedValue(null), createMany, create },
    user: { updateMany },
  };
  return { tx, createMany, create, updateMany };
}
const grant = { amount: 5000, ledger: 'POINTS' } as const;
const run = (t: ReturnType<typeof setup>, lotKey?: string) =>
  debitReferralReward(t.tx as never, 'R', grant, 'REFERRAL_ORDER2_REVOKE:ref1', 'o1', 'REFERRAL_ORDER2_DEBT:ref1', undefined, lotKey);

describe('debitReferralReward: chặn theo phần lô thưởng còn lại (lotRecoverable)', () => {
  beforeEach(() => mockLoad.mockReset());

  it('lô thưởng đã hết hạn và bị cron trừ hết: dòng đối ứng 0 điểm, KHÔNG trừ điểm khác của người mời, không ghi nợ', async () => {
    mockLoad.mockResolvedValue(expiredLedger);
    const t = setup(8000);
    const res = await run(t, 'REFERRAL_ORDER2:ref1');
    expect(t.createMany.mock.calls[0][0].data[0].delta).toBe(0);
    expect(t.updateMany).not.toHaveBeenCalled();
    expect(t.create).not.toHaveBeenCalled();
    expect(res).toEqual({ revoked: 0, shortfall: 0 });
  });

  it('lô thưởng còn nguyên: thu đủ như cũ (5.000), trừ số dư', async () => {
    mockLoad.mockResolvedValue(aliveLedger);
    const t = setup(8000);
    const res = await run(t, 'REFERRAL_ORDER2:ref1');
    expect(t.createMany.mock.calls[0][0].data[0].delta).toBe(-5000);
    expect(t.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { pointsBalance: { decrement: 5000 } } }));
    expect(res).toEqual({ revoked: 5000, shortfall: 0 });
  });

  it('không truyền khoá lô (gọi cũ, thưởng xu CONVERTED): giữ hành vi chặn theo số dư', async () => {
    const t = setup(8000);
    await run(t);
    expect(mockLoad).not.toHaveBeenCalled();
    expect(t.createMany.mock.calls[0][0].data[0].delta).toBe(-5000);
  });

  it('sổ không có lô mang khoá đó (dòng cộng cũ thiếu): giữ chặn theo số dư như cũ', async () => {
    mockLoad.mockResolvedValue([]);
    const t = setup(8000);
    await run(t, 'REFERRAL_ORDER2:ref1');
    expect(t.createMany.mock.calls[0][0].data[0].delta).toBe(-5000);
  });
});
