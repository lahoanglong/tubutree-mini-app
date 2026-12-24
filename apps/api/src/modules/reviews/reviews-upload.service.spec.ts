import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { REVIEW_UPLOAD_SIGNED_ENABLED_KEY, REVIEW_UPLOAD_SIGNED_REQUIRED_KEY, isOwnedReviewUpload, signReviewUpload } from './review-upload';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const ENV = { CLOUDINARY_CLOUD_NAME: 'tubutree', CLOUDINARY_API_KEY: '123456789012345', CLOUDINARY_API_SECRET: 'api-secret', REVIEW_UPLOAD_SECRET: 'owner-secret-0123456789-abcdefghij-XYZ' };
const CFG = { cloudName: 'tubutree', apiKey: ENV.CLOUDINARY_API_KEY, apiSecret: ENV.CLOUDINARY_API_SECRET, secret: ENV.REVIEW_UPLOAD_SECRET };
const analytics = { record: jest.fn().mockResolvedValue(undefined), recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
const loyalty = { pointsExpiresAt: jest.fn(async () => new Date('2027-10-11T00:00:00.000Z')) } as unknown as LoyaltyService;

const imgUrl = (userId: string, orderId: string | undefined, kind: 'image' | 'video' = 'image') =>
  `https://res.cloudinary.com/tubutree/${kind}/upload/v1700000000/${signReviewUpload(CFG, { userId, orderId, kind }).publicId}.${kind === 'image' ? 'jpg' : 'mp4'}`;

function makePrisma(over: { existing?: { images: string[]; videoUrl: string | null } | null; purchases?: { id: string }[]; product?: unknown } = {}) {
  const review = {
    findFirst: jest.fn().mockResolvedValue(over.existing ?? null),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'r1', images: [], imageVersions: [] }),
    update: jest.fn().mockResolvedValue({ id: 'old', images: [], imageVersions: [] }),
    aggregate: jest.fn().mockResolvedValue({ _avg: { rating: 4.5 }, _count: 1 }),
  };
  const base = {
    product: { findUnique: jest.fn().mockResolvedValue(over.product === undefined ? { id: 'p1', slug: 'tinh-dau' } : over.product), update: jest.fn().mockResolvedValue({}) },
    variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1' }]) },
    order: { findMany: jest.fn().mockResolvedValue(over.purchases ?? [{ id: 'o1', code: 'TB-1', deliveredAt: new Date('2026-09-01') }]) },
    review,
    pointsTransaction: { create: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    user: { update: jest.fn(), findUnique: jest.fn().mockResolvedValue({ zaloId: '123456789', phone: null }) },
    returnRequestItem: { findMany: jest.fn().mockResolvedValue([]) },
    orderItem: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([{ status: 'DELIVERED' }]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  const prisma = base as unknown as PrismaService;
  base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown) => cb(prisma));
  return { prisma, review };
}
const cfgOf = (flags: Record<string, boolean>) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k in flags ? flags[k] : fb)) }) as unknown as SystemConfigService;
const svc = (prisma: PrismaService, flags: Record<string, boolean> = {}) => new ReviewsService(prisma, analytics, loyalty, cfgOf(flags));

