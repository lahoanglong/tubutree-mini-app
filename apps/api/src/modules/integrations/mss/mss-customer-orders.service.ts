import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeVnPhone } from './mss-order-event-types';
import { MSS_READ_TIMEOUT_MS } from './mss-read-gate';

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

/** Chờ lấy kết nối từ pool tối đa chừng này: pool cạn thì trả lỗi ngay để cổng ngắt mạch đếm, không xếp hàng sau các request của khách. */
export const MSS_READ_POOL_WAIT_MS = 500;
const ORDER_SELECT = { code: true, status: true, paymentStatus: true, total: true, createdAt: true, shippingPartner: true, shippingCode: true, shippingStatus: true, trackingLink: true } as const;

export type MssCustomerOrdersQuery = { phone?: string };

/** Chỉ đọc: tối đa 5 đơn gần nhất của một khách, không trả địa chỉ, tên, dòng hàng hay điểm. */
@Injectable()
export class MssCustomerOrdersService {
  constructor(private readonly prisma: PrismaService) {}

  /** null khi tham số không hợp lệ (controller trả 400); mảng rỗng khi không có khách hay đơn. */
  async list(query: MssCustomerOrdersQuery): Promise<MssCustomerOrderView[] | null> {
    const phone = query.phone === undefined ? null : normalizeVnPhone(query.phone);
    if (phone === null) return null;

    const rows = await this.prisma.$transaction(
      async (tx) => {
        // Postgres tự từ chối mọi lệnh ghi và tự huỷ truy vấn quá hạn: "chỉ đọc" và "hạn ngắn" không phụ thuộc vào code phía trên.
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${MSS_READ_TIMEOUT_MS}`);
        // Số liên hệ tự gõ (chưa xác minh) không chứng minh đơn của tài khoản đó là của người giữ số.
        const user = await tx.user.findFirst({ where: { phone, phoneVerifiedAt: { not: null } }, select: { id: true } });
        // Ba truy vấn, mỗi cái đi đúng một index ([userId, createdAt], [guestPhone], [endCustomerKey]) và dừng ở 5 dòng; `OR` gộp các nhánh buộc
        // Postgres sắp toàn bộ đơn của khách trước khi lấy 5. Đơn CTV lên hộ (`placedForCustomer`) thuộc về khách cuối: không hiện dưới SĐT của
        // CTV (đó là đơn của người khác), chỉ hiện dưới SĐT khách cuối.
        const page = { orderBy: { createdAt: 'desc' }, take: MSS_CUSTOMER_ORDERS_LIMIT, select: ORDER_SELECT } as const;
        const byUser = user ? await tx.order.findMany({ where: { userId: user.id, placedForCustomer: false, isTest: false }, ...page }) : [];
        const byGuest = await tx.order.findMany({ where: { guestPhone: phone }, ...page });
        const byEndCustomer = await tx.order.findMany({ where: { endCustomerKey: phone, placedForCustomer: true, isTest: false }, ...page });
        const byCode = new Map([...byUser, ...byGuest, ...byEndCustomer].map((o) => [o.code, o]));
        return [...byCode.values()].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime()).slice(0, MSS_CUSTOMER_ORDERS_LIMIT);
      },
      { maxWait: MSS_READ_POOL_WAIT_MS, timeout: MSS_READ_TIMEOUT_MS + 500 },
    );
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
      adminUrl: adminOrderUrl(o.code),
    }));
  }
}
