import { InjectQueue } from '@nestjs/bullmq';
import { Body, ConflictException, Controller, Get, NotFoundException, Param, Post } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { IsIn } from 'class-validator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { PrismaService } from '../../../prisma/prisma.service';
import { ChodeliPartnerFailedOrders, type PartnerB2cFailedOrder } from './chodeli-partner-failed-orders';
import { CHODELI_PARTNER_ORDER_QUEUE } from './chodeli-partner-order.queue';

const FAILED_KINDS = ['tao', 'huy', 'chua_ro'] as const;

/** Loại việc của dòng Admin bấm "Đã kiểm tay" (cùng `kind` của danh sách): mỗi loại chỉ tắt đường của nó. */
class AckFailedOrderDto {
  @IsIn(FAILED_KINDS) kind!: PartnerB2cFailedOrder['kind'];
}

const CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** ADMIN xem đơn ERP "Đối tác B2C" từ chối hoặc hết lượt thử (hợp đồng mục C.7). Chỉ đọc. */
@Controller('admin/partner-b2c')
@Roles('ADMIN')
export class ChodeliPartnerOrderAdminController {
  constructor(
    @InjectQueue(CHODELI_PARTNER_ORDER_QUEUE) private readonly queue: Queue,
    private readonly prisma: PrismaService,
  ) {}

  @Get('failed-orders')
  async failedOrders(): Promise<{ orders: PartnerB2cFailedOrder[] }> {
    return { orders: await new ChodeliPartnerFailedOrders(this.queue, this.prisma).list() };
  }

  /** Xếp lại tay một đơn đã dừng (sau khi ERP/Admin sửa nguyên nhân). Không có đường nào khác tự xếp lại đơn đã hỏng. */
  @Post('failed-orders/:code/retry')
  async retry(@Param('code') code: string): Promise<{ ok: true }> {
    const valid = CODE_RE.test(code);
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

  /**
   * "Đã kiểm tay": Admin đã xem ERP và tự xử lý đúng việc của dòng đã bấm. Không gửi gì sang ERP.
   * - `tao`/`chua_ro`: ghi `ackedAt` (thôi gửi lại lệnh tạo, thôi báo "chưa rõ") và gỡ job tạo hỏng. Lệnh huỷ vẫn chạy: khách huỷ thì ERP vẫn phải được báo.
   * - `huy`: ghi `cancelAckedAt` và `ackedAt` (đơn đã huỷ thì lệnh tạo cũng hết việc), gỡ cả job huỷ lẫn job tạo hỏng.
   */
  @Post('failed-orders/:code/ack')
  async ack(@Param('code') code: string, @Body() dto: AckFailedOrderDto): Promise<{ ok: true }> {
    if (!CODE_RE.test(code)) throw new NotFoundException({ error: 'not_found', message: 'not_found' });
    const now = new Date();
    // Luôn ghi mốc mới: bộ quét chỉ dừng lệnh huỷ khi `cancelAckedAt` mới hơn ý định huỷ, nên kiểm tay lại sau một ý định huỷ mới phải đè mốc cũ.
    const data = dto.kind === 'huy' ? { ackedAt: now, cancelAckedAt: now } : { ackedAt: now };
    const updated = await this.prisma.partnerOrderPush.updateMany({ where: { orderCode: code }, data });
    let removed = 0;
    for (const id of dto.kind === 'huy' ? [code, `cancel-${code}`] : [code]) {
      const job = await this.queue.getJob(id);
      if (job && (await job.getState()) === 'failed') {
        await job.remove().catch(() => undefined);
        removed += 1;
      }
    }
    if (updated.count === 0 && removed === 0) throw new NotFoundException({ error: 'not_found', message: 'not_found' });
    return { ok: true };
  }
}
