import { DeliveredReviewInvite } from './delivered-review-invite';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

type Item = { productName: string; productSlug: string | null; onSale: boolean };

const ORDER = { id: 'o1', code: 'TB001', userId: 'u1' };

/** Prisma giả: truy vấn thô nhận diện theo bảng câu SQL đọc (đơn đủ điều kiện / món chờ đánh giá). */
function setup(o: {
  config?: Record<string, unknown>;
  template?: boolean;
  due?: boolean;
  items?: Item[];
  claimCount?: number;
}) {
  const cfg: Record<string, unknown> = { 'reviews.post_delivery_loop_enabled': true, ...o.config };
  const config = {
    get: async <T>(k: string, fb: T) => (k in cfg ? cfg[k] : fb) as T,
  } as unknown as SystemConfigService;
  const queryRaw = jest.fn(async (strings: TemplateStringsArray) => {
    const text = strings.join('?');
    if (text.includes('FROM orders o')) return o.due === false ? [] : [{ id: 'o1' }];
    if (text.includes('FROM order_items'))
      return o.items ?? [{ productName: 'Sữa tắm', productSlug: 'sua-tam', onSale: true }];
    return [];
  });
  const updateMany = jest.fn().mockResolvedValue({ count: o.claimCount ?? 1 });
  const findUnique = jest
    .fn()
    .mockResolvedValue(o.template === false ? null : { id: 'nt-delivered-review' });
  const logFindFirst = jest.fn().mockResolvedValue({ id: 'log1' });
  const prisma = {
    $queryRaw: queryRaw,
    order: { updateMany },
    notificationTemplate: { findUnique },
    notificationLog: { findFirst: logFindFirst },
  } as unknown as PrismaService;
  return { svc: new DeliveredReviewInvite(prisma, config), queryRaw, updateMany, findUnique, logFindFirst };
}

