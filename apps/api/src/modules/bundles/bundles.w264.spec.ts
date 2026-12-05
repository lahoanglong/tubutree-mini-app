import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { createValidationPipe } from '../../common/validation-pipe';
import { formatVnDate } from '../../common/vn-time';
import { ComboService } from '../storefront/combo.service';
import { bundleStatus } from './bundle-admin-rules';
import { bundleLiveWhere, loadFlashFootprint } from './bundle-read';
import { CAMPAIGN_1212_COUPONS, TET_COMBOS, TET_COMBO_END } from './campaign-1212-tet';
import { CreateBundleDto, UpdateBundleDto } from './dto/bundle.dto';

/**
 * W264: combo/bundle quanh 00:00 giờ VN của 12.12 (UTC+7).
 *   00:00 12/12 VN = 2026-12-11T17:00:00Z, 00:00 13/12 VN = 2026-12-12T17:00:00Z.
 * Bộ là nửa mở [startAt, endAt): đúng lúc startAt là đang chạy, đúng lúc endAt là đã kết thúc.
 */
const iso = (s: string) => new Date(s);
const START_1212 = iso('2026-12-11T17:00:00.000Z');
const START_1312 = iso('2026-12-12T17:00:00.000Z');
const LAST_MS_1112 = iso('2026-12-11T16:59:59.999Z');
const LAST_MS_1212 = iso('2026-12-12T16:59:59.999Z');

type TimeClause = { lte?: Date; lt?: Date; gte?: Date; gt?: Date };
function holds(at: Date, clause: TimeClause | undefined): boolean {
  if (clause === undefined) return true;
  const t = at.getTime();
  return (
    (clause.lte === undefined || t <= clause.lte.getTime()) &&
    (clause.lt === undefined || t < clause.lt.getTime()) &&
    (clause.gte === undefined || t >= clause.gte.getTime()) &&
    (clause.gt === undefined || t > clause.gt.getTime())
  );
}
/** Đánh giá `bundleLiveWhere(now)` trên một dòng, như DB sẽ làm. */
function liveByWhere(b: { isActive: boolean; startAt: Date; endAt: Date }, now: Date): boolean {
  const w = bundleLiveWhere(now);
  return b.isActive === w.isActive && holds(b.startAt, w.startAt) && holds(b.endAt, w.endAt);
}

describe('W264 bundle: cửa sổ [startAt, endAt) quanh 00:00 giờ VN 12/12', () => {
  const day1212 = { isActive: true, startAt: START_1212, endAt: START_1312 };

  it('bộ bắt đầu 00:00 12/12 VN: chưa chạy lúc 16:59:59.999Z, chạy đúng 17:00:00.000Z', () => {
    expect(liveByWhere(day1212, LAST_MS_1112)).toBe(false);
    expect(liveByWhere(day1212, START_1212)).toBe(true);
    expect(bundleStatus(day1212, LAST_MS_1112)).toBe('scheduled');
    expect(bundleStatus(day1212, START_1212)).toBe('live');
  });

  it('bộ bán hết ngày 12/12 (endAt = 00:00 13/12 VN): còn bán lúc 16:59:59.999Z, hết đúng 17:00:00.000Z', () => {
    expect(liveByWhere(day1212, LAST_MS_1212)).toBe(true);
    expect(liveByWhere(day1212, START_1312)).toBe(false);
    expect(bundleStatus(day1212, LAST_MS_1212)).toBe('live');
    expect(bundleStatus(day1212, START_1312)).toBe('ended');
  });

  it('điều kiện DB và trạng thái admin cùng kết luận ở mọi mốc biên', () => {
    for (const now of [LAST_MS_1112, START_1212, LAST_MS_1212, START_1312]) {
      expect(liveByWhere(day1212, now)).toBe(bundleStatus(day1212, now) === 'live');
    }
  });

  it('bộ đang tắt không bao giờ chạy dù trong cửa sổ', () => {
    expect(liveByWhere({ ...day1212, isActive: false }, START_1212)).toBe(false);
    expect(bundleStatus({ ...day1212, isActive: false }, START_1212)).toBe('off');
  });

  it('loadFlashFootprint (giờ vàng đè bộ) dùng cùng nửa mở với bộ', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await loadFlashFootprint({ flashSaleItem: { findMany } } as never, START_1312, ['p1']);
    expect(findMany.mock.calls[0]![0].where.flashSale).toEqual({ isActive: true, startAt: { lte: START_1312 }, endAt: { gt: START_1312 } });
  });

  // Giá Giờ vàng không rẻ hơn giá đang bán thì giỏ tính dòng thường (priceFlashLine): món đó không "đè" bộ, bộ không bị ẩn oan.
  it('loadFlashFootprint bỏ suất có giá Giờ vàng không rẻ hơn giá đang bán (giỏ tính dòng thường, bộ vẫn áp)', async () => {
    const row = (variationId: string, flashPrice: number, over: { salePrice?: number | null; retailPrice?: number } = {}) => ({
      variationId, flashPrice, soldCount: 0, quota: 10, variation: { productId: 'p1', salePrice: over.salePrice ?? null, retailPrice: over.retailPrice ?? 100_000 },
    });
    const findMany = jest.fn().mockResolvedValue([row('ok', 85_000), row('stale', 85_000, { salePrice: 79_000 }), row('equal', 100_000)]);
    const fp = await loadFlashFootprint({ flashSaleItem: { findMany } } as never, START_1312, ['p1']);
    expect([...fp.variationIds]).toEqual(['ok']);
  });

  it('W418c: loadFlashFootprint bỏ suất giảm ngoài khung cấu hình (giỏ tính dòng thường nên không làm hụt bộ)', async () => {
    const row = (variationId: string, flashPrice: number) => ({
      variationId, flashPrice, soldCount: 0, quota: 10, variation: { productId: 'p1', salePrice: null, retailPrice: 100_000 },
    });
    const findMany = jest.fn().mockResolvedValue([row('ok', 85_000), row('tooDeep', 5_000), row('tooSmall', 99_000)]);
    const fp = await loadFlashFootprint({ flashSaleItem: { findMany } } as never, START_1312, ['p1'], { minPct: 0.05, maxPct: 0.9 });
    expect([...fp.variationIds]).toEqual(['ok']);
  });
});

