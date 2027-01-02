import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { safeErrorText } from '../../../common/prisma-log-safe';
import type { Env } from '../../../config/env.validation';
import { PrismaService } from '../../../prisma/prisma.service';
import { ZaloCheckoutClient, type ZaloCodResultCode } from './zalo-checkout.client';
import { ZalopayService } from './zalopay.service';

const COLLECT_BATCH = 200;
/** Gửi lần lượt, mỗi lời gọi chờ tối đa 12 giây: cả lượt phải xong trước CLAIM_STALE_MS, nếu không tiến trình khác lấy lại dòng đang gửi. */
const SEND_BATCH = 15;
const CLAIM_STALE_MS = 5 * 60_000;
/** 15 lần, giãn gấp đôi từ 1 phút tới tối đa 6 giờ: khoảng hai ngày trước khi nhờ người xử lý. */
export const MAX_REPORT_ATTEMPTS = 15;
const MAX_BACKOFF_MS = 6 * 3_600_000;
/** Đơn đã báo "đã giao" chỉ còn được dò trả hàng trong chừng này ngày. */
const REFUND_WATCH_DAYS = 180;

interface OutcomeRow {
  id: string;
  gatewayOrderId: string;
  previous: number | null;
  everDelivered: boolean;
  stillDelivered: boolean;
}

interface ClaimedReport {
  id: string;
  attemptId: string;
  gatewayOrderId: string;
  resultCode: number;
  attempts: number;
}

/**
 * updateOrderStatus: báo kết quả cuối của đơn COD đã đi qua Checkout SDK về cho Zalo (1 đã giao và thu tiền, -1 huỷ/giao hỏng, 2 đã hoàn sau khi giao).
 *
 * `collect` suy kết quả từ chính trạng thái đơn trong DB thay vì móc vào từng nơi đổi trạng thái (khách huỷ, quản trị, Pancake, trả hàng, cron tự huỷ),
 * nên không nơi nào quên báo và luồng đơn không bao giờ chờ hay hỏng vì Zalo. Mỗi (đơn Zalo, kết quả) một dòng duy nhất. `send` gửi có nhận phần,
 * lỗi thì lùi lịch gửi lại; "đã hoàn" luôn đợi "đã giao" đi trước.
 */
@Injectable()
export class ZaloOrderStatusService {
  private readonly logger = new Logger(ZaloOrderStatusService.name);
  private readonly client: ZaloCheckoutClient;

  constructor(
    private readonly prisma: PrismaService,
    private readonly zalopay: ZalopayService,
    config: ConfigService<Env, true>,
  ) {
    this.client = new ZaloCheckoutClient(config);
  }

  /** Giỏ tách nhiều đơn dùng chung một đơn Zalo: chỉ có kết quả khi MỌI đơn đã xong; còn một đơn giao được thì là đã thu tiền. */
  async collect(now: Date = new Date()): Promise<number> {
    const watchFrom = new Date(now.getTime() - REFUND_WATCH_DAYS * 86_400_000);
    const rows = await this.prisma.$queryRaw<OutcomeRow[]>`
      SELECT a."id", a."gatewayOrderId", a."codReportCode" AS "previous",
             bool_or(g."status" = 'DELIVERED' OR (g."status" = 'RETURNED' AND g."deliveredAt" IS NOT NULL)) AS "everDelivered",
             bool_or(g."status" = 'DELIVERED') AS "stillDelivered"
        FROM "payment_attempts" a
        JOIN "orders" o ON o."id" = a."orderId"
        JOIN "orders" g ON g."id" = o."id" OR (g."checkoutGroup" = o."checkoutGroup" AND g."userId" = o."userId" AND g."paymentMethod" = 'COD')
       WHERE a."codConfirmedAt" IS NOT NULL AND a."gatewayOrderId" IS NOT NULL
         AND (a."codReportCode" IS NULL OR (a."codReportCode" = 1 AND a."codConfirmedAt" > ${watchFrom}))
       GROUP BY a."id"
      HAVING bool_and(g."status" IN ('DELIVERED', 'CANCELLED', 'RETURNED'))
         AND (a."codReportCode" IS NULL OR NOT bool_or(g."status" = 'DELIVERED'))
       ORDER BY a."codConfirmedAt"
       LIMIT ${COLLECT_BATCH}`;
    let queued = 0;
    for (const r of rows) {
      const codes: ZaloCodResultCode[] = !r.everDelivered ? [-1] : r.stillDelivered ? [1] : r.previous === 1 ? [2] : [1, 2];
      const last = codes[codes.length - 1]!;
      queued += await this.prisma.$transaction(async (tx) => {
        const won = await tx.paymentAttempt.updateMany({ where: { id: r.id, codReportCode: r.previous }, data: { codReportCode: last } });
        if (won.count === 0) return 0;
        const made = await tx.zaloOrderStatusReport.createMany({
          data: codes.map((resultCode) => ({ attemptId: r.id, gatewayOrderId: r.gatewayOrderId, resultCode, nextAttemptAt: now })),
          skipDuplicates: true,
        });
        return made.count;
      });
    }
    return queued;
  }

