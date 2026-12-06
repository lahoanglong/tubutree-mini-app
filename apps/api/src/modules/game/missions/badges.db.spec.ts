import { PrismaClient } from '@prisma/client';
import { BADGE_IDS } from '@tubutree/shared-types';
import { BadgesService } from './badges.service';

/**
 * Cron huy hiệu đêm chạy SQL THẬT trên Postgres (không giả $executeRaw). Mặc định bỏ qua; chạy bằng
 *   BADGES_DB_URL=postgresql://… npx jest src/modules/game/missions/badges.db.spec.ts
 * trên DB TẠM đã `prisma migrate deploy` (vd docker run --rm --tmpfs postgres:16-alpine). Không bao giờ trỏ vào PROD: spec ghi và xoá dữ liệu.
 */
const url = process.env.BADGES_DB_URL;
// Spec TRUNCATE reviews/game_profiles/user_badges: chỉ chạy trên Postgres cục bộ và không phải DB dev/PROD tên `tubutree`.
if (url) {
  const u = new URL(url);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (!loopback || u.pathname === '/tubutree') {
    throw new Error('badges.db.spec: BADGES_DB_URL phải là DB tạm trên máy này (không phải DB `tubutree`).');
  }
}
const suite = url ? describe : describe.skip;

suite('BadgesService.grantNightly trên Postgres thật', () => {
  // Dựng client trong beforeAll: khi bị bỏ qua (không có BADGES_DB_URL) không được tạo kết nối.
  let prisma: PrismaClient;
  let service: BadgesService;
  const config = { get: jest.fn().mockResolvedValue(true) };

  const seed = async () => {
    await prisma.$transaction(async (tx) => {
      // Bỏ ràng buộc khoá ngoại trong giao dịch này để chỉ dựng đúng các dòng mà luật huy hiệu đọc.
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica'");
      await tx.$executeRawUnsafe('TRUNCATE user_badges, reviews, game_profiles, variations, order_items, return_requests, return_request_items CASCADE');
      for (const id of ['u-streak', 'u-photo', 'u-none', 'u-queued', 'u-hidden', 'u-returned', 'u-approved']) {
        await tx.$executeRawUnsafe(
          `INSERT INTO users (id, "referralCode", "updatedAt") VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
          id,
          `RC-${id}`,
        );
      }
      await tx.$executeRawUnsafe(
        `INSERT INTO game_profiles (id, "userId", "streakDays", "longestStreak") VALUES ('gp1', 'u-streak', 8, 8)`,
      );
      // Đánh giá có ảnh của khách thật, và đánh giá có ảnh nhập từ sàn (userId null): dòng thứ hai là nguyên nhân lỗi 23502 trên PROD 03/12.
      await tx.$executeRawUnsafe(
        `INSERT INTO reviews (id, "productId", "userId", rating, images) VALUES ('r-real', 'p1', 'u-photo', 5, ARRAY['a.jpg'])`,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO reviews (id, "productId", "userId", rating, images) VALUES ('r-null', 'p1', NULL, 5, ARRAY['b.jpg'])`,
      );
      // Ba ca lệch với nhiệm vụ REVIEW_3: ảnh đang chờ duyệt, ảnh bị ẩn khỏi hàng chờ (isVisible false), sản phẩm đã có dòng trả được duyệt; và một ca đã duyệt thì tính.
      await tx.$executeRawUnsafe(
        `INSERT INTO reviews (id, "productId", "userId", rating, images, "photoQueuedAt", "isVisible") VALUES ('r-queued', 'p1', 'u-queued', 5, ARRAY['c.jpg'], now(), true)`,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO reviews (id, "productId", "userId", rating, images, "photoQueuedAt", "isVisible") VALUES ('r-hidden', 'p1', 'u-hidden', 5, ARRAY['d.jpg'], now(), false)`,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO reviews (id, "productId", "userId", "orderId", rating, images) VALUES ('r-ret', 'p1', 'u-returned', 'o-ret', 5, ARRAY['e.jpg'])`,
      );
      await tx.$executeRawUnsafe(`INSERT INTO variations (id, "productId", sku, name, attributes, "retailPrice") VALUES ('va1', 'p1', 'sku1', 'v', '{}', 100000)`);
      await tx.$executeRawUnsafe(`INSERT INTO order_items (id, "orderId", "variationId", "productName", "variationName", "unitPrice", quantity, total) VALUES ('oi1', 'o-ret', 'va1', 'p', 'v', 100000, 1, 100000)`);
      await tx.$executeRawUnsafe(`INSERT INTO return_requests (id, "orderId", "userId", reason, status) VALUES ('rr1', 'o-ret', 'u-returned', 'x', 'APPROVED')`);
      await tx.$executeRawUnsafe(`INSERT INTO return_request_items (id, "returnRequestId", "orderItemId", quantity) VALUES ('rri1', 'rr1', 'oi1', 1)`);
      await tx.$executeRawUnsafe(
        `INSERT INTO reviews (id, "productId", "userId", rating, images, "photoQueuedAt", "approvedAt") VALUES ('r-appr', 'p1', 'u-approved', 5, ARRAY['f.jpg'], now(), now())`,
      );
    });
  };

  const badgesOf = async (userId: string) => (await prisma.userBadge.findMany({ where: { userId } })).map((b) => b.badge).sort();

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    service = new BadgesService(prisma as never, config as never);
    await seed();
  });
  afterAll(() => prisma.$disconnect());

  it('đánh giá userId null không làm vỡ cron; các khách đạt thì được cấp đủ', async () => {
    await expect(service.grantNightly()).resolves.toBeUndefined();
    expect(await badgesOf('u-streak')).toEqual(['STREAK_7']);
    expect(await badgesOf('u-photo')).toEqual(['PHOTO_REVIEW']);
    expect(await badgesOf('u-none')).toEqual([]);
  });

  it('PHOTO_REVIEW không tính ảnh đang chờ duyệt, ảnh bị ẩn, sản phẩm đã trả; ảnh đã duyệt thì tính (cùng REVIEW_3)', async () => {
    await service.grantNightly();
    expect(await badgesOf('u-queued')).toEqual([]);
    expect(await badgesOf('u-hidden')).toEqual([]);
    expect(await badgesOf('u-returned')).toEqual([]);
    expect(await badgesOf('u-approved')).toEqual(['PHOTO_REVIEW']);
  });

  it('chạy lại cron không cấp thêm dòng nào (idempotent)', async () => {
    const before = await prisma.userBadge.count();
    const added = await service.award(null);
    expect(Object.values(added).reduce((a, b) => a + b, 0)).toBe(0);
    expect(await prisma.userBadge.count()).toBe(before);
    expect(Object.keys(added).sort()).toEqual([...BADGE_IDS].sort());
  });

  it('khách mở hàng huy hiệu chỉ được chấm cho chính khách đó', async () => {
    await prisma.userBadge.deleteMany({});
    const added = await service.award('u-streak');
    expect(added.STREAK_7).toBe(1);
    expect(added.PHOTO_REVIEW).toBe(0);
    expect(await badgesOf('u-photo')).toEqual([]);
  });

  it('cờ tắt: cron không cấp gì', async () => {
    await prisma.userBadge.deleteMany({});
    config.get.mockResolvedValueOnce(false);
    await service.grantNightly();
    expect(await prisma.userBadge.count()).toBe(0);
  });
});