describe('ReviewsService.signUpload (W198)', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const withEnv = (env: Record<string, string> = ENV) => Object.assign(process.env, env);

  it('cờ tắt (mặc định) hoặc thiếu một khoá: { enabled: false }, không chạm DB', async () => {
    withEnv();
    const { prisma } = makePrisma();
    await expect(svc(prisma, {}).signUpload('u1', { slug: 'tinh-dau', kind: 'image' })).resolves.toEqual({ enabled: false });
    expect(prisma.product.findUnique).not.toHaveBeenCalled();
    for (const k of Object.keys(ENV)) {
      process.env = { ...saved, ...ENV, [k]: '' };
      await expect(svc(prisma, { [REVIEW_UPLOAD_SIGNED_ENABLED_KEY]: true }).signUpload('u1', { slug: 'tinh-dau', kind: 'image' })).resolves.toEqual({ enabled: false });
    }
    expect(prisma.product.findUnique).not.toHaveBeenCalled();
  });

  it('cờ bật + đủ khoá + khách đã mua: cấp chữ ký mang chủ sở hữu và đơn; không lộ api secret/userId', async () => {
    withEnv();
    const { prisma } = makePrisma();
    const r = await svc(prisma, { [REVIEW_UPLOAD_SIGNED_ENABLED_KEY]: true }).signUpload('u1', { slug: 'tinh-dau', orderId: 'o1', kind: 'image' });
    expect(r).toMatchObject({ enabled: true, cloudName: 'tubutree', apiKey: ENV.CLOUDINARY_API_KEY, resourceType: 'image' });
    if (!r.enabled) throw new Error('expected enabled');
    expect(isOwnedReviewUpload(`https://res.cloudinary.com/tubutree/image/upload/${r.publicId}.jpg`, 'image', { userId: 'u1', orderId: 'o1', cloudName: 'tubutree', secret: ENV.REVIEW_UPLOAD_SECRET })).toBe(true);
    expect(isOwnedReviewUpload(`https://res.cloudinary.com/tubutree/image/upload/${r.publicId}.jpg`, 'image', { userId: 'u2', orderId: 'o1', cloudName: 'tubutree', secret: ENV.REVIEW_UPLOAD_SECRET })).toBe(false);
    expect(JSON.stringify(r)).not.toContain(ENV.CLOUDINARY_API_SECRET);
    expect(JSON.stringify(r)).not.toContain(ENV.REVIEW_UPLOAD_SECRET);
  });

  it('không ký cho khách chưa mua, đơn không phải của khách/không có món, hoặc sản phẩm không có', async () => {
    withEnv();
    const on = { [REVIEW_UPLOAD_SIGNED_ENABLED_KEY]: true };
    await expect(svc(makePrisma({ purchases: [] }).prisma, on).signUpload('u1', { slug: 'tinh-dau', kind: 'image' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc(makePrisma().prisma, on).signUpload('u1', { slug: 'tinh-dau', orderId: 'order-of-someone-else', kind: 'image' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc(makePrisma({ product: null }).prisma, on).signUpload('u1', { slug: 'x', kind: 'video' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ReviewsService.create: ảnh/video phải do chính khách tải lên (cờ required, W198)', () => {
  const saved = { ...process.env };
  beforeEach(() => Object.assign(process.env, ENV));
  afterEach(() => {
    process.env = { ...saved };
  });
  const REQ = { [REVIEW_UPLOAD_SIGNED_REQUIRED_KEY]: true, [REVIEW_UPLOAD_SIGNED_ENABLED_KEY]: true };
  const post = (s: ReviewsService, body: Record<string, unknown>) => s.create('u1', 'tinh-dau', { rating: 5, comment: 'tốt', orderId: 'o1', ...body } as never);

  it('cờ tắt: nhận ảnh Cloudinary bất kỳ như cũ (không đọc đánh giá cũ)', async () => {
    const { prisma, review } = makePrisma();
    await post(svc(prisma, {}), { images: ['https://res.cloudinary.com/other/image/upload/x/y.jpg'], videoUrl: 'https://res.cloudinary.com/other/video/upload/v.mp4' });
    expect(review.create).toHaveBeenCalledTimes(1);
  });

  it('bắt buộc bật nhưng cấp chữ ký chưa bật: không chặn (client vẫn tải kiểu cũ, nếu chặn thì mọi ảnh/video Cloudinary bị 400)', async () => {
    const { prisma, review } = makePrisma();
    await post(svc(prisma, { [REVIEW_UPLOAD_SIGNED_REQUIRED_KEY]: true }), { images: ['https://res.cloudinary.com/other/image/upload/x/y.jpg'] });
    expect(review.create).toHaveBeenCalledTimes(1);
  });

  it('cờ bật nhưng thiếu khoá: giữ hành vi cũ (client không ký được)', async () => {
    process.env = { ...saved, ...ENV, REVIEW_UPLOAD_SECRET: '' };
    const { prisma, review } = makePrisma();
    await post(svc(prisma, REQ), { images: ['https://res.cloudinary.com/other/image/upload/x/y.jpg'] });
    expect(review.create).toHaveBeenCalledTimes(1);
  });

  it('cờ bật: ảnh/video do chính khách ký cho đơn này được nhận', async () => {
    const { prisma, review } = makePrisma();
    await post(svc(prisma, REQ), { images: [imgUrl('u1', 'o1'), imgUrl('u1', undefined)], videoUrl: imgUrl('u1', 'o1', 'video') });
    expect(review.create).toHaveBeenCalledTimes(1);
  });

  it('cờ bật: ảnh của khách khác, cloud khác, đơn khác hoặc ảnh sản phẩm bị 400, không ghi gì', async () => {
    for (const bad of [imgUrl('u2', 'o1'), imgUrl('u1', 'o2'), 'https://res.cloudinary.com/other/image/upload/x/y.jpg', 'https://res.cloudinary.com/tubutree/image/upload/v1/products/abc.jpg']) {
      const { prisma, review } = makePrisma();
      await expect(post(svc(prisma, REQ), { images: [imgUrl('u1', 'o1'), bad] })).rejects.toBeInstanceOf(BadRequestException);
      expect(review.create).not.toHaveBeenCalled();
      expect(review.update).not.toHaveBeenCalled();
    }
  });

  it('cờ bật: video của khách khác hoặc ảnh dán làm video bị 400', async () => {
    for (const bad of [imgUrl('u2', 'o1', 'video'), imgUrl('u1', 'o1', 'image')]) {
      const { prisma, review } = makePrisma();
      await expect(post(svc(prisma, REQ), { videoUrl: bad })).rejects.toBeInstanceOf(BadRequestException);
      expect(review.create).not.toHaveBeenCalled();
    }
  });

  it('cờ bật: ảnh base64 không xét; ảnh/video đã nằm sẵn trong chính đánh giá đang sửa được giữ (không vỡ đánh giá cũ), ảnh mới lạ thì không', async () => {
    const legacyImg = 'https://res.cloudinary.com/tubutree/image/upload/v1/old/legacy.jpg';
    const legacyVid = 'https://res.cloudinary.com/tubutree/video/upload/v1/old/legacy.mp4';
    const existing = { images: [legacyImg], videoUrl: legacyVid };
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const ok = makePrisma({ existing });
    await post(svc(ok.prisma, REQ), { images: [legacyImg, png], videoUrl: legacyVid });
    expect(ok.review.update).toHaveBeenCalledTimes(1);
    const bad = makePrisma({ existing });
    await expect(post(svc(bad.prisma, REQ), { images: [legacyImg, 'https://res.cloudinary.com/other/image/upload/x/y.jpg'] })).rejects.toBeInstanceOf(BadRequestException);
    const badVid = makePrisma({ existing });
    await expect(post(svc(badVid.prisma, REQ), { videoUrl: 'https://res.cloudinary.com/other/video/upload/x/y.mp4' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('không có ảnh/video URL thì không đọc đánh giá cũ thêm lần nào', async () => {
    const { prisma, review } = makePrisma();
    await post(svc(prisma, REQ), { images: [] });
    // 1 lần cho vòng lưu (existing), không thêm lần cho kiểm media
    expect(review.findFirst).toHaveBeenCalledTimes(1);
  });
});
