import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ReviewShopReplyService, REVIEW_SHOP_REPLY_AUDIT_ACTION, REVIEW_SHOP_REPLY_TEMPLATE, shopReplyDedupeKey } from './review-shop-reply.service';
import { REVIEW_SHOP_REPLY_ENABLED_KEY } from './review-feedback';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

interface Opts {
  flag?: boolean;
  row?: { id: string; userId: string | null; productId: string; isVisible: boolean; source: string; hadReply: boolean } | null;
  notify?: jest.Mock;
}
function setup(o: Opts = {}) {
  const row = o.row === undefined ? { id: 'r1', userId: 'author', productId: 'p1', isVisible: true, source: 'APP', hadReply: false } : o.row;
  const tx = { $queryRaw: jest.fn().mockResolvedValue(row ? [row] : []), review: { update: jest.fn().mockResolvedValue({}) }, adminAuditLog: { create: jest.fn().mockResolvedValue({}) } };
  const prisma = { $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)), product: { findUnique: jest.fn().mockResolvedValue({ name: 'Nước rửa chén', slug: 'nuoc-rua-chen' }) } } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === REVIEW_SHOP_REPLY_ENABLED_KEY ? (o.flag ?? fb) : fb)) } as unknown as SystemConfigService;
  const notify = o.notify ?? jest.fn().mockResolvedValue(undefined);
  return { svc: new ReviewShopReplyService(prisma, config, { notify } as unknown as NotificationsService), tx, notify, prisma };
}

describe('ReviewShopReplyService (W208)', () => {
  it('cờ tắt (mặc định): 404 cả ghi lẫn xoá, không chạm DB', async () => {
    const { svc, prisma } = setup({});
    await expect(svc.put('a1', 'r1', 'Cảm ơn bạn')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.remove('a1', 'r1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('trả lời lần đầu: ghi chữ đã làm sạch + mốc + người viết, một dòng nhật ký quản trị, MỘT tin trong app cho khách', async () => {
    const { svc, tx, notify } = setup({ flag: true });
    const r = await svc.put('a1', 'r1', ' <b>Cảm ơn</b> bạn nhé ');
    expect(r).toMatchObject({ text: 'Cảm ơn bạn nhé', author: 'Tubu Tree' });
    expect(tx.review.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { shopReplyText: 'Cảm ơn bạn nhé', shopReplyAt: expect.any(Date), shopReplyById: 'a1' } });
    expect(tx.adminAuditLog.create).toHaveBeenCalledWith({ data: { actorId: 'a1', action: REVIEW_SHOP_REPLY_AUDIT_ACTION, targetType: 'REVIEW', targetIds: ['r1'], payload: { op: 'CREATE', length: 14 } } });
    expect(notify).toHaveBeenCalledWith('author', REVIEW_SHOP_REPLY_TEMPLATE, { product: 'Nước rửa chén', product_slug: 'nuoc-rua-chen' }, { dedupeKey: 'review-reply:r1', inAppOnly: true });
    expect(shopReplyDedupeKey('r1')).toBe('review-reply:r1');
  });

  it('sửa lại: dòng nhật ký ghi EDIT; vẫn gọi notify nhưng dedupeKey cùng một đánh giá nên khách không nhận thêm tin', async () => {
    const { svc, tx, notify } = setup({ flag: true, row: { id: 'r1', userId: 'author', productId: 'p1', isVisible: true, source: 'APP', hadReply: true } });
    await svc.put('a1', 'r1', 'Chữ mới');
    expect(tx.adminAuditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ payload: { op: 'EDIT', length: 7 } }) });
    expect(notify.mock.calls[0]![3]).toMatchObject({ dedupeKey: 'review-reply:r1' });
  });

  it('chữ xấu (rỗng, quá dài, có đường dẫn) bị từ chối TRƯỚC khi chạm DB', async () => {
    const { svc, prisma } = setup({ flag: true });
    for (const bad of ['', '  ', 'a'.repeat(1001), 'xem https://x.vn']) await expect(svc.put('a1', 'r1', bad)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('đánh giá không có, của sàn, hoặc đang ẩn: không trả lời được', async () => {
    await expect(setup({ flag: true, row: null }).svc.put('a1', 'r1', 'ok')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ flag: true, row: { id: 'r1', userId: null, productId: 'p1', isVisible: true, source: 'SHOPEE', hadReply: false } }).svc.put('a1', 'r1', 'ok')).rejects.toBeInstanceOf(NotFoundException);
    const hidden = setup({ flag: true, row: { id: 'r1', userId: 'a', productId: 'p1', isVisible: false, source: 'APP', hadReply: false } });
    await expect(hidden.svc.put('a1', 'r1', 'ok')).rejects.toThrow('Hiện lại đánh giá trước khi trả lời.');
    expect(hidden.tx.review.update).not.toHaveBeenCalled();
  });

  it('tin cho khách lỗi: câu trả lời vẫn lưu và trả về bình thường', async () => {
    const { svc } = setup({ flag: true, notify: jest.fn().mockRejectedValue(new Error('redis down')) });
    await expect(svc.put('a1', 'r1', 'Cảm ơn')).resolves.toMatchObject({ text: 'Cảm ơn' });
  });

  it('khách đã xoá tài khoản (userId null) không có tin để gửi', async () => {
    const { svc, notify } = setup({ flag: true, row: { id: 'r1', userId: null, productId: 'p1', isVisible: true, source: 'APP', hadReply: false } });
    await svc.put('a1', 'r1', 'Cảm ơn');
    expect(notify).not.toHaveBeenCalled();
  });

  it('xoá trả lời: xoá chữ + mốc + người viết, nhật ký DELETE; chưa có thì không ghi gì', async () => {
    const a = setup({ flag: true, row: { id: 'r1', userId: 'x', productId: 'p1', isVisible: true, source: 'APP', hadReply: true } });
    await expect(a.svc.remove('a1', 'r1')).resolves.toEqual({ removed: true });
    expect(a.tx.review.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { shopReplyText: null, shopReplyAt: null, shopReplyById: null } });
    expect(a.tx.adminAuditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ payload: { op: 'DELETE' } }) });
    const b = setup({ flag: true });
    await expect(b.svc.remove('a1', 'r1')).resolves.toEqual({ removed: false });
    expect(b.tx.review.update).not.toHaveBeenCalled();
    await expect(setup({ flag: true, row: null }).svc.remove('a1', 'zz')).rejects.toBeInstanceOf(NotFoundException);
  });
});
