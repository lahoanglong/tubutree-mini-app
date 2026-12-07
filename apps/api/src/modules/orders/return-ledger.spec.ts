import { NO_PARTIAL_RETURNS, partialReturnTotals, returnPointsTaken } from './return-ledger';

/** P-T-TG-ORDERS: sổ các lần trả MỘT PHẦN đã duyệt: lần đảo cả đơn phải trừ phần này để không hoàn hai lần. */
const row = (over: Record<string, unknown> = {}) => ({
  refundAmount: 100,
  shippingRefund: 10,
  pointsRefunded: 5,
  convertedPointsRefunded: 3,
  marketplacePointsRefunded: 2,
  pointsReversed: 7,
  commissionReversed: 4,
  receivedAt: null,
  items: [{ orderItemId: 'i1', quantity: 2 }],
  ...over,
});
const dbOf = (rows: unknown) => {
  const findMany = jest.fn().mockResolvedValue(rows);
  return { db: { returnRequest: { findMany } } as never, findMany };
};

describe('partialReturnTotals', () => {
  it('chỉ lấy yêu cầu ĐÃ DUYỆT và KHÔNG phải trả nốt cả đơn của đúng đơn; kèm các dòng hàng', async () => {
    const { db, findMany } = dbOf([]);
    await partialReturnTotals(db, 'o1');
    expect(findMany).toHaveBeenCalledWith({ where: { orderId: 'o1', status: 'APPROVED', fullReturn: false }, include: { items: true } });
  });

  it('bỏ chính yêu cầu đang xử lý (excludeRequestId)', async () => {
    const { db, findMany } = dbOf([]);
    await partialReturnTotals(db, 'o1', 'rr9');
    expect(findMany.mock.calls[0][0].where).toEqual({ orderId: 'o1', status: 'APPROVED', fullReturn: false, id: { not: 'rr9' } });
  });

  it('không có yêu cầu nào (kể cả findMany trả undefined): tổng 0 và hai Map rỗng', async () => {
    for (const rows of [[], undefined]) {
      const t = await partialReturnTotals(dbOf(rows).db, 'o1');
      expect(t).toMatchObject({ money: 0, shipping: 0, pointsUsedBack: 0, convertedBack: 0, marketplaceBack: 0, pointsEarnedBack: 0, commissionReversed: 0 });
      expect(t.approvedQty.size).toBe(0);
      expect(t.restockedQty.size).toBe(0);
    }
  });

  it('cộng dồn nhiều lần trả: tiền = tiền hàng + phí ship hoàn, phí ship riêng, điểm, điểm lô chuyển đổi, lô marketplace, điểm tích thu lại, hoa hồng', async () => {
    const t = await partialReturnTotals(dbOf([row(), row({ refundAmount: 50, shippingRefund: 0, pointsRefunded: 1, convertedPointsRefunded: 0, marketplacePointsRefunded: 8, pointsReversed: 2, commissionReversed: 6 })]).db, 'o1');
    expect(t.money).toBe(100 + 10 + 50 + 0);
    expect(t.shipping).toBe(10);
    expect(t.pointsUsedBack).toBe(6);
    expect(t.convertedBack).toBe(3);
    expect(t.marketplaceBack).toBe(10);
    expect(t.pointsEarnedBack).toBe(9);
    expect(t.commissionReversed).toBe(10);
  });

  it('refundAmount null tính 0 (chỉ hoàn ship); marketplacePointsRefunded null tính 0', async () => {
    const t = await partialReturnTotals(dbOf([row({ refundAmount: null, shippingRefund: 15, marketplacePointsRefunded: null })]).db, 'o1');
    expect(t.money).toBe(15);
    expect(t.marketplaceBack).toBe(0);
  });

  it('số đơn vị đã duyệt cộng theo dòng hàng qua các lần trả; số đã nhận về kho chỉ tính lần đã có receivedAt', async () => {
    const t = await partialReturnTotals(
      dbOf([
        row({ items: [{ orderItemId: 'i1', quantity: 2 }, { orderItemId: 'i2', quantity: 1 }], receivedAt: new Date() }),
        row({ items: [{ orderItemId: 'i1', quantity: 3 }], receivedAt: null }),
      ]).db,
      'o1',
    );
    expect(Object.fromEntries(t.approvedQty)).toEqual({ i1: 5, i2: 1 });
    expect(Object.fromEntries(t.restockedQty)).toEqual({ i1: 2, i2: 1 });
  });

  it('yêu cầu không có dòng hàng (items undefined) không làm hỏng tổng', async () => {
    const t = await partialReturnTotals(dbOf([row({ items: undefined })]).db, 'o1');
    expect(t.money).toBe(110);
    expect(t.approvedQty.size).toBe(0);
  });
});

describe('NO_PARTIAL_RETURNS', () => {
  it('toàn số 0 và Map rỗng', () => {
    expect(NO_PARTIAL_RETURNS).toMatchObject({ money: 0, shipping: 0, pointsUsedBack: 0, convertedBack: 0, marketplaceBack: 0, pointsEarnedBack: 0, commissionReversed: 0 });
    expect(NO_PARTIAL_RETURNS.approvedQty.size + NO_PARTIAL_RETURNS.restockedQty.size).toBe(0);
  });
});

describe('returnPointsTaken', () => {
  const aggDb = (sum: number | null) => {
    const aggregate = jest.fn().mockResolvedValue({ _sum: { delta: sum } });
    return { db: { pointsTransaction: { aggregate } } as never, aggregate };
  };

  it('tổng trị tuyệt đối các dòng RETURN_REVERSED:<mã đơn> (cả dạng có hậu tố) của đúng khách', async () => {
    const { db, aggregate } = aggDb(-40);
    expect(await returnPointsTaken(db, { userId: 'u1', code: 'TUBU9' })).toBe(40);
    expect(aggregate).toHaveBeenCalledWith({
      where: { userId: 'u1', refType: 'RETURN_REQUEST', OR: [{ reason: 'RETURN_REVERSED:TUBU9' }, { reason: { startsWith: 'RETURN_REVERSED:TUBU9:' } }] },
      _sum: { delta: true },
    });
  });

  it('không có dòng nào (tổng null) → 0; tổng dương cũng ra trị tuyệt đối', async () => {
    expect(await returnPointsTaken(aggDb(null).db, { userId: 'u1', code: 'T' })).toBe(0);
    expect(await returnPointsTaken(aggDb(25).db, { userId: 'u1', code: 'T' })).toBe(25);
  });
});
