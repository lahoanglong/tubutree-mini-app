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
      await merchant.updateProduct(row.partnerOwnerId, row.productId, { images, thumbnail: images[0] ?? '' });
      const draft = await prisma.productEditDraft.findUnique({ where: { productId: row.productId }, select: { updatedAt: true } });
      // Không có bản sửa: ảnh yêu cầu trùng ảnh đang bán.
      if (draft) await review.reviewMerchantProduct(adminId, row.productId, true, undefined, false, draft.updatedAt.toISOString());
    },
    async setActive(adminId, row, isActive) {
      if (row.partnerOwnerId) await merchant.updateProduct(row.partnerOwnerId, row.productId, { isActive });
      else await products.update(adminId, row.productId, { isActive });
    },
  };
}
