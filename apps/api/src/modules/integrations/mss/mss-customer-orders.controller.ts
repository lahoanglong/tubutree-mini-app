import { BadRequestException, Controller, Get, Header, Headers } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { MSS_CUSTOMER_PHONE_HEADER, MssIntegrationRoute } from './mss-integration.guard';
import { MssCustomerOrdersService, type MssCustomerOrderView } from './mss-customer-orders.service';

const snakeCaseOrder = (o: MssCustomerOrderView) => ({
  code: o.code,
  status: o.status,
  payment_status: o.paymentStatus,
  total: o.total,
  created_at: o.createdAt,
  shipping_partner: o.shippingPartner,
  shipping_code: o.shippingCode,
  shipping_status: o.shippingStatus,
  tracking_link: o.trackingLink,
  ...(o.adminUrl ? { admin_url: o.adminUrl } : {}),
});

/**
 * Thanh bên phải Hộp thư MSS: 5 đơn gần nhất + mã vận đơn + trạng thái của khách theo SĐT (header đã ký, không nằm trên URL; không tra theo zaloId vì mã Zalo hai bên là hai hệ khác nhau). Chỉ GET, chỉ đọc, sau `MssIntegrationGuard`.
 * Khách không có đơn trả `orders: []` (không phân biệt "không có tài khoản" với "chưa có đơn").
 */
@Controller('integrations/mss')
@MssIntegrationRoute()
@SkipThrottle()
export class MssCustomerOrdersController {
  constructor(private readonly service: MssCustomerOrdersService) {}

  @Get('customer-orders')
  @Header('Cache-Control', 'private, max-age=30')
  async customerOrders(@Headers(MSS_CUSTOMER_PHONE_HEADER) phone?: string): Promise<{ orders: unknown[] }> {
    const orders = await this.service.list({ phone: typeof phone === 'string' ? phone : undefined });
    if (orders === null) throw new BadRequestException({ error: 'invalid_query', message: 'customer header required' });
    return { orders: orders.map(snakeCaseOrder) };
  }
}
