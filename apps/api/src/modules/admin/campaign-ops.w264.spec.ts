import { loadCampaignOps } from './campaign-ops';

/**
 * W264: thẻ "Vận hành 12.12" cắt ngày theo 00:00 giờ VN (17:00Z), không theo múi giờ máy chủ (jest chạy TZ=UTC).
 *   00:00 12/12 VN = 2026-12-11T17:00:00Z, 00:00 13/12 VN = 2026-12-12T17:00:00Z.
 */
function fakeDb() {
  const queryRaw = jest.fn(async () => []);
  const bundleFind = jest.fn(async () => []);
  const couponFind = jest.fn(async () => []);
  return { db: { $queryRaw: queryRaw, bundle: { findMany: bundleFind }, coupon: { findMany: couponFind } } as never, queryRaw, bundleFind, couponFind };
}
const hourWindow = (queryRaw: jest.Mock) => {
  const call = queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
  return call.slice(1).filter((v): v is Date => v instanceof Date).map((d) => d.toISOString());
};

describe('loadCampaignOps quanh nửa đêm VN của 12.12', () => {
  it('23:59:59.999 VN ngày 11/12 (16:59:59.999Z) vẫn thuộc ngày 11/12: [10/12 17:00Z, 11/12 17:00Z)', async () => {
    const { db, queryRaw } = fakeDb();
    await loadCampaignOps(db, new Date('2026-12-11T16:59:59.999Z'));
    expect(hourWindow(queryRaw)).toEqual(['2026-12-10T17:00:00.000Z', '2026-12-11T17:00:00.000Z']);
  });

  it('00:00:00.000 VN ngày 12/12 (17:00:00Z) đã sang ngày 12/12: [11/12 17:00Z, 12/12 17:00Z)', async () => {
    const { db, queryRaw } = fakeDb();
    await loadCampaignOps(db, new Date('2026-12-11T17:00:00.000Z'));
    expect(hourWindow(queryRaw)).toEqual(['2026-12-11T17:00:00.000Z', '2026-12-12T17:00:00.000Z']);
  });

  it('combo và mã còn hạn lọc bằng endAt > now: hết đúng lúc endAt', async () => {
    const { db, bundleFind, couponFind } = fakeDb();
    const now = new Date('2026-12-12T17:00:00.000Z');
    await loadCampaignOps(db, now);
    expect((bundleFind.mock.calls[0] as unknown as [{ where: unknown }])[0].where).toEqual({ kind: 'BUNDLE_PCT', endAt: { gt: now } });
    expect((couponFind.mock.calls[0] as unknown as [{ where: { endAt: unknown } }])[0].where.endAt).toEqual({ gt: now });
  });
});
