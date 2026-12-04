import 'reflect-metadata';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';
import { CouponClaimService } from './coupon-claim.service';
import { CouponCleanupCron } from './coupon-cleanup.cron';
import { CouponCollectService } from './coupon-collect.service';
import { CouponsService } from './coupons.service';

jest.mock('../../common/cron-leader/run-exclusive');

/**
 * W264: cửa sổ hiệu lực của mã quanh sale 12.12 (giờ VN, UTC+7).
 *   Mã "bắt đầu 12/12, hết hạn 12/12":  startAt = 2026-12-11T17:00:00.000Z, endAt = 2026-12-12T16:59:59.999Z.
 * Luật: dùng được khi startAt <= now <= endAt (cả hai đầu gồm), mọi nơi đọc mã (áp mã, xem trước cả ví, nhận mã, kho mã) cùng một luật.
 * Đồng hồ giả để kết quả không phụ thuộc TZ của process.
 */
const START = new Date('2026-12-11T17:00:00.000Z');
const END = new Date('2026-12-12T16:59:59.999Z');
const T = {
  msBeforeOpen: new Date('2026-12-11T16:59:59.999Z'),
  open: new Date('2026-12-11T17:00:00.000Z'),
  lastMs: new Date('2026-12-12T16:59:59.999Z'),
  closed: new Date('2026-12-12T17:00:00.000Z'),
};

const REAL_USER = { id: 'u1', tierId: null, phone: '0912345678', phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'), zaloId: 'z1', role: 'CUSTOMER' };

function coupon(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    code: 'TUBU1212',
    type: 'PERCENT',
    value: 12,
    minOrder: null,
    maxDiscount: 50_000,
    startAt: START,
    endAt: END,
    perUserLimit: 1,
    usageLimit: null,
    isActive: true,
    scope: 'PUBLIC',
    scopeMeta: null,
    newCustomerOnly: false,
    ...over,
  };
}

function validateService(c: unknown) {
  const prisma = {
    coupon: { findUnique: jest.fn().mockResolvedValue({ ...(c as object), _count: { redemptions: 0 } }) },
    couponRedemption: { count: jest.fn().mockResolvedValue(0) },
    user: { findUnique: jest.fn().mockResolvedValue(REAL_USER) },
  } as unknown as PrismaService;
  return new CouponsService(prisma);
}

