import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { maskPhoneLikeRuns } from '../../../common/mask-pii';
import { withQueueTimeout } from '../../../jobs/queue-timeout';
import { PrismaService } from '../../../prisma/prisma.service';
import { CHODELI_PARTNER_ORDER_QUEUE } from './chodeli-partner-order.queue';

export interface PartnerB2cFailedOrder {
  externalRef: string;
  /** tao: lệnh tạo đơn hỏng | huy: lệnh huỷ hỏng | chua_ro: đơn đã thử gửi, quá 30 phút ERP chưa xác nhận (không có job hỏng); `failedAt` là lúc gửi lần đầu. */
  kind: 'tao' | 'huy' | 'chua_ro';
  /** Mã lỗi ERP trả hoặc `network`/`timeout`/`http_5xx`: không có SĐT hay địa chỉ. */
  reason: string;
  attempts: number;
  failedAt: string | null;
}

const MAX_LISTED = 100;
const UNKNOWN_AFTER_MS = 30 * 60_000;
const UNKNOWN_LOOKBACK_MS = 7 * 24 * 3600_000;

/** Đơn ERP "Đối tác B2C" đẩy lỗi hoặc chưa rõ kết quả: một nguồn cho danh sách ở Sức khoẻ hệ thống và số trên thẻ Hôm nay. */
@Injectable()
export class ChodeliPartnerFailedOrders {
  private readonly logger = new Logger(ChodeliPartnerFailedOrders.name);

  constructor(
    @InjectQueue(CHODELI_PARTNER_ORDER_QUEUE) private readonly queue: Queue,
    private readonly prisma: PrismaService,
  ) {}

  async list(): Promise<PartnerB2cFailedOrder[]> {
    return this.withUnknown(await this.failedJobs());
  }

  /** Redis lỗi hoặc treo thì chỉ đếm phần trong DB: một hàng đợi không đọc được không được kéo sập cả hộp việc. */
  async summary(): Promise<{ count: number; oldestAt: Date | null }> {
    const jobs = await withQueueTimeout(this.failedJobs(), 'partner-order getFailed', undefined, { breaker: false }).catch((err: unknown) => {
      this.logger.warn(`Không đọc được job đơn đối tác hỏng, thẻ Hôm nay chỉ đếm đơn chưa rõ: ${maskPhoneLikeRuns(err instanceof Error ? err.message : String(err)).slice(0, 200)}`);
      return [];
    });
    const orders = await this.withUnknown(jobs);
    const times = orders.flatMap((o) => (o.failedAt ? [Date.parse(o.failedAt)] : []));
    return { count: orders.length, oldestAt: times.length > 0 ? new Date(Math.min(...times)) : null };
  }

  private async failedJobs(): Promise<PartnerB2cFailedOrder[]> {
    const jobs = await this.queue.getFailed(0, MAX_LISTED - 1);
    return jobs.map((j) => ({
      externalRef: String((j.data as { code?: unknown }).code ?? j.id ?? ''),
      kind: j.name === 'cancel' ? 'huy' : 'tao',
      reason: (j.failedReason ?? 'unknown').replace(/^chodeli_(http_)?/, '').slice(0, 80),
      attempts: j.attemptsMade,
      failedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
    }));
  }

  /** Đơn "chưa rõ" nằm yên trong DB (không có job hỏng để liệt kê): hiện để người kiểm ERP rồi bấm "đã kiểm tay". */
  private async withUnknown(failed: PartnerB2cFailedOrder[]): Promise<PartnerB2cFailedOrder[]> {
    const now = Date.now();
    // Lọc theo createdAt (lúc gửi lần đầu): bộ quét dời updatedAt về hiện tại mỗi lần báo, lọc theo cột đó thì đơn kẹt biến khỏi danh sách.
    const rows = await this.prisma.partnerOrderPush.findMany({
      where: {
        pushState: 'UNKNOWN',
        ackedAt: null,
        cancelConfirmedAt: null,
        createdAt: { gte: new Date(now - UNKNOWN_LOOKBACK_MS), lt: new Date(now - UNKNOWN_AFTER_MS) },
        OR: [{ pushInFlightUntil: null }, { pushInFlightUntil: { lte: new Date(now) } }],
      },
      select: { orderCode: true, pushAttempts: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: MAX_LISTED,
    });
    const seen = new Set(failed.map((o) => o.externalRef));
    const unknown = rows
      .filter((r) => !seen.has(r.orderCode))
      .map((r): PartnerB2cFailedOrder => ({ externalRef: r.orderCode, kind: 'chua_ro', reason: 'chua_ro', attempts: r.pushAttempts, failedAt: r.createdAt.toISOString() }));
    return [...failed, ...unknown];
  }
}
