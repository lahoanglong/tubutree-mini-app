import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, Controller, Get, NotFoundException, Param, Post } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CHODELI_PARTNER_ORDER_QUEUE } from './chodeli-partner-order.queue';

export interface PartnerB2cFailedOrder {
  externalRef: string;
  /** Mã lỗi ERP trả hoặc `network`/`timeout`/`http_5xx`: không có SĐT hay địa chỉ. */
  reason: string;
  attempts: number;
  failedAt: string | null;
}

const MAX_LISTED = 100;

/** ADMIN xem đơn ERP "Đối tác B2C" từ chối hoặc hết lượt thử (hợp đồng mục C.7). Chỉ đọc. */
@Controller('admin/partner-b2c')
@Roles('ADMIN')
export class ChodeliPartnerOrderAdminController {
  constructor(@InjectQueue(CHODELI_PARTNER_ORDER_QUEUE) private readonly queue: Queue) {}

  @Get('failed-orders')
  async failedOrders(): Promise<{ orders: PartnerB2cFailedOrder[] }> {
    const jobs = await this.queue.getFailed(0, MAX_LISTED - 1);
    return {
      orders: jobs.map((j) => ({
        externalRef: String((j.data as { code?: unknown }).code ?? j.id ?? ''),
        reason: (j.failedReason ?? 'unknown').replace(/^chodeli_(http_)?/, '').slice(0, 80),
        attempts: j.attemptsMade,
        failedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
      })),
    };
  }

  /** Xếp lại tay một đơn đã dừng (sau khi ERP/Admin sửa nguyên nhân). Không có đường nào khác tự xếp lại đơn đã hỏng. */
  @Post('failed-orders/:code/retry')
  async retry(@Param('code') code: string): Promise<{ ok: true }> {
    const valid = /^[A-Za-z0-9_-]{1,64}$/.test(code);
    // Lệnh huỷ ưu tiên: đơn đã huỷ thì lệnh tạo tự dừng, bấm thử lại job tạo sẽ không gửi lệnh huỷ.
    let job = valid ? await this.queue.getJob(`cancel-${code}`) : null;
    if (valid && (!job || (await job.getState()) !== 'failed')) job = await this.queue.getJob(code);
    if (!job || (await job.getState()) !== 'failed') throw new NotFoundException({ error: 'not_failed', message: 'not_failed' });
    // Job vừa được bộ quét chạy lại giữa lúc kiểm và lúc thử: báo 409 thay vì 500.
    await job.retry('failed').catch(() => {
      throw new ConflictException({ error: 'not_failed', message: 'not_failed' });
    });
    return { ok: true };
  }
}