describe('W264 ComboService.computeWithGroups: giảm combo theo giờ VN, DB giả lọc đúng điều kiện bundleLiveWhere', () => {
  const config = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? false : fb) } as never;
  const row = (id: string, pct: number, startAt: Date, endAt: Date) => ({
    id,
    kind: 'BUNDLE_PCT',
    title: id,
    pct,
    anchorProductId: null,
    anchorProduct: null,
    createdById: null,
    isActive: true,
    startAt,
    endAt,
    items: [
      { productId: 'p1', variationId: null, addonPrice: null, refPrice: null, maxQty: 1, product: { storefrontId: null } },
      { productId: 'p2', variationId: null, addonPrice: null, refPrice: null, maxQty: 1, product: { storefrontId: null } },
    ],
  });
  const lines = [
    { variationId: 'v1', productId: 'p1', total: 100_000, quantity: 1 },
    { variationId: 'v2', productId: 'p2', total: 100_000, quantity: 1 },
  ];
  /** `bundle.findMany` giả: lọc các dòng theo `isActive/startAt/endAt` của where, bỏ qua điều kiện sản phẩm (cả hai dòng đều có p1 và p2). */
  const prismaWith = (rows: ReturnType<typeof row>[]) =>
    ({
      bundle: {
        findMany: jest.fn(async ({ where }: { where: { isActive: boolean; startAt: TimeClause; endAt: TimeClause } }) =>
          rows.filter((r) => r.isActive === where.isActive && r.startAt.getTime() <= (where.startAt.lte as Date).getTime() && r.endAt.getTime() > (where.endAt.gt as Date).getTime()),
        ),
      },
      user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    }) as never;
  const discountAt = async (rows: ReturnType<typeof row>[], now: Date) => (await new ComboService(prismaWith(rows), config).computeWithGroups(null, lines, undefined, now)).total;

  it('combo 12.12 (00:00 12/12 → 00:00 13/12 VN): không giảm lúc 16:59:59.999Z hôm trước, giảm từ 17:00:00.000Z, còn giảm tới 16:59:59.999Z, hết giảm đúng 17:00:00.000Z', async () => {
    const rows = [row('b1212', 10, START_1212, START_1312)];
    expect(await discountAt(rows, LAST_MS_1112)).toBe(0);
    expect(await discountAt(rows, START_1212)).toBe(20_000);
    expect(await discountAt(rows, LAST_MS_1212)).toBe(20_000);
    expect(await discountAt(rows, START_1312)).toBe(0);
  });

  it('hai combo nối nhau đúng nửa đêm (10% rồi 20%): tại mỗi mốc chỉ một combo giảm, không cộng dồn, không hở', async () => {
    const rows = [row('truoc', 10, iso('2026-12-10T17:00:00.000Z'), START_1212), row('sau', 20, START_1212, START_1312)];
    expect(await discountAt(rows, LAST_MS_1112)).toBe(20_000); // 10% của 200.000
    expect(await discountAt(rows, START_1212)).toBe(40_000); // 20%
    expect(await discountAt(rows, LAST_MS_1212)).toBe(40_000);
  });
});

