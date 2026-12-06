import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { ReviewShopReplyService, REVIEW_SHOP_REPLY_AUDIT_ACTION, REVIEW_SHOP_REPLY_TEMPLATE, shopReplyDedupeKey } from './review-shop-reply.service';
import { REVIEW_SHOP_REPLY_BULK_ENABLED_KEY, REVIEW_SHOP_REPLY_ENABLED_KEY } from './review-feedback';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

interface Opts {
  flag?: boolean;
  row?: { id: string; userId: string | null; productId: string; isVisible: boolean; source: string; hadReply: boolean } | null;
  notify?: jest.Mock;
  bulkFlag?: boolean;
  /** Hàng theo mã đánh giá cho ca hàng loạt (mã không có trong bảng = không tìm thấy). */
  rows?: Record<string, { id: string; userId: string | null; productId: string; isVisible: boolean; source: string; hadReply: boolean }>;
  /** Mã làm giao dịch ném lỗi lạ (không phải 404). */
  boom?: string[];
}
function setup(o: Opts = {}) {
  const row = o.row === undefined ? { id: 'r1', userId: 'author', productId: 'p1', isVisible: true, source: 'APP', hadReply: false } : o.row;
  const tx = {
    $queryRaw: jest.fn(async (_s: unknown, id?: string) => {
      if (o.boom?.includes(id as string)) throw new Error('db down');
      if (o.rows) return o.rows[id as string] ? [o.rows[id as string]] : [];
      return row ? [row] : [];
    }), review: { update: jest.fn().mockResolvedValue({}) }, adminAuditLog: { create: jest.fn().mockResolvedValue({}) } };
  const prisma = { $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)), product: { findUnique: jest.fn().mockResolvedValue({ name: 'Nước rửa chén', slug: 'nuoc-rua-chen' }) } } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === REVIEW_SHOP_REPLY_ENABLED_KEY ? (o.flag ?? fb) : k === REVIEW_SHOP_REPLY_BULK_ENABLED_KEY ? (o.bulkFlag ?? fb) : fb)) } as unknown as SystemConfigService;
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

  it('tin cho khách lỗi: câu trả lời vẫn lưu NHƯNG log warn có reviewId và lỗi (P-T2-422)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { svc } = setup({ flag: true, notify: jest.fn().mockRejectedValue(new Error('redis down')) });
      await svc.put('a1', 'r1', 'Cảm ơn');
      const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).toContain('r1');
      expect(logged).toContain('redis down');
    } finally {
      warn.mockRestore();
    }
  });

  it('đọc sản phẩm lỗi trước khi gửi tin: cũng không ném và có log warn (P-T2-422)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { svc, notify, prisma } = setup({ flag: true });
      (prisma as unknown as { product: { findUnique: jest.Mock } }).product.findUnique = jest.fn().mockRejectedValue(new Error('db down'));
      await expect(svc.put('a1', 'r1', 'Cảm ơn')).resolves.toMatchObject({ text: 'Cảm ơn' });
      expect(notify).not.toHaveBeenCalled();
      expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain('db down');
    } finally {
      warn.mockRestore();
    }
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

  describe('trả lời hàng loạt (W225)', () => {
    const R = (id: string, extra: Record<string, unknown> = {}) => ({ id, userId: `u-${id}`, productId: 'p1', isVisible: true, source: 'APP', hadReply: false, ...extra });
    const rows = { a: R('a'), b: R('b', { hadReply: true }), c: R('c', { isVisible: false }), d: R('d', { source: 'SHOPEE' }), e: R('e', { userId: null }) };

    it('cờ hàng loạt tắt (mặc định) hoặc cờ trả lời tắt: 404, không chạm DB', async () => {
      const off = setup({ flag: true, rows });
      await expect(off.svc.putBulk('a1', ['a'], 'Cảm ơn')).rejects.toBeInstanceOf(NotFoundException);
      const noBase = setup({ bulkFlag: true, rows });
      await expect(noBase.svc.putBulk('a1', ['a'], 'Cảm ơn')).rejects.toBeInstanceOf(NotFoundException);
      expect(off.prisma.$transaction).not.toHaveBeenCalled();
      expect(noBase.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('nội dung xấu hoặc danh sách xấu: 400 trước mọi ghi', async () => {
      const { svc, prisma } = setup({ flag: true, bulkFlag: true, rows });
      await expect(svc.putBulk('a1', ['a'], 'xem https://spam.vn')).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.putBulk('a1', [], 'Cảm ơn')).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.putBulk('a1', Array.from({ length: 21 }, (_, i) => `x${i}`), 'Cảm ơn')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('trả lời cái chưa có; bỏ qua cái đã có (không ghi đè), ẩn, của sàn, không tồn tại; mỗi dòng báo lý do', async () => {
      const { svc, tx, notify } = setup({ flag: true, bulkFlag: true, rows });
      const r = await svc.putBulk('a1', ['a', 'b', 'c', 'd', 'zzz', 'e', 'a'], ' <b>Cảm ơn</b> bạn ');
      expect(r.replied).toEqual(['a', 'e']);
      expect(r.skipped).toEqual([
        { id: 'b', reason: 'already' },
        { id: 'c', reason: 'unavailable' },
        { id: 'd', reason: 'unavailable' },
        { id: 'zzz', reason: 'unavailable' },
      ]);
      expect(tx.review.update).toHaveBeenCalledTimes(2);
      expect(tx.review.update).toHaveBeenCalledWith({ where: { id: 'a' }, data: { shopReplyText: 'Cảm ơn bạn', shopReplyAt: expect.any(Date), shopReplyById: 'a1' } });
      // Mỗi lần ghi có nhật ký quản trị riêng đánh dấu hàng loạt; chỉ khách có tài khoản nhận tin (đánh giá không khách: không tin).
      expect(tx.adminAuditLog.create).toHaveBeenCalledTimes(2);
      expect(tx.adminAuditLog.create).toHaveBeenCalledWith({ data: { actorId: 'a1', action: REVIEW_SHOP_REPLY_AUDIT_ACTION, targetType: 'REVIEW', targetIds: ['a'], payload: { op: 'CREATE', length: 10, bulk: true, batchId: expect.any(String) } } });
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0]![0]).toBe('u-a');
      expect(notify.mock.calls[0]![3]).toMatchObject({ dedupeKey: shopReplyDedupeKey('a'), inAppOnly: true });
    });

    it('mọi dòng của một lượt chung một batchId; hai lượt khác nhau thì khác batchId', async () => {
      const one = setup({ flag: true, bulkFlag: true, rows });
      await one.svc.putBulk('a1', ['a', 'e'], 'Cảm ơn');
      const ids = one.tx.adminAuditLog.create.mock.calls.map((c) => (c[0] as { data: { payload: { batchId: string } } }).data.payload.batchId);
      expect(ids).toHaveLength(2);
      expect(ids[0]).toBe(ids[1]);
      const two = setup({ flag: true, bulkFlag: true, rows });
      await two.svc.putBulk('a1', ['a'], 'Cảm ơn');
      expect((two.tx.adminAuditLog.create.mock.calls[0]![0] as { data: { payload: { batchId: string } } }).data.payload.batchId).not.toBe(ids[0]);
    });

    it('lỗi lạ ở một dòng không làm hỏng các dòng khác: dòng đó báo error + có log cảnh báo, còn lại vẫn xử lý', async () => {
      const { svc } = setup({ flag: true, bulkFlag: true, rows, boom: ['a'] });
      const warn = jest.spyOn((svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
      const r = await svc.putBulk('a1', ['a', 'e'], 'Cảm ơn');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain('db down');
      expect(r.replied).toEqual(['e']);
      expect(r.skipped).toEqual([{ id: 'a', reason: 'error' }]);
    });

    it('trả lời một đánh giá (put) vẫn ghi đè câu cũ như trước và không đánh dấu hàng loạt', async () => {
      const { svc, tx } = setup({ flag: true, row: { id: 'r1', userId: 'author', productId: 'p1', isVisible: true, source: 'APP', hadReply: true } });
      await svc.put('a1', 'r1', 'Sửa lại');
      expect(tx.review.update).toHaveBeenCalledTimes(1);
      expect(tx.adminAuditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ payload: { op: 'EDIT', length: 7 } }) });
    });
  });
});
