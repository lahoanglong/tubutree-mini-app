import type { PrismaService } from '../../prisma/prisma.service';
import { AdminService } from '../admin/admin.service';
import { MerchantService } from '../merchant/merchant.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { ImageResizeService } from './image-resize.service';
import { ProductAdminService } from './product-admin.service';
import type { SwapWriters } from './product-image-swap.core';

/**
 * Các lớp dịch vụ dựng ngoài Nest. Món đối tác: quản trị không được sửa ảnh trực tiếp, nên đi đúng đường của gian hàng (tạo bản
 * sửa rồi quản trị duyệt). Bộ nhớ đệm nằm trong tiến trình API, lệnh này chạy tiến trình riêng nên không xoá được: API tự đọc lại
 * theo hạn của nó (sổ ảnh 5 phút). Tin báo cho đối tác và quản trị bị tắt: chính người chạy lệnh vừa gửi vừa duyệt.
 */
export function serviceWriters(prisma: PrismaService): SwapWriters {
  const silent = { notify: async () => undefined, notifySafe: async () => undefined } as unknown as NotificationsService;
  const cache = { invalidateRegistry: () => undefined } as unknown as ImageResizeService;
  const none = undefined as never;
  const products = new ProductAdminService(prisma, cache);
  const merchant = new MerchantService(prisma, none, silent);
  const review = new AdminService(prisma, none, none, none, silent, none, none, none, none, none, none, cache);
  return {
    async setImages(adminId, row, images) {
      if (!row.partnerOwnerId) {
        await products.update(adminId, row.productId, { images });
        return;
      }
      // Duyệt ghi cả tên và mô tả, nên bản sửa của đối tác chưa ai xem không được đi ké theo lượt đổi ảnh.
      const pending = () => prisma.productEditDraft.findUnique({ where: { productId: row.productId } });
      if (await pending()) throw new Error('món đang có bản sửa chờ duyệt, xử lý bản đó trước');
      await merchant.updateProduct(row.partnerOwnerId, row.productId, { images, thumbnail: images[0] ?? '' });
      const draft = await pending();
      // Không có bản sửa: ảnh yêu cầu trùng ảnh đang bán.
      if (!draft) return;
      const live = await prisma.product.findUniqueOrThrow({ where: { id: row.productId }, select: { name: true, description: true, shortDesc: true } });
      // Lệch chữ nghĩa là đối tác vừa gửi bản của họ và ảnh bị gộp vào đó: giữ nguyên bản, để người xem và quyết.
      if (draft.name !== live.name || draft.description !== live.description || draft.shortDesc !== live.shortDesc) {
        throw new Error('đối tác vừa gửi bản sửa, ảnh mới nằm trong bản đó, chưa duyệt: xem bản sửa trước khi làm tiếp');
      }
      try {
        await review.reviewMerchantProduct(adminId, row.productId, true, undefined, false, draft.updatedAt.toISOString());
      } catch (err) {
        // Gỡ đúng bản vừa tạo: để lại thì một lượt duyệt sau sẽ đưa ảnh này lên dù đã lùi.
        await prisma.productEditDraft.deleteMany({ where: { id: draft.id, updatedAt: draft.updatedAt } });
        throw err;
      }
    },
    async setActive(adminId, row, isActive) {
      if (row.partnerOwnerId) await merchant.updateProduct(row.partnerOwnerId, row.productId, { isActive });
      else await products.update(adminId, row.productId, { isActive });
    },
  };
}
