import { BadRequestException, ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { ReviewHelpfulService } from './review-helpful.service';
import { HELPFUL_DAILY_CAP, REVIEW_HELPFUL_ENABLED_KEY } from './review-feedback';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

interface Opts {
  flag?: boolean;
  review?: { id: string; userId: string | null; isVisible: boolean; helpfulCount: number } | null;
  existing?: { id: string } | null;
  votesToday?: number;
  /** Tài khoản của người bấm; mặc định là tài khoản thật (có SĐT). */
  account?: { phone: string | null; zaloId: string | null; phoneVerifiedAt: Date | null } | null;
}
function setup(o: Opts = {}) {
  const review = o.review === undefined ? { id: 'r1', userId: 'author', isVisible: true, helpfulCount: 3 } : o.review;
  const tx = {
    user: { findUnique: jest.fn().mockResolvedValue(o.account === undefined ? { phone: '0900000000', zaloId: null, phoneVerifiedAt: null } : o.account) },
    $queryRaw: jest.fn().mockResolvedValue(review ? [review] : []),
    reviewHelpful: {
      findUnique: jest.fn().mockResolvedValue(o.existing ?? null),
      count: jest.fn().mockResolvedValue(o.votesToday ?? 0),
      create: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
    review: { update: jest.fn(async ({ data }: { data: { helpfulCount: number } }) => ({ helpfulCount: data.helpfulCount })) },
  };
  const prisma = { $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)), reviewHelpful: { findMany: jest.fn().mockResolvedValue([{ reviewId: 'r1' }]) } } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === REVIEW_HELPFUL_ENABLED_KEY ? (o.flag ?? fb) : fb)) } as unknown as SystemConfigService;
  return { svc: new ReviewHelpfulService(prisma, config), tx, prisma };
}

describe('ReviewHelpfulService (W208)', () => {
  it('cờ tắt (mặc định): 404, không chạm DB', async () => {
    const { svc, prisma } = setup({});
    await expect(svc.set('u1', 'r1', true)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.mine('u1', ['r1'])).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('bật: tạo lượt và cộng 1 trong cùng giao dịch, đã khoá dòng đánh giá', async () => {
    const { svc, tx } = setup({ flag: true });
    await expect(svc.set('u1', 'r1', true)).resolves.toEqual({ helpful: true, count: 4 });
    expect(String((tx.$queryRaw.mock.calls[0]![0] as string[]).join(' '))).toContain('FOR UPDATE');
    expect(tx.reviewHelpful.create).toHaveBeenCalledWith({ data: { reviewId: 'r1', userId: 'u1' } });
    expect(tx.review.update).toHaveBeenCalledWith(expect.objectContaining({ data: { helpfulCount: 4 } }));
  });

  it('bấm đôi (đã bật): không tạo thêm, không cộng thêm, trả đúng số hiện tại', async () => {
    const { svc, tx } = setup({ flag: true, existing: { id: 'h1' } });
    await expect(svc.set('u1', 'r1', true)).resolves.toEqual({ helpful: true, count: 3 });
    expect(tx.reviewHelpful.create).not.toHaveBeenCalled();
    expect(tx.review.update).not.toHaveBeenCalled();
  });

  it('bỏ: xoá lượt và trừ 1; bỏ khi chưa bấm không trừ', async () => {
    const a = setup({ flag: true, existing: { id: 'h1' } });
    await expect(a.svc.set('u1', 'r1', false)).resolves.toEqual({ helpful: false, count: 2 });
    expect(a.tx.review.update).toHaveBeenCalledWith(expect.objectContaining({ data: { helpfulCount: 2 } }));
    const b = setup({ flag: true });
    await expect(b.svc.set('u1', 'r1', false)).resolves.toEqual({ helpful: false, count: 3 });
    expect(b.tx.review.update).not.toHaveBeenCalled();
  });

  it('bỏ lượt khi số đếm đang lệch về 0: kẹp ở 0, không ném lỗi CHECK', async () => {
    const { svc, tx } = setup({ flag: true, existing: { id: 'h1' }, review: { id: 'r1', userId: 'author', isVisible: true, helpfulCount: 0 } });
    await expect(svc.set('u1', 'r1', false)).resolves.toEqual({ helpful: false, count: 0 });
    expect(tx.review.update).toHaveBeenCalledWith(expect.objectContaining({ data: { helpfulCount: 0 } }));
  });

  it('phiên khách vãng lai (guest_) và tài khoản không tồn tại không được bấm: 403, không khoá/ghi gì (chống tạo tài khoản khách hàng loạt để nhồi lượt)', async () => {
    for (const account of [{ phone: null, zaloId: 'guest_h_abc', phoneVerifiedAt: null }, null]) {
      const { svc, tx } = setup({ flag: true, account });
      await expect(svc.set('u1', 'r1', true)).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.reviewHelpful.create).not.toHaveBeenCalled();
    }
    // Tài khoản Zalo thật (không SĐT) vẫn bấm được.
    const zalo = setup({ flag: true, account: { phone: null, zaloId: '12345', phoneVerifiedAt: null } });
    await expect(zalo.svc.set('u1', 'r1', true)).resolves.toMatchObject({ helpful: true });
  });

  it('đánh giá của chính mình bị chặn; đánh giá không có hoặc đang ẩn thì 404', async () => {
    await expect(setup({ flag: true }).svc.set('author', 'r1', true)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ flag: true, review: null }).svc.set('u1', 'r1', true)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ flag: true, review: { id: 'r1', userId: 'a', isVisible: false, helpfulCount: 1 } }).svc.set('u1', 'r1', true)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('đánh giá nhập từ sàn (không có người viết) vẫn bấm được', async () => {
    const { svc } = setup({ flag: true, review: { id: 'r1', userId: null, isVisible: true, helpfulCount: 0 } });
    await expect(svc.set('u1', 'r1', true)).resolves.toEqual({ helpful: true, count: 1 });
  });

  it(`trần ${HELPFUL_DAILY_CAP} lượt bật mới trong 24 giờ: 429 với câu hướng dẫn, không tạo gì`, async () => {
    const { svc, tx } = setup({ flag: true, votesToday: HELPFUL_DAILY_CAP });
    const err = await svc.set('u1', 'r1', true).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
    expect(tx.reviewHelpful.create).not.toHaveBeenCalled();
    // Bỏ lượt không bị trần ngày chặn.
    const off = setup({ flag: true, existing: { id: 'h1' }, votesToday: HELPFUL_DAILY_CAP });
    await expect(off.svc.set('u1', 'r1', false)).resolves.toMatchObject({ helpful: false });
  });

  it('mine: chỉ lượt của chính khách trong danh sách (loại trùng, loại id rác); quá 100 thì 400; rỗng thì không gọi DB', async () => {
    const { svc, prisma } = setup({ flag: true });
    await expect(svc.mine('u1', ['r1', 'r1', '', 'x'.repeat(70)])).resolves.toEqual(['r1']);
    expect(prisma.reviewHelpful.findMany).toHaveBeenCalledWith({ where: { userId: 'u1', reviewId: { in: ['r1'] } }, select: { reviewId: true } });
    await expect(svc.mine('u1', Array.from({ length: 101 }, (_, i) => `r${i}`))).rejects.toBeInstanceOf(BadRequestException);
    (prisma.reviewHelpful.findMany as jest.Mock).mockClear();
    await expect(svc.mine('u1', [])).resolves.toEqual([]);
    expect(prisma.reviewHelpful.findMany).not.toHaveBeenCalled();
  });
});
