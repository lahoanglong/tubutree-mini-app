import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeVnPhone } from './mss-order-event-types';

export const MSS_CUSTOMER_ORDERS_LIMIT = 5;
export const ADMIN_BASE_URL_ENV = 'ADMIN_BASE_URL';

export interface MssCustomerOrderView {
  code: string;
  status: string;
  paymentStatus: string;
  total: number;
  createdAt: string;
  shippingPartner: string | null;
  shippingCode: string | null;
  shippingStatus: string | null;
  trackingLink: string | null;
  /** Link https tới đúng đơn ở trang quản trị; null khi chưa cấu hình `ADMIN_BASE_URL`. */
  adminUrl: string | null;
}

/** Gốc tên miền quản trị chỉ từ env (không đoán từ request); không phải https hợp lệ thì không có link. */
export function adminOrderUrl(code: string, env: Record<string, string | undefined> = process.env): string | null {
  const raw = env[ADMIN_BASE_URL_ENV]?.trim();
  if (!raw) return null;
  try {
    const base = new URL(raw);
    if (base.protocol !== 'https:') return null;
    return `${base.origin}/admin?tab=orders&q=${encodeURIComponent(code)}`;
  } catch {
    return null;
  }
}

export type MssCustomerOrdersQuery = { phone?: string };

/** Chỉ đọc: tối đa 5 đơn gần nhất của một khách, không trả địa chỉ, tên, dòng hàng hay điểm. */
@Injectable()
export class MssCustomerOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  /** null khi tham số không hợp lệ (controller trả 400); mảng rỗng khi không có khách hay đơn. */
  async list(query: MssCustomerOrdersQuery): Promise<MssCustomerOrderView[] | null> {
    const phone = query.phone === undefined ? null : normalizeVnPhone(query.phone);
    if (phone === null) return null;

    const user = await this.prisma.user.findFirst({ where: { phone }, select: { id: true } });
    const or = [...(user ? [{ userId: user.id }] : []), { guestPhone: phone }];

    const rows = await this.prisma.order.findMany({
      where: { OR: or },
      orderBy: { createdAt: 'desc' },
      take: MSS_CUSTOMER_ORDERS_LIMIT,
      select: { code: true, status: true, paymentStatus: true, total: true, createdAt: true, shippingPartner: true, shippingCode: true, shippingStatus: true, trackingLink: true },
    });
    return rows.map((o) => ({
      code: o.code,
      status: o.status,
      paymentStatus: o.paymentStatus,
      total: o.total,
      createdAt: o.createdAt.toISOString(),
      shippingPartner: o.shippingPartner,
      shippingCode: o.shippingCode,
      shippingStatus: o.shippingStatus,
      trackingLink: o.trackingLink,
      adminUrl: adminOrderUrl(o.code, this.env),
    }));
  }
}
