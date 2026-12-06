import { safeErrorText } from '../../common/prisma-log-safe';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { Prisma, type SupportForward, type SupportMessage } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { QUEUE_SUPPORT_CHAT_FORWARD } from '../../jobs/queues';
import { BridgeClient } from './bridge-client';
import { forwardItemLength } from './forward-format';
import { buildForwardText, sendAndSettle, settle } from './forward-delivery';
import { SupportChatService } from './support-chat.service';
import { STALE_PENDING_AUTO_MAX_MS } from './support-chat-health';
import { CHAT_GROUP_KEY } from './support-chat.config';

/** Một tin nhóm Zalo chứa tối đa chừng này ký tự nội dung khách; phần dư để job sau. */
const MAX_FORWARD_CHARS = 3000;

function isPrismaRuntimeError(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError ||
    e instanceof Prisma.PrismaClientUnknownRequestError ||
    e instanceof Prisma.PrismaClientInitializationError ||
    e instanceof Prisma.PrismaClientRustPanicError
  );
}

/** Cập nhật gán forwardId trúng ít dòng hơn số tin đã chọn: khoá advisory đáng lẽ loại trường hợp này, nên huỷ cả giao dịch thay vì gửi thiếu tin. */
class ClaimMismatchError extends Error {}

interface ForwardJobData {
  conversationId: string;
}

/**
 * Gom tin khách chưa chuyển của một hội thoại thành một SupportForward rồi gửi qua cầu nối.
 * Mỗi lượt chỉ xử lý một forward; tin còn lại (vượt 3.000 ký tự, đến giữa chừng) được đặt lịch lại ở cuối lượt.
 * Gửi lại cùng idempotencyKey = forward.id là an toàn vì cầu nối chống đăng đôi.
 */
@Processor(QUEUE_SUPPORT_CHAT_FORWARD)
export class SupportChatForwardProcessor extends WorkerHost {
  private readonly logger = new Logger(SupportChatForwardProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly bridge: BridgeClient,
    private readonly chat: SupportChatService,
  ) {
    super();
  }

  async process(job: Job<ForwardJobData>): Promise<void> {
    const { conversationId } = job.data;
    const conv = await this.prisma.supportConversation.findUnique({ where: { id: conversationId } });
    if (!conv || conv.blockedAt) return;

    const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    // Forward còn dang dở (lượt trước hỏng giữa chừng) phải xong trước, nếu không tin sẽ bị gửi hai lần dưới hai forward.
    // Quá hạn chống đăng đôi của cầu nối (20 giờ) thì để admin quyết định, không tự gửi lại.
    const pending = await this.prisma.supportForward.findFirst({
      where: { conversationId, status: 'PENDING', zaloMsgId: null, updatedAt: { gte: new Date(Date.now() - STALE_PENDING_AUTO_MAX_MS) } },
      orderBy: { createdAt: 'asc' },
    });
    let claimed: { forward: SupportForward; messages: SupportMessage[] } | null;
    try {
      claimed = pending ? { forward: pending, messages: await this.messagesOf(pending.id, conversationId) } : await this.claim(conversationId);
    } catch (e) {
      if (!(e instanceof ClaimMismatchError)) throw e;
      this.logger.warn(`Nhận tin hội thoại ${conversationId} lệch số lượng, đã huỷ và đặt lịch lại.`);
      await this.rescheduleIfLeft(conversationId);
      return;
    }
    if (!claimed) return;

    let retryError: string | null;
    try {
      retryError = await this.sendForward(conv, claimed.forward, claimed.messages, final);
    } finally {
      await this.rescheduleIfLeft(conversationId);
    }
    if (retryError) throw new Error(retryError);
  }

  private messagesOf(forwardId: string, conversationId: string): Promise<SupportMessage[]> {
    return this.prisma.supportMessage.findMany({ where: { conversationId, forwardId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }

  /** Khoá theo hội thoại: hai job chồng nhau (`conv-x` và `conv-x-next`) không thể cùng nhận một tin. */
  private async claim(conversationId: string): Promise<{ forward: SupportForward; messages: SupportMessage[] } | null> {
    const groupId = await this.config.get<string>(CHAT_GROUP_KEY, '');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`support-chat-forward:${conversationId}`}))`;
      const all = await tx.supportMessage.findMany({
        where: { conversationId, sender: 'CUSTOMER', forwardId: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const taken: SupportMessage[] = [];
      let total = 0;
      for (const m of all) {
        const len = forwardItemLength(m);
        if (taken.length > 0 && total + len > MAX_FORWARD_CHARS) break;
        taken.push(m);
        total += len;
      }
      if (taken.length === 0) return null;
      const forward = await tx.supportForward.create({ data: { conversationId, groupId } });
      const linked = await tx.supportMessage.updateMany({ where: { id: { in: taken.map((m) => m.id) }, forwardId: null }, data: { forwardId: forward.id } });
      if (linked.count !== taken.length) throw new ClaimMismatchError(`${linked.count}/${taken.length}`);
      return { forward, messages: taken };
    });
  }

  /** Trả về lý do để ném cho BullMQ thử lại, hoặc null khi lượt này đã chốt. */
  private async sendForward(
    conv: { id: string; userId: string; code: string },
    forward: SupportForward,
    messages: SupportMessage[],
    final: boolean,
  ): Promise<string | null> {
    let text: string;
    try {
      text = await buildForwardText(this.prisma, conv, messages);
    } catch (e) {
      // Lỗi DB tạm thời (mất kết nối, hết giờ) phải để BullMQ thử lại, không được biến thành FAILED vĩnh viễn.
      if (isPrismaRuntimeError(e)) throw e;
      // Lỗi dựng nội dung (ví dụ dòng khách không đọc được) không phải lỗi tạm: chốt FAILED để admin thấy, không để job thử lại mỗi phút.
      await settle(this.prisma, forward.id, { status: 'FAILED', lastError: `BUILD_FAILED: ${safeErrorText(e)}`.slice(0, 500) });
      return null;
    }
    return sendAndSettle(this.prisma, this.bridge, forward, text, !final);
  }

  private async rescheduleIfLeft(conversationId: string): Promise<void> {
    try {
      const left = await this.prisma.supportMessage.count({ where: { conversationId, sender: 'CUSTOMER', forwardId: null } });
      if (left > 0) await this.chat.scheduleForward(conversationId);
    } catch (e) {
      this.logger.warn(`Không đặt lại lịch chuyển hội thoại ${conversationId}: ${safeErrorText(e)}`);
    }
  }
}
