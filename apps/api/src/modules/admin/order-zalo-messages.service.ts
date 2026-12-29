import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { maskedRecipient } from '../integrations/mss/mss-order-events.admin';

export interface OrderZaloMessageView {
  id: string;
  eventType: string;
  /** buyer | recipient */
  recipientRole: string;
  status: string;
  reason: string | null;
  /** Luôn che, kể cả với ADMIN: số đầy đủ đã có ở phần khách của đơn theo quyền riêng của phần đó. */
  phone: string | null;
  createdAt: string;
  /** Lúc có kết quả từ MSS; chưa có kết quả thì null. */
  at: string | null;
  /** ZNS | IN_APP_ONLY khi tin Zalo thường không tới và Tubu đã chuyển sang đường khác. */
  fallbackChannel: string | null;
  fallbackAt: string | null;
}

/** Tin Zalo báo đơn đã xếp gửi cho khách của một đơn. Không trả thân tin và `lastError` (có tên, địa chỉ, lỗi kỹ thuật). */
@Injectable()
export class OrderZaloMessagesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(idOrCode: string): Promise<{ orderCode: string; messages: OrderZaloMessageView[] }> {
    const order = await this.prisma.order.findFirst({ where: { OR: [{ id: idOrCode }, { code: idOrCode }] }, select: { id: true, code: true } });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    const rows = await this.prisma.mssOrderEventOutbox.findMany({
      where: { orderId: order.id },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        eventType: true,
        recipientRole: true,
        status: true,
        resultReason: true,
        body: true,
        createdAt: true,
        resultAt: true,
        fallbackChannel: true,
        fallbackAt: true,
      },
    });
    return {
      orderCode: order.code,
      messages: rows.map((r) => ({
        id: r.id,
        eventType: r.eventType,
        recipientRole: r.recipientRole,
        status: r.status,
        reason: r.resultReason,
        phone: maskedRecipient(r.body),
        createdAt: r.createdAt.toISOString(),
        at: r.resultAt?.toISOString() ?? null,
        fallbackChannel: r.fallbackChannel,
        fallbackAt: r.fallbackAt?.toISOString() ?? null,
      })),
    };
  }
}