function previewService(c: unknown) {
  const prisma = {
    coupon: { findMany: jest.fn().mockResolvedValue([c]) },
    user: { findUnique: jest.fn().mockResolvedValue(REAL_USER) },
    couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
    couponClaim: { findMany: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  return new CouponsService(prisma);
}

describe('W264 CouponsService: cửa sổ mã 12.12 tại đúng mốc', () => {
  afterEach(() => jest.useRealTimers());
  const at = (d: Date) => jest.useFakeTimers().setSystemTime(d);

  it('validateAndCompute: 16:59:59.999Z ngày 11/12 → chưa dùng được, báo "từ ngày 12/12/2026"', async () => {
    at(T.msBeforeOpen);
    await expect(validateService(coupon()).validateAndCompute('TUBU1212', 'u1', 500_000)).rejects.toThrow('Mã giảm giá chưa dùng được, bắt đầu từ ngày 12/12/2026.');
  });

  it('validateAndCompute: đúng 17:00:00.000Z = 00:00 VN 12/12 → dùng được (startAt gồm)', async () => {
    at(T.open);
    await expect(validateService(coupon()).validateAndCompute('TUBU1212', 'u1', 500_000)).resolves.toMatchObject({ code: 'TUBU1212', discount: 50_000 });
  });

  it('validateAndCompute: ms cuối 16:59:59.999Z ngày 12/12 → còn dùng được (endAt gồm)', async () => {
    at(T.lastMs);
    await expect(validateService(coupon()).validateAndCompute('TUBU1212', 'u1', 500_000)).resolves.toMatchObject({ code: 'TUBU1212' });
  });

  it('validateAndCompute: 17:00:00.000Z = 00:00 VN 13/12 → hết hạn, báo "hết hạn vào ngày 12/12/2026"', async () => {
    at(T.closed);
    await expect(validateService(coupon()).validateAndCompute('TUBU1212', 'u1', 500_000)).rejects.toThrow('Mã giảm giá đã hết hạn vào ngày 12/12/2026.');
  });

  it('mã mở lúc 00:00 VN của chính ngày hôm nay (chưa tới giờ): lời báo ghi cả giờ "lúc 00:00 12/12/2026"', async () => {
    at(new Date('2026-12-11T17:00:00.000Z'));
    const later = coupon({ startAt: new Date('2026-12-11T17:00:00.001Z') });
    await expect(validateService(later).validateAndCompute('TUBU1212', 'u1', 500_000)).rejects.toThrow('bắt đầu lúc 00:00 12/12/2026');
  });

  it('previewMany (cả ví) cùng luật với validateAndCompute ở bốn mốc', async () => {
    const run = async (d: Date) => {
      at(d);
      const out = await previewService(coupon()).previewMany(['TUBU1212'], 'u1', 500_000);
      return out.get('TUBU1212');
    };
    expect(await run(T.msBeforeOpen)).toMatchObject({ message: 'Mã giảm giá chưa dùng được, bắt đầu từ ngày 12/12/2026.' });
    expect(await run(T.open)).toMatchObject({ code: 'TUBU1212', discount: 50_000 });
    expect(await run(T.lastMs)).toMatchObject({ code: 'TUBU1212', discount: 50_000 });
    expect(await run(T.closed)).toMatchObject({ message: 'Mã giảm giá đã hết hạn vào ngày 12/12/2026.' });
  });
});

describe('W264 CouponClaimService.claim: cùng cửa sổ', () => {
  afterEach(() => jest.useRealTimers());
  const at = (d: Date) => jest.useFakeTimers().setSystemTime(d);

  function claimService(c: unknown) {
    const base: Record<string, unknown> = {
      coupon: { findUnique: jest.fn().mockResolvedValue(c) },
      user: { findUnique: jest.fn().mockResolvedValue(REAL_USER) },
      couponClaim: { findUnique: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      couponRedemption: { count: jest.fn().mockResolvedValue(0) },
      order: { findFirst: jest.fn().mockResolvedValue(null) },
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    base.$transaction = jest.fn().mockImplementation((cb: (tx: unknown) => unknown) => cb(base));
    return new CouponClaimService(base as unknown as PrismaService);
  }
  const card = () => coupon({ scope: 'CLAIM', usageLimit: 100 });

  it('16:59:59.999Z ngày 11/12 → "áp dụng từ ngày 12/12/2026"', async () => {
    at(T.msBeforeOpen);
    await expect(claimService(card()).claim('u1', 'TUBU1212')).rejects.toThrow('Mã giảm giá áp dụng từ ngày 12/12/2026.');
  });

  it('nhận được ở đúng 17:00:00.000Z và ở ms cuối 16:59:59.999Z ngày 12/12', async () => {
    at(T.open);
    await expect(claimService(card()).claim('u1', 'TUBU1212')).resolves.toMatchObject({ code: 'TUBU1212', alreadyClaimed: false });
    at(T.lastMs);
    await expect(claimService(card()).claim('u1', 'TUBU1212')).resolves.toMatchObject({ code: 'TUBU1212' });
  });

  it('17:00:00.000Z ngày 12/12 → hết hạn', async () => {
    at(T.closed);
    await expect(claimService(card()).claim('u1', 'TUBU1212')).rejects.toThrow('Mã giảm giá đã hết hạn.');
  });
});

describe('W264 CouponCollectService: kho mã so theo thời điểm, gồm cả hai đầu', () => {
  it('collectable/mine truyền đúng `now` vào startAt lte và endAt gte ở các mốc 0h VN', async () => {
    for (const now of [T.msBeforeOpen, T.open, T.lastMs, T.closed]) {
      const findMany = jest.fn().mockResolvedValue([]);
      const svc = new CouponCollectService({ coupon: { findMany }, couponClaim: { groupBy: jest.fn(), findMany: jest.fn() } } as unknown as PrismaService);
      await svc.collectable(now);
      await svc.mine('u1', now);
      for (const call of findMany.mock.calls) {
        expect(call[0].where).toMatchObject({ startAt: { lte: now }, endAt: { gte: now } });
      }
      expect(findMany).toHaveBeenCalledTimes(2);
    }
  });
});

describe('W264 CouponCleanupCron: ngưỡng dọn tính theo thời điểm, không theo ngày VN', () => {
  afterEach(() => jest.useRealTimers());

  it('lượt chạy ngay mốc 17:00Z: chỉ xoá mã có endAt < now - 90 ngày (endAt đúng bằng mốc thì giữ)', async () => {
    (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
    const executeRaw = jest.fn(async (..._args: unknown[]) => 0);
    const config = { get: jest.fn(async (_k: string, fallback: unknown) => fallback) };
    const cron = new CouponCleanupCron({ $executeRaw: executeRaw } as unknown as PrismaService, config as unknown as SystemConfigService);
    await cron.purgeExpiredPersonal(T.closed);
    const sql = (executeRaw.mock.calls[0]![0] as readonly string[]).join('?');
    const values = executeRaw.mock.calls[0]!.slice(1) as unknown[];
    expect(sql).toContain('c."endAt" < ?');
    expect(values[0]).toEqual(new Date(T.closed.getTime() - 90 * 864e5));
    expect((values[0] as Date).toISOString()).toBe('2026-09-13T17:00:00.000Z');
  });
});
