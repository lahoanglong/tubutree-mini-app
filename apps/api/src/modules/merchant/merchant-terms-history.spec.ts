import { DEFAULT_MERCHANT_COMMISSION_PCT } from './merchant-config';
import { MERCHANT_COMMISSION_KEY, commissionPctOf, defaultCommissionPctIn, freezeDefaultCommissionChange, termsLockKey } from './merchant-terms-history';

/** P-T-TG-MERCHANT: phí sàn mặc định và lịch sử phí: đọc giá trị, khoá, đóng băng khi đổi mức. */
describe('commissionPctOf', () => {
  it('số trong 0..1 (kể cả 0 và 1) được giữ nguyên', () => {
    for (const v of [0, 0.1, 0.05, 1]) expect(commissionPctOf(v)).toBe(v);
  });
  it('ngoài khoảng, NaN, Infinity, chuỗi, null, undefined, mảng → mặc định trong mã', () => {
    for (const v of [-0.01, 1.01, 2, Number.NaN, Number.POSITIVE_INFINITY, '0.1', null, undefined, [0.1], {}]) expect(commissionPctOf(v)).toBe(DEFAULT_MERCHANT_COMMISSION_PCT);
  });
});

describe('defaultCommissionPctIn / termsLockKey', () => {
  it('đọc thẳng SystemConfig trong tx theo khoá merchant.commission_pct; thiếu dòng hoặc giá trị hỏng → mặc định', async () => {
    const findUnique = jest.fn().mockResolvedValueOnce({ value: 0.07 }).mockResolvedValueOnce(null).mockResolvedValueOnce({ value: 'x' });
    const tx = { systemConfig: { findUnique } } as never;
    expect(await defaultCommissionPctIn(tx)).toBe(0.07);
    expect(await defaultCommissionPctIn(tx)).toBe(DEFAULT_MERCHANT_COMMISSION_PCT);
    expect(await defaultCommissionPctIn(tx)).toBe(DEFAULT_MERCHANT_COMMISSION_PCT);
    expect(findUnique).toHaveBeenCalledWith({ where: { key: MERCHANT_COMMISSION_KEY }, select: { value: true } });
    expect(MERCHANT_COMMISSION_KEY).toBe('merchant.commission_pct');
  });

  it('khoá theo gian hàng', () => {
    expect(termsLockKey('s1')).toBe('merchant-terms:s1');
  });
});

describe('freezeDefaultCommissionChange', () => {
  const AT = new Date('2026-12-01T00:00:00Z');
  function tx(stores: { id: string; consignmentFeePct: number; consignmentFeeFixed: number }[], withHistory: string[] = []) {
    return {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue(stores),
      storefrontTermsHistory: {
        groupBy: jest.fn().mockResolvedValue(withHistory.map((storefrontId) => ({ storefrontId }))),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
  }

  it('mức không đổi: 0, không khoá, không đọc, không ghi', async () => {
    const t = tx([{ id: 's1', consignmentFeePct: 0.1, consignmentFeeFixed: 0 }]);
    expect(await freezeDefaultCommissionChange(t as never, 0.1, 0.1, AT, 'admin1')).toBe(0);
    expect(t.$executeRaw).not.toHaveBeenCalled();
    expect(t.$queryRaw).not.toHaveBeenCalled();
    expect(t.storefrontTermsHistory.createMany).not.toHaveBeenCalled();
  });

  it('không có gian hàng nào theo mặc định: 0, khoá rồi đọc nhưng không ghi dòng lịch sử', async () => {
    const t = tx([]);
    expect(await freezeDefaultCommissionChange(t as never, 0.1, 0.2, AT, 'admin1')).toBe(0);
    expect(t.$executeRaw).toHaveBeenCalledTimes(1);
    expect(t.storefrontTermsHistory.createMany).not.toHaveBeenCalled();
  });

  it('gian hàng chưa có lịch sử: ghi mốc gốc mức cũ (từ Date(0)) rồi mức mới từ lúc đổi; đã có lịch sử: chỉ mức mới', async () => {
    const t = tx(
      [
        { id: 's1', consignmentFeePct: 0.05 as number, consignmentFeeFixed: 1000 },
        { id: 's2', consignmentFeePct: 0.08 as number, consignmentFeeFixed: 0 },
      ],
      ['s2'],
    );
    expect(await freezeDefaultCommissionChange(t as never, 0.1, 0.2, AT, 'admin1')).toBe(2);
    expect(t.storefrontTermsHistory.createMany).toHaveBeenCalledWith({
      data: [
        { storefrontId: 's1', commissionPct: 0.1, consignmentFeePct: 0.05, consignmentFeeFixed: 1000, effectiveFrom: new Date(0) },
        { storefrontId: 's1', commissionPct: 0.2, consignmentFeePct: 0.05, consignmentFeeFixed: 1000, effectiveFrom: AT, changedById: 'admin1' },
        { storefrontId: 's2', commissionPct: 0.2, consignmentFeePct: 0.08, consignmentFeeFixed: 0, effectiveFrom: AT, changedById: 'admin1' },
      ],
    });
  });

  it('chỉ hỏi lịch sử của đúng các gian hàng vừa khoá; khoá tư vấn chạy trước khi đọc dòng gian hàng', async () => {
    const t = tx([{ id: 's1', consignmentFeePct: 0.05, consignmentFeeFixed: 0 }]);
    await freezeDefaultCommissionChange(t as never, 0.1, 0.2, AT, 'a');
    expect(t.storefrontTermsHistory.groupBy).toHaveBeenCalledWith({ by: ['storefrontId'], where: { storefrontId: { in: ['s1'] } } });
    expect(t.$executeRaw.mock.invocationCallOrder[0]!).toBeLessThan(t.$queryRaw.mock.invocationCallOrder[0]!);
  });

  it('phí ký gửi trả về dạng Decimal-like được đổi sang số', async () => {
    const t = tx([{ id: 's1', consignmentFeePct: { toString: () => '0.0725', valueOf: () => 0.0725 } as never, consignmentFeeFixed: 0 }]);
    await freezeDefaultCommissionChange(t as never, 0.1, 0.2, AT, 'a');
    const rows = t.storefrontTermsHistory.createMany.mock.calls[0][0].data as { consignmentFeePct: number }[];
    expect(rows.every((r) => r.consignmentFeePct === 0.0725)).toBe(true);
  });
});