describe('DeliveredReviewInvite: khi nào tin "Đã giao" kèm lời mời', () => {
  it('cờ tắt (mặc định): không đọc DB, không giữ chỗ mời', async () => {
    const { svc, queryRaw, updateMany } = setup({
      config: { 'reviews.post_delivery_loop_enabled': false },
    });
    await expect(svc.prepare(ORDER)).resolves.toBeNull();
    expect(queryRaw).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('cờ là chuỗi "true" (ghi lỏng) không tính là bật', async () => {
    const { svc } = setup({ config: { 'reviews.post_delivery_loop_enabled': 'true' } });
    await expect(svc.prepare(ORDER)).resolves.toBeNull();
  });

  it('chưa có mẫu ORDER_DELIVERED_REVIEW (chưa chạy seed-reference): gửi tin thường', async () => {
    const { svc, updateMany } = setup({ template: false });
    await expect(svc.prepare(ORDER)).resolves.toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('đơn không đủ điều kiện (lên hộ, đại lý, khách guest_, đã mời, giao quá lâu): không giữ chỗ', async () => {
    const { svc, updateMany, queryRaw } = setup({ due: false });
    await expect(svc.prepare(ORDER)).resolves.toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
    const sql = (queryRaw.mock.calls[0]![0] as readonly string[]).join('?');
    for (const part of [
      `o.type::text = 'RETAIL'`,
      `o."placedForCustomer" = false`,
      `o."reviewInvitedAt" IS NULL`,
      'FROM users u',
    ])
      expect(sql).toContain(part);
  });

  it('không còn món đang bán chờ đánh giá: không giữ chỗ (tin mời theo giờ tự xử lý)', async () => {
    const { svc, updateMany } = setup({
      items: [{ productName: 'Ngừng bán', productSlug: 'x', onSale: false }],
    });
    await expect(svc.prepare(ORDER)).resolves.toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('thua giành chỗ (tin mời theo giờ vừa mời): gửi tin thường, không mời hai lần', async () => {
    const { svc } = setup({ claimCount: 0 });
    await expect(svc.prepare(ORDER)).resolves.toBeNull();
  });

  it('lỗi DB bất kỳ: trả null, không làm mất tin "Đã giao"', async () => {
    const { svc, findUnique } = setup({});
    findUnique.mockRejectedValue(new Error('connection reset'));
    await expect(svc.prepare(ORDER)).resolves.toBeNull();
  });
});

describe('DeliveredReviewInvite: dữ liệu tin', () => {
  it('giữ chỗ mời bằng reviewInvitedAt (tin mời 48 giờ sau không gửi nữa: mỗi đơn một tin)', async () => {
    const { svc, updateMany } = setup({});
    await svc.prepare(ORDER);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', reviewInvitedAt: null },
      data: { reviewInvitedAt: expect.any(Date) },
    });
  });

  it('Góc Sống Xanh bật: nêu đúng số điểm thưởng ảnh thật đang cấu hình', async () => {
    const { svc } = setup({
      config: { 'reviews.green_corner_enabled': true, 'reviews.photo_reward_points': 50 },
    });
    const plan = await svc.prepare(ORDER);
    expect(plan?.data.review_note).toBe(
      ' Chụp ảnh thật đánh giá, nhận +50 Điểm Xanh khi Tubu duyệt.',
    );
  });

  it('Góc Sống Xanh tắt hoặc thưởng 0: không hứa điểm', async () => {
    for (const config of [
      { 'reviews.green_corner_enabled': false },
      { 'reviews.green_corner_enabled': true, 'reviews.photo_reward_points': 0 },
      // Trần ngày 0 = không thưởng (approve() bỏ qua mọi lượt): không được hứa điểm.
      { 'reviews.green_corner_enabled': true, 'reviews.photo_reward_points': 50, 'reviews.photo_reward_daily_cap': 0 },
    ]) {
      const plan = await setup({ config }).svc.prepare(ORDER);
      expect(plan?.data.review_note).toBe(' Bạn thấy hàng thế nào? Đánh giá ngay nhé.');
      expect(plan?.data.review_note).not.toContain('Điểm Xanh');
    }
  });

  it('một món: kèm order_id + product_slug để nút mở thẳng form; nhiều món thì không (về chi tiết đơn)', async () => {
    const one = await setup({}).svc.prepare(ORDER);
    expect(one?.data).toMatchObject({ order_id: 'o1', product_slug: 'sua-tam' });
    const many = await setup({
      items: [
        { productName: 'A', productSlug: 'a', onSale: true },
        { productName: 'B', productSlug: 'b', onSale: true },
      ],
    }).svc.prepare(ORDER);
    expect(many?.data).not.toHaveProperty('order_id');
    expect(many?.data).not.toHaveProperty('product_slug');
  });

  it('release trả chỗ đúng lần giữ (so mốc giờ), để tin mời theo giờ vẫn mời được khi tin lỗi', async () => {
    const { svc, updateMany } = setup({});
    const plan = await svc.prepare(ORDER);
    const claimedAt = (updateMany.mock.calls[0]![0] as { data: { reviewInvitedAt: Date } }).data
      .reviewInvitedAt;
    await plan!.release();
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: 'o1', reviewInvitedAt: claimedAt },
      data: { reviewInvitedAt: null },
    });
  });

  it('wasSent tìm tin ORDER_DELIVERED_REVIEW của đúng mã đơn từ lúc giữ chỗ; lỗi đọc thì coi như đã gửi (không mời hai lần)', async () => {
    const { svc, logFindFirst } = setup({});
    const plan = await svc.prepare(ORDER);
    expect(await plan!.wasSent()).toBe(true);
    const where = (logFindFirst.mock.calls[0]![0] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({
      templateCode: 'ORDER_DELIVERED_REVIEW',
      payload: { path: ['data', 'order_code'], equals: 'TB001' },
    });
    expect((where.sentAt as { gte: Date }).gte).toBeInstanceOf(Date);
    logFindFirst.mockResolvedValueOnce(null);
    expect(await plan!.wasSent()).toBe(false);
    logFindFirst.mockRejectedValueOnce(new Error('db'));
    expect(await plan!.wasSent()).toBe(true);
  });
});