describe('W264 bộ 12.12 + Tết (campaign-1212-tet): mốc theo giờ VN, không theo múi giờ máy chủ', () => {
  it('mã 12.12 bắt đầu đúng 00:00 10/12 VN (2026-12-09T17:00:00Z)', () => {
    for (const c of CAMPAIGN_1212_COUPONS) {
      expect(c.startAt.toISOString()).toBe('2026-12-09T17:00:00.000Z');
      expect(formatVnDate(c.startAt)).toBe('10/12/2026');
    }
  });

  it('mã 12.12 hết trong giây cuối của ngày 12/12 VN: không sớm hơn 16:59:59Z và không muộn hơn 16:59:59.999Z', () => {
    for (const c of CAMPAIGN_1212_COUPONS) {
      expect(formatVnDate(c.endAt)).toBe('12/12/2026');
      expect(c.endAt.getTime()).toBeGreaterThanOrEqual(iso('2026-12-12T16:59:59.000Z').getTime());
      expect(c.endAt.getTime()).toBeLessThanOrEqual(LAST_MS_1212.getTime());
    }
  });

  it('combo Tết hết 23:45 ngày 05/02/2027 VN (16:45Z)', () => {
    expect(TET_COMBO_END.toISOString()).toBe('2027-02-05T16:45:00.000Z');
    expect(formatVnDate(TET_COMBO_END)).toBe('05/02/2027');
    expect(TET_COMBOS.length).toBeGreaterThan(0);
  });
});

describe('W264 DTO bộ combo/mua kèm: thời gian phải kèm múi giờ (chuỗi trần bị đọc theo múi giờ máy chủ, lệch 7 tiếng)', () => {
  const pipe = createValidationPipe();
  const run = (metatype: new () => object, value: Record<string, unknown>) => pipe.transform(value, { type: 'body', metatype, data: undefined });
  const messagesOf = async (metatype: new () => object, value: Record<string, unknown>): Promise<string[]> => {
    try {
      await run(metatype, value);
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      return ((e as BadRequestException).getResponse() as { message: string[] }).message;
    }
    return [];
  };
  const base = { kind: 'BUNDLE_PCT', title: 'Combo 12.12', pct: 10, items: [{ productId: 'p1' }, { productId: 'p2' }] };

  it('nhận ISO có Z hoặc có độ lệch +07:00', async () => {
    await expect(run(CreateBundleDto, { ...base, startAt: '2026-12-11T17:00:00.000Z', endAt: '2026-12-12T23:59:59.999+07:00' })).resolves.toBeDefined();
    await expect(run(UpdateBundleDto, { endAt: '2026-12-12T17:00:00Z' })).resolves.toBeDefined();
  });

  it.each(['2026-12-12', '2026-12-12T23:59:59', '2026-12-12T23:59', '2026-12-12T23:59:59.999'])('từ chối %s (không có múi giờ) với câu tiếng Việt nêu cách sửa', async (bad) => {
    const msgs = await messagesOf(CreateBundleDto, { ...base, startAt: '2026-12-11T17:00:00Z', endAt: bad });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/Thời gian kết thúc.*múi giờ/);
    const upd = await messagesOf(UpdateBundleDto, { startAt: bad });
    expect(upd[0]).toMatch(/Thời gian bắt đầu.*múi giờ/);
  });

  it('chuỗi không phải ngày vẫn chỉ nhận một câu "ngày giờ hợp lệ"', async () => {
    expect(await messagesOf(CreateBundleDto, { ...base, startAt: 'abc', endAt: '2026-12-12T17:00:00Z' })).toEqual(['Thời gian bắt đầu phải là ngày giờ hợp lệ (ISO 8601).']);
  });
});
