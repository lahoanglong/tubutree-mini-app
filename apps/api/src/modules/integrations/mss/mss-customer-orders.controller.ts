import { BadRequestException, Controller, Get, Header, Headers, HttpException, HttpStatus, Logger, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { normalizeVnPhone } from './mss-order-event-types';
import { MSS_CUSTOMER_PHONE_HEADER, MSS_ORG_HEADER, MssIntegrationRoute } from './mss-integration.guard';
import { MssReadGate, MssReadRefusedError } from './mss-read-gate';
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

/** Đúng thân lỗi của hợp đồng mục B, không kèm lời giải thích. */
const INVALID_QUERY = { error: 'invalid_query' };

/**
 * Thanh bên phải Hộp thư MSS: 5 đơn gần nhất + mã vận đơn + trạng thái của khách theo SĐT (header đã ký, không nằm trên URL; không tra theo zaloId vì mã Zalo hai bên là hai hệ khác nhau). Chỉ GET, chỉ đọc, sau `MssIntegrationGuard`.
 * Khách không có đơn trả `orders: []` (không phân biệt "không có tài khoản" với "chưa có đơn").
 * Bỏ trần chung theo IP (mọi lượt gọi đến từ một máy chủ MSS); trần riêng theo tổ chức và ngắt mạch nằm ở `MssReadGate`:
 * quá tần suất trả `429 rate_limited`, DB chậm hoặc lỗi liên tiếp trả `503 unavailable`, cả hai kèm `Retry-After`.
 */
@Controller('integrations/mss')
@MssIntegrationRoute()
@SkipThrottle()
export class MssCustomerOrdersController {
  private readonly logger = new Logger(MssCustomerOrdersController.name);

  constructor(
    private readonly service: MssCustomerOrdersService,
    private readonly gate: MssReadGate,
  ) {}

  @Get('customer-orders')
  @Header('Cache-Control', 'private, max-age=30')
  async customerOrders(
    @Headers(MSS_CUSTOMER_PHONE_HEADER) phone: string | undefined,
    @Headers(MSS_ORG_HEADER) org: string,
    @Res({ passthrough: true }) res: { setHeader(name: string, value: string): void },
  ): Promise<{ orders: unknown[] }> {
    // SĐT sai khuôn không chạm DB và không tính vào trần hay ngắt mạch.
    if (typeof phone !== 'string' || normalizeVnPhone(phone) === null) {
      res.setHeader('Cache-Control', 'no-store');
      throw new BadRequestException(INVALID_QUERY);
    }
    const startedAt = Date.now();
    try {
      const orders = await this.gate.run(org, () => this.service.list({ phone }));
      if (orders === null) throw new BadRequestException(INVALID_QUERY);
      return { orders: orders.map(snakeCaseOrder) };
    } catch (err) {
      // `@Header` đã đặt max-age=30 trước khi vào handler: mọi câu trả lời lỗi phải gỡ nó, không proxy nào được giữ đệm lỗi như một lượt thành công.
      res.setHeader('Cache-Control', 'no-store');
      if (err instanceof HttpException) throw err;
      const refusal = err instanceof MssReadRefusedError ? err.refusal : { kind: 'unavailable' as const, retryAfterSec: 2 };
      res.setHeader('Retry-After', String(refusal.retryAfterSec));
      // Chỉ mã tổ chức, loại lỗi và mili giây: không SĐT, không nội dung lỗi DB (hợp đồng mục D). Lượt bị từ chối lúc đang ngắt không ghi
      // (tới 120 dòng mỗi phút); các dòng db_error ngay trước đó đã nói vì sao ngắt.
      const refused = err instanceof MssReadRefusedError;
      if (!refused || refusal.kind === 'rate_limited') this.logger.warn(`Cầu đọc đơn MSS org=${org}: ${refused ? refusal.kind : 'db_error'} sau ${Date.now() - startedAt}ms.`);
      throw new HttpException({ error: refusal.kind }, refusal.kind === 'rate_limited' ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.SERVICE_UNAVAILABLE);
    }
  }
}
