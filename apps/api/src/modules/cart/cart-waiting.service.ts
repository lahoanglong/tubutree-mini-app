import { Injectable } from '@nestjs/common';
import {
  CART_WAITING_AFTER_HOURS,
  CART_WAITING_ENABLED_KEY,
  CART_WAITING_MAX_AGE_DAYS,
  CART_WAITING_MAX_NAMES,
  type CartWaitingResponse,
} from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { isPublicProduct } from '../catalog/public-product';

const HOUR_MS = 36e5;
const DAY_MS = 864e5;

/**
 * Thẻ "Giỏ hàng đang chờ bạn" trong app (không gửi tin ra ngoài, không ghi gì). Cờ tắt → `card: null`. Cờ bật: giỏ của chính khách còn món, không đổi
 * từ ≥ 2 giờ và không quá 14 ngày; chỉ đếm dòng mà sản phẩm còn bán công khai (món đã gỡ không được mời quay lại mua). Giỏ lưu theo tài khoản nên
 * món thêm ở web hay Mini App đều tính.
 */
@Injectable()
export class CartWaitingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async forUser(userId: string, now: Date = new Date()): Promise<CartWaitingResponse> {
    if ((await this.config.get<boolean>(CART_WAITING_ENABLED_KEY, false)) !== true) return { card: null };
    const cart = await this.prisma.cart.findUnique({
      where: { userId },
      select: {
        updatedAt: true,
        items: {
          orderBy: { id: 'asc' },
          select: { variation: { select: { name: true, product: { select: { name: true, isActive: true, approvalStatus: true } } } } },
        },
      },
    });
    if (!cart) return { card: null };
    const idleMs = now.getTime() - cart.updatedAt.getTime();
    if (idleMs < CART_WAITING_AFTER_HOURS * HOUR_MS || idleMs > CART_WAITING_MAX_AGE_DAYS * DAY_MS) return { card: null };
    const live = cart.items.filter((it) => isPublicProduct(it.variation.product));
    if (live.length === 0) return { card: null };
    return {
      card: {
        itemCount: live.length,
        names: live.slice(0, CART_WAITING_MAX_NAMES).map((it) => it.variation.product.name),
        since: cart.updatedAt.toISOString(),
      },
    };
  }
}
