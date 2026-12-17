import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeVnPhone } from './mss-order-event-types';

export const MSS_CUSTOMER_ORDERS_LIMIT = 5;
const ZALO_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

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
}

export type MssCustomerOrdersQuery = { phone?: string; zaloId?: string };

/** Chỉ đọc: tối đa 5 đơn gần nhất của một khách, không trả địa chỉ, tên, dòng hàng hay điểm. */
@Injectable()
export class MssCustomerOrdersService {
  constructor(private readonly prisma: PrismaService) {}

  /** null khi tham số không hợp lệ (controller trả 400); mảng rỗng khi không có khách hay đơn. */
  async list(query: MssCustomerOrdersQuery): Promise<MssCustomerOrderView[] | null> {
    const phone = query.phone === undefined ? null : normalizeVnPhone(query.phone);
    const zaloId = query.phone === undefined && query.zaloId !== undefined && ZALO_ID_RE.test(query.zaloId) ? query.zaloId : null;
    // Header SĐT đã có mà sai khuôn thì 400, không lùi về zaloId: chữ ký chỉ buộc giá trị header đầu tiên.
    if (query.phone !== undefined ? phone === null : zaloId === null) return null;

    const user = await this.prisma.user.findFirst({
      where: phone !== null ? { phone } : { zaloId: zaloId! },
      select: { id: true },
    });
    const or = [...(user ? [{ userId: user.id }] : []), ...(phone !== null ? [{ guestPhone: phone }] : [])];
    if (or.length === 0) return [];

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
    }));
  }
}