  async send(now: Date = new Date()): Promise<{ sent: number; failed: number }> {
    const out = { sent: 0, failed: 0 };
    if (!this.client.configured) return out;
    for (const row of await this.claim(now)) {
      try {
        await this.client.updateCodOrderStatus(row.gatewayOrderId, row.resultCode as ZaloCodResultCode);
      } catch (err) {
        out.failed += 1;
        await this.retryLater(row, safeErrorText(err).slice(0, 200), now);
        continue;
      }
      await this.settle(row, { status: 'SENT', sentAt: now, attempts: row.attempts + 1, lastError: null, claimedAt: null });
      out.sent += 1;
    }
    return out;
  }

  private claim(now: Date): Promise<ClaimedReport[]> {
    const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS);
    return this.prisma.$queryRaw<ClaimedReport[]>`
      UPDATE "zalo_order_status_reports" SET "status" = 'SENDING', "claimedAt" = ${now}
       WHERE "id" IN (
         SELECT r."id" FROM "zalo_order_status_reports" r
          WHERE ((r."status" = 'PENDING' AND r."nextAttemptAt" <= ${now}) OR (r."status" = 'SENDING' AND r."claimedAt" < ${staleBefore}))
            AND NOT EXISTS (
              SELECT 1 FROM "zalo_order_status_reports" p
               WHERE p."gatewayOrderId" = r."gatewayOrderId" AND r."resultCode" = 2 AND p."resultCode" = 1 AND p."status" IN ('PENDING', 'SENDING'))
          ORDER BY r."nextAttemptAt" LIMIT ${SEND_BATCH} FOR UPDATE SKIP LOCKED)
      RETURNING "id", "attemptId", "gatewayOrderId", "resultCode", "attempts"`;
  }

  /** `safeError` đã qua safeErrorText ở nơi gọi. */
  private async retryLater(row: ClaimedReport, safeError: string, now: Date): Promise<void> {
    const attempts = row.attempts + 1;
    if (attempts < MAX_REPORT_ATTEMPTS) {
      const wait = Math.min(60_000 * 2 ** (attempts - 1), MAX_BACKOFF_MS);
      await this.settle(row, { status: 'PENDING', attempts, lastError: safeError, claimedAt: null, nextAttemptAt: new Date(now.getTime() + wait) });
      this.logger.warn(`Chưa báo được kết quả đơn COD cho Zalo (lần ${attempts}): ${safeError}`);
      return;
    }
    await this.settle(row, { status: 'DEAD', attempts, lastError: safeError, claimedAt: null });
    this.logger.error(`Thôi báo kết quả đơn COD cho Zalo sau ${attempts} lần: ${safeError}`);
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { id: row.attemptId }, select: { orderId: true } });
    if (!attempt) return;
    await this.zalopay
      .flagNeedsReview(attempt.orderId, `Chưa báo được kết quả đơn (${row.resultCode}) cho Zalo Checkout sau ${attempts} lần: cập nhật tay trên trang quản lý Checkout của Zalo.`, 'báo kết quả COD cho Zalo')
      .catch((err) => this.logger.warn(`Không đánh dấu cần xem khi thôi báo Zalo: ${safeErrorText(err)}`));
  }

  private async settle(row: ClaimedReport, data: { status: string; attempts: number; lastError: string | null; claimedAt: null; sentAt?: Date; nextAttemptAt?: Date }): Promise<void> {
    await this.prisma.zaloOrderStatusReport.updateMany({ where: { id: row.id, status: 'SENDING' }, data });
  }
}
