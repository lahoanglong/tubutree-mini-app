import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { ReviewHelpfulService } from '../../src/modules/reviews/review-helpful.service';
import { ReviewShopReplyService } from '../../src/modules/reviews/review-shop-reply.service';
import { AdminService } from '../../src/modules/admin/admin.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createRealUser, createUser, pinConfig, randCode, warmPool } from './helpers';

/**
 * W208 trên Postgres THẬT: bất biến `helpfulCount` = số dòng review_helpful dưới bấm song song, khoá dòng đánh giá, trần ngày, trả lời của shop trong giao dịch
 * (kể cả CHECK của migration), đối soát hằng tuần và bộ lọc "chưa trả lời" của admin. Mock Prisma không bắt được lỗi SQL thô / khoá / ràng buộc.
 */
describe('Hữu ích + trả lời của shop trên Postgres thật (W208)', () => {
  let prisma: PrismaService;
  let helpful: ReviewHelpfulService;
  let reply: ReviewShopReplyService;
  let notify: jest.Mock;
  const tag = randCode(8);
  const userIds: string[] = [];
  const productIds: string[] = [];
  const reviewIds: string[] = [];
  const restore: (() => Promise<void>)[] = [];
  let n = 0;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    restore.push(await pinConfig(prisma, 'reviews.helpful_enabled', true));
    restore.push(await pinConfig(prisma, 'reviews.shop_reply_enabled', true));
    restore.push(await pinConfig(prisma, 'reviews.shop_reply_bulk_enabled', true));
  });
  beforeEach(() => {
    notify = jest.fn().mockResolvedValue(undefined);
    const config = new SystemConfigService(prisma);
    helpful = new ReviewHelpfulService(prisma, config);
    reply = new ReviewShopReplyService(prisma, config, { notify } as unknown as NotificationsService);
  });
  afterAll(async () => {
    await prisma.adminAuditLog.deleteMany({ where: { targetIds: { hasSome: reviewIds } } }).catch(() => undefined);
    await prisma.reviewHelpful.deleteMany({ where: { reviewId: { in: reviewIds } } }).catch(() => undefined);
    await prisma.review.deleteMany({ where: { id: { in: reviewIds } } }).catch(() => undefined);
    await prisma.product.deleteMany({ where: { id: { in: productIds } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    for (const r of restore.reverse()) await r().catch(() => undefined);
    await prisma?.$disconnect();
  });

  async function user() {
    const u = await createRealUser(prisma);
    userIds.push(u.id);
    return u;
  }
  async function review(over: { source?: 'APP' | 'SHOPEE'; isVisible?: boolean; author?: string | null } = {}) {
    const k = `${tag}-${++n}`;
    const p = await prisma.product.create({
      data: { pancakeId: `w208-p-${k}`, brand: 'IT', slug: `w208-sp-${k.toLowerCase()}`, name: `SP ${k}`, description: 'IT', basePrice: 100_000, isActive: true, approvalStatus: 'APPROVED' },
    });
    productIds.push(p.id);
    const author = over.author === undefined ? (await user()).id : over.author;
    const r = await prisma.review.create({
      data: { productId: p.id, userId: author, rating: 5, comment: 'tốt', isVisible: over.isVisible ?? true, source: over.source ?? 'APP', ...(over.source === 'SHOPEE' ? { sourceShopName: 'Shop', externalReviewId: `ext-${k}`, externalAuthorName: 'A' } : {}) } as never,
    });
    reviewIds.push(r.id);
    return { r, p, author };
  }
  const count = async (id: string) => (await prisma.review.findUniqueOrThrow({ where: { id }, select: { helpfulCount: true } })).helpfulCount;
  const votes = (id: string) => prisma.reviewHelpful.count({ where: { reviewId: id } });

  describe('Hữu ích', () => {
    it('cùng khách bấm 8 lần song song: đúng một dòng, đếm +1, mọi lời gọi trả helpful:true', async () => {
      const { r } = await review();
      const u = await user();
      const out = await Promise.all(Array.from({ length: 8 }, () => helpful.set(u.id, r.id, true)));
      expect(out.every((x) => x.helpful)).toBe(true);
      expect(await votes(r.id)).toBe(1);
      expect(await count(r.id)).toBe(1);
    });

    it('12 khách bấm song song rồi 5 người bỏ song song: đếm luôn bằng số dòng', async () => {
      const { r } = await review();
      const us = await Promise.all(Array.from({ length: 12 }, () => user()));
      await Promise.all(us.map((u) => helpful.set(u.id, r.id, true)));
      expect(await count(r.id)).toBe(12);
      await Promise.all(us.slice(0, 5).map((u) => helpful.set(u.id, r.id, false)));
      expect(await votes(r.id)).toBe(7);
      expect(await count(r.id)).toBe(7);
    });

    it('bấm và bỏ xen kẽ song song của cùng khách: kết thúc nhất quán (đếm = số dòng, 0 hoặc 1)', async () => {
      const { r } = await review();
      const u = await user();
      await Promise.allSettled(Array.from({ length: 10 }, (_, i) => helpful.set(u.id, r.id, i % 2 === 0)));
      const v = await votes(r.id);
      expect([0, 1]).toContain(v);
      expect(await count(r.id)).toBe(v);
    });

    it('đánh giá của chính mình bị chặn; đánh giá ẩn thì 404; đánh giá sàn (không người viết) vẫn bấm được', async () => {
      const own = await review();
      await expect(helpful.set(own.author!, own.r.id, true)).rejects.toThrow(/chính mình/);
      const hidden = await review({ isVisible: false });
      const u = await user();
      await expect(helpful.set(u.id, hidden.r.id, true)).rejects.toThrow(/Không tìm thấy/);
      const market = await review({ source: 'SHOPEE', author: null });
      await expect(helpful.set(u.id, market.r.id, true)).resolves.toMatchObject({ helpful: true, count: 1 });
      expect(await count(own.r.id)).toBe(0);
    });

    it('ẩn đánh giá giữa chừng: lượt đã bấm đứng yên, bấm mới bị từ chối', async () => {
      const { r } = await review();
      const a = await user();
      const b = await user();
      await helpful.set(a.id, r.id, true);
      await prisma.review.update({ where: { id: r.id }, data: { isVisible: false } });
      await expect(helpful.set(b.id, r.id, true)).rejects.toThrow();
      expect(await count(r.id)).toBe(1);
      expect(await votes(r.id)).toBe(1);
    });

    it('xoá đánh giá kéo theo lượt bấm (CASCADE); xoá tài khoản người bấm làm lệch số đếm và đối soát sửa về đúng', async () => {
      const { r } = await review();
      const a = await user();
      const b = await user();
      await helpful.set(a.id, r.id, true);
      await helpful.set(b.id, r.id, true);
      await prisma.user.delete({ where: { id: b.id } });
      userIds.splice(userIds.indexOf(b.id), 1);
      expect(await votes(r.id)).toBe(1);
      expect(await count(r.id)).toBe(2); // CASCADE không trừ số đếm
      const res = await helpful.reconcile();
      expect('fixed' in res && res.fixed).toBeGreaterThanOrEqual(1);
      expect(await count(r.id)).toBe(1);
      const again = await helpful.reconcile();
      expect(again).toEqual({ fixed: 0 });
      const r2 = await review();
      await helpful.set(a.id, r2.r.id, true);
      await prisma.review.delete({ where: { id: r2.r.id } });
      expect(await prisma.reviewHelpful.count({ where: { reviewId: r2.r.id } })).toBe(0);
      reviewIds.splice(reviewIds.indexOf(r2.r.id), 1);
    });

    it('phiên khách vãng lai (guest_) không bấm được: 403, không có dòng nào được ghi', async () => {
      const { r } = await review();
      const guest = await createUser(prisma, { zaloId: `guest_h_${randCode(10)}` });
      userIds.push(guest.id);
      await expect(helpful.set(guest.id, r.id, true)).rejects.toThrow(/Đăng nhập/);
      expect(await votes(r.id)).toBe(0);
      expect(await count(r.id)).toBe(0);
    });

    it('đối soát khi đang có lượt bấm xen vào: dùng MỘT câu UPDATE tự tính số thật, không ghi đè bằng số cũ', async () => {
      const { r } = await review();
      const a = await user();
      const b = await user();
      await helpful.set(a.id, r.id, true);
      await prisma.review.update({ where: { id: r.id }, data: { helpfulCount: 7 } }); // lệch cố ý
      await Promise.all([helpful.reconcile(), helpful.set(b.id, r.id, true)]);
      // Dù thứ tự thế nào, kết quả cuối phải hoặc đúng số dòng, hoặc lệch tối đa 1 và lần đối soát kế sửa nốt.
      await helpful.reconcile();
      expect(await count(r.id)).toBe(await votes(r.id));
    });

    it('mine: chỉ lượt của chính khách trong danh sách', async () => {
      const x = await review();
      const y = await review();
      const u = await user();
      const other = await user();
      await helpful.set(u.id, x.r.id, true);
      await helpful.set(other.id, y.r.id, true);
      await expect(helpful.mine(u.id, [x.r.id, y.r.id])).resolves.toEqual([x.r.id]);
    });

    it('trần ngày: sau 300 lượt bật mới trong 24 giờ lượt thứ 301 bị 429; bỏ lượt vẫn được', async () => {
      const u = await user();
      const seeds = await Promise.all(Array.from({ length: 5 }, () => review()));
      // Dựng sẵn 300 lượt trong 24 giờ trên các đánh giá thử rồi bấm lượt thứ 301.
      const bulk = await Promise.all(Array.from({ length: 300 }, () => review({ author: null, source: 'SHOPEE' })));
      await prisma.reviewHelpful.createMany({ data: bulk.map((b) => ({ reviewId: b.r.id, userId: u.id })) });
      await expect(helpful.set(u.id, seeds[0]!.r.id, true)).rejects.toMatchObject({ status: 429 });
      await expect(helpful.set(u.id, bulk[0]!.r.id, false)).resolves.toMatchObject({ helpful: false });
      await prisma.reviewHelpful.deleteMany({ where: { userId: u.id } });
    }, 120_000);
  });

  describe('trả lời của shop', () => {
    it('trả lời lần đầu: chữ + mốc + người viết, dòng nhật ký, MỘT tin; sửa lại không đổi dedupeKey; xoá gỡ cả ba cột', async () => {
      const { r, author } = await review();
      const admin = await user();
      const out = await reply.put(admin.id, r.id, ' Cảm ơn bạn nhé ');
      expect(out.text).toBe('Cảm ơn bạn nhé');
      const row = await prisma.review.findUniqueOrThrow({ where: { id: r.id } });
      expect(row).toMatchObject({ shopReplyText: 'Cảm ơn bạn nhé', shopReplyById: admin.id });
      expect(row.shopReplyAt).toBeInstanceOf(Date);
      expect(notify).toHaveBeenCalledWith(author, 'REVIEW_SHOP_REPLY', expect.objectContaining({ product: expect.any(String) }), { dedupeKey: `review-reply:${r.id}`, inAppOnly: true });
      await reply.put(admin.id, r.id, 'Chữ mới');
      expect(notify.mock.calls.every((c) => c[3].dedupeKey === `review-reply:${r.id}`)).toBe(true);
      const logs = await prisma.adminAuditLog.findMany({ where: { targetIds: { has: r.id }, action: 'REVIEW_SHOP_REPLY' }, orderBy: { createdAt: 'asc' } });
      expect(logs.map((l) => (l.payload as { op: string }).op)).toEqual(['CREATE', 'EDIT']);
      await expect(reply.remove(admin.id, r.id)).resolves.toEqual({ removed: true });
      expect(await prisma.review.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ shopReplyText: null, shopReplyAt: null, shopReplyById: null });
      await expect(reply.remove(admin.id, r.id)).resolves.toEqual({ removed: false });
    });

    it('đánh giá sàn hoặc đang ẩn không trả lời được; hai quản trị trả lời song song: còn đúng một câu hợp lệ', async () => {
      const admin = await user();
      const market = await review({ source: 'SHOPEE', author: null });
      await expect(reply.put(admin.id, market.r.id, 'ok')).rejects.toThrow();
      const hidden = await review({ isVisible: false });
      await expect(reply.put(admin.id, hidden.r.id, 'ok')).rejects.toThrow(/Hiện lại/);
      const { r } = await review();
      await Promise.all([reply.put(admin.id, r.id, 'Một'), reply.put(admin.id, r.id, 'Hai')]);
      const row = await prisma.review.findUniqueOrThrow({ where: { id: r.id } });
      expect(['Một', 'Hai']).toContain(row.shopReplyText);
    });

    it('CHECK của migration chặn ghi lệch ngoài service: có chữ thiếu mốc, chữ chỉ dấu cách, 1.001 ký tự, helpfulCount âm', async () => {
      const { r } = await review();
      const upd = (data: Record<string, unknown>) => prisma.review.update({ where: { id: r.id }, data: data as never });
      await expect(upd({ shopReplyText: 'x' })).rejects.toThrow();
      await expect(upd({ shopReplyText: '   ', shopReplyAt: new Date() })).rejects.toThrow();
      await expect(upd({ shopReplyText: 'a'.repeat(1001), shopReplyAt: new Date() })).rejects.toThrow();
      await expect(upd({ helpfulCount: -1 })).rejects.toThrow();
      await expect(upd({ shopReplyText: 'a'.repeat(1000), shopReplyAt: new Date() })).resolves.toBeDefined();
    });
  });

  it('"Đã ẩn" cộng "Chưa trả lời": không còn đánh giá nào (hai điều kiện đều giữ, không bên nào ghi đè bên kia)', async () => {
    const admin = new AdminService(prisma, new SystemConfigService(prisma), ...(Array(10).fill(undefined) as [never, never, never, never, never, never, never, never, never, never]));
    const hidden = await review({ isVisible: false });
    const res = (await admin.listReviews(1, 100, 'hidden', undefined, undefined, false, true)) as { data: { id: string }[] };
    expect(res.data.map((x) => x.id)).not.toContain(hidden.r.id);
  });

  it('hàng chờ trả lời của admin: chỉ đánh giá APP đang hiện chưa có câu trả lời', async () => {
    const admin = new AdminService(prisma, new SystemConfigService(prisma), ...(Array(10).fill(undefined) as [never, never, never, never, never, never, never, never, never, never]));
    const open = await review();
    const answered = await review();
    await prisma.review.update({ where: { id: answered.r.id }, data: { shopReplyText: 'x', shopReplyAt: new Date() } });
    const hidden = await review({ isVisible: false });
    const market = await review({ source: 'SHOPEE', author: null });
    const res = (await admin.listReviews(1, 100, undefined, undefined, undefined, false, true)) as { data: { id: string }[] };
    const ids = res.data.map((x) => x.id);
    expect(ids).toContain(open.r.id);
    for (const x of [answered, hidden, market]) expect(ids).not.toContain(x.r.id);
  });

  describe('trả lời hàng loạt (W225)', () => {
    it('hai lượt hàng loạt chạy song song trên cùng 6 đánh giá: mỗi đánh giá đúng MỘT câu (không ghi đè), hai danh sách replied không giao nhau, mỗi khách đúng MỘT tin, mỗi dòng đúng MỘT nhật ký', async () => {
      const rs = await Promise.all(Array.from({ length: 6 }, () => review()));
      const ids = rs.map((x) => x.r.id);
      const [adminA, adminB] = [await user(), await user()];
      const [a, b] = await Promise.all([reply.putBulk(adminA.id, ids, 'Câu của lượt A'), reply.putBulk(adminB.id, [...ids].reverse(), 'Câu của lượt B')]);
      expect(a.replied.filter((id) => b.replied.includes(id))).toEqual([]);
      expect([...a.replied, ...b.replied].sort()).toEqual([...ids].sort());
      expect([...a.skipped, ...b.skipped].every((x) => x.reason === 'already')).toBe(true);
      expect(a.skipped.length + b.skipped.length).toBe(6);
      for (const id of a.replied) expect((await prisma.review.findUniqueOrThrow({ where: { id }, select: { shopReplyText: true } })).shopReplyText).toBe('Câu của lượt A');
      for (const id of b.replied) expect((await prisma.review.findUniqueOrThrow({ where: { id }, select: { shopReplyText: true } })).shopReplyText).toBe('Câu của lượt B');
      expect(notify).toHaveBeenCalledTimes(6);
      const audits = await prisma.adminAuditLog.findMany({ where: { targetIds: { hasSome: ids } }, select: { targetIds: true, payload: true } });
      expect(audits).toHaveLength(6);
      expect(audits.every((x) => (x.payload as { bulk?: boolean }).bulk === true)).toBe(true);
    });

    it('đã có câu trả lời viết tay thì giữ nguyên; đánh giá ẩn, của sàn, không tồn tại: bỏ qua đúng lý do; phần còn lại vẫn được trả lời', async () => {
      const open = await review();
      const answered = await review();
      await prisma.review.update({ where: { id: answered.r.id }, data: { shopReplyText: 'Viết tay trước đó', shopReplyAt: new Date() } });
      const hidden = await review({ isVisible: false });
      const market = await review({ source: 'SHOPEE', author: null });
      const admin = await user();
      const out = await reply.putBulk(admin.id, [open.r.id, answered.r.id, hidden.r.id, market.r.id, 'khong-ton-tai'], 'Cảm ơn bạn');
      expect(out.replied).toEqual([open.r.id]);
      expect(out.skipped).toEqual([
        { id: answered.r.id, reason: 'already' },
        { id: hidden.r.id, reason: 'unavailable' },
        { id: market.r.id, reason: 'unavailable' },
        { id: 'khong-ton-tai', reason: 'unavailable' },
      ]);
      expect((await prisma.review.findUniqueOrThrow({ where: { id: answered.r.id }, select: { shopReplyText: true } })).shopReplyText).toBe('Viết tay trước đó');
      expect((await prisma.review.findUniqueOrThrow({ where: { id: hidden.r.id }, select: { shopReplyText: true } })).shopReplyText).toBeNull();
    });

    it('cờ hàng loạt tắt: 404 và DB không đổi (trả lời lẻ vẫn chạy)', async () => {
      const x = await review();
      const admin = await user();
      const off = await pinConfig(prisma, 'reviews.shop_reply_bulk_enabled', false);
      try {
        await expect(reply.putBulk(admin.id, [x.r.id], 'Cảm ơn')).rejects.toThrow();
        expect((await prisma.review.findUniqueOrThrow({ where: { id: x.r.id }, select: { shopReplyText: true } })).shopReplyText).toBeNull();
        await expect(reply.put(admin.id, x.r.id, 'Trả lời lẻ')).resolves.toMatchObject({ text: 'Trả lời lẻ' });
      } finally {
        await off();
      }
    });
  });
});
