import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { readReviewUploadConfig } from '../reviews/review-upload';
import { isOwnedFlowerProofUpload, signFlowerProofUpload, type SignedFlowerProofUpload } from './flower-proof-upload';
import {
  canDecideFlowerProof,
  canUploadFlowerProof,
  checkFlowerProofFeedback,
  FLOWER_PROOF_MAX_PER_ORDER,
  FLOWER_PROOF_NOTE_MAX,
  presentFlowerProofs,
  type FlowerProofDecision,
  type FlowerProofView,
} from './flower-proof-rules';

const PROOF_SELECT = { id: true, url: true, note: true, createdAt: true, decision: true, feedback: true, decidedAt: true } as const;

export interface CustomerFlowerProof {
  proofs: FlowerProofView[];
  /** Khách còn duyệt/góp ý được (hoa chưa giao đi và đã có ảnh). */
  canDecide: boolean;
}

/**
 * Ảnh bó hoa thật của gian hàng Hoa (LVEB). Gian hàng tải ảnh lên Cloudinary bằng chữ ký riêng; máy chủ chỉ lưu URL đã xác minh. Khách chủ đơn xem
 * ở trang theo dõi đơn và bấm "Duyệt" hay "Muốn chỉnh" trên ảnh mới nhất. Không có cờ: chưa có ảnh nào thì khách không thấy gì.
 */
@Injectable()
export class FlowerProofService {
  constructor(private readonly prisma: PrismaService) {}

  /** Đơn của gian hàng Hoa mà `userId` làm chủ; gian hàng khác hay đơn của người khác: 404/403 như route đơn tự giao. */
  private async ownFlowerOrder(userId: string, orderId: string) {
    const store = await this.prisma.storefront.findFirst({ where: { ownerUserId: userId }, select: { id: true, slug: true } });
    if (!store || store.slug !== FLOWER_STOREFRONT_SLUG) throw new ForbiddenException('Chỉ gian hàng Hoa mới gửi được ảnh bó hoa.');
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, fulfiller: 'MERCHANT', fulfillerStorefrontId: store.id },
      select: { id: true, code: true, status: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn của gian hàng bạn.');
    return order;
  }

  async sign(userId: string, orderId: string): Promise<{ enabled: false } | ({ enabled: true } & SignedFlowerProofUpload)> {
    const order = await this.ownFlowerOrder(userId, orderId);
    if (!canUploadFlowerProof(order.status)) throw new ConflictException('Đơn này không còn nhận ảnh bó hoa.');
    const cfg = readReviewUploadConfig();
    if (!cfg) return { enabled: false };
    return { enabled: true, ...signFlowerProofUpload(cfg, { ownerId: userId, code: order.code }) };
  }

  async add(userId: string, orderId: string, url: string, rawNote?: string): Promise<FlowerProofView[]> {
    const order = await this.ownFlowerOrder(userId, orderId);
    if (!canUploadFlowerProof(order.status)) throw new ConflictException('Đơn này không còn nhận ảnh bó hoa.');
    const cfg = readReviewUploadConfig();
    if (!cfg) throw new ServiceUnavailableException('Chưa cấu hình lưu ảnh');
    if (!isOwnedFlowerProofUpload(url, { ownerId: userId, code: order.code, cloudName: cfg.cloudName, secret: cfg.secret })) throw new BadRequestException('Ảnh không hợp lệ');
    const note = typeof rawNote === 'string' && rawNote.trim() ? rawNote.trim().slice(0, FLOWER_PROOF_NOTE_MAX) : null;
    await this.prisma.$transaction(async (tx) => {
      // Đếm rồi ghi cùng một khoá theo đơn: tải song song không cùng thấy "còn chỗ" và vượt trần.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`flower-proof:${order.id}`}))`;
      const same = await tx.orderFlowerProof.findUnique({ where: { url }, select: { orderId: true } });
      // Gửi lại đúng URL đó (mạng chập chờn): coi như đã lưu.
      if (same) {
        if (same.orderId !== order.id) throw new BadRequestException('Ảnh không hợp lệ');
        return;
      }
      if ((await tx.orderFlowerProof.count({ where: { orderId: order.id } })) >= FLOWER_PROOF_MAX_PER_ORDER) {
        throw new ConflictException(`Mỗi đơn tối đa ${FLOWER_PROOF_MAX_PER_ORDER} ảnh`);
      }
      await tx.orderFlowerProof.create({ data: { orderId: order.id, url, note, uploadedById: userId } });
    });
    return this.listForMerchant(userId, orderId);
  }

  async listForMerchant(userId: string, orderId: string): Promise<FlowerProofView[]> {
    const order = await this.ownFlowerOrder(userId, orderId);
    const rows = await this.prisma.orderFlowerProof.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'desc' }, take: FLOWER_PROOF_MAX_PER_ORDER, select: PROOF_SELECT });
    return presentFlowerProofs(rows);
  }

  private async customerOrder(userId: string, code: string) {
    const order = await this.prisma.order.findFirst({ where: { code, userId }, select: { id: true, status: true } });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
    return order;
  }

  async listForCustomer(userId: string, code: string): Promise<CustomerFlowerProof> {
    const order = await this.customerOrder(userId, code);
    const rows = await this.prisma.orderFlowerProof.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'desc' }, take: FLOWER_PROOF_MAX_PER_ORDER, select: PROOF_SELECT });
    return { proofs: presentFlowerProofs(rows), canDecide: rows.length > 0 && canDecideFlowerProof(order.status) };
  }

  /**
   * Ghi quyết định trên ảnh khách đang xem (`proofId`), chỉ khi đó còn là ảnh MỚI NHẤT: gian hàng vừa gửi ảnh mới thì 409, khách xem ảnh mới rồi
   * quyết định lại. Đọc trạng thái đơn và ghi cùng một khoá theo đơn với `add()`; trả lời lại thì ghi đè (khách đổi ý trước khi hoa đi).
   */
  async decide(userId: string, code: string, decision: FlowerProofDecision, rawFeedback: unknown, proofId: string): Promise<CustomerFlowerProof> {
    const order = await this.customerOrder(userId, code);
    const check = checkFlowerProofFeedback(decision, rawFeedback);
    if (!check.ok) throw new BadRequestException(check.reason);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`flower-proof:${order.id}`}))`;
      const fresh = await tx.order.findUnique({ where: { id: order.id }, select: { status: true } });
      if (!fresh || !canDecideFlowerProof(fresh.status)) throw new ConflictException('Bó hoa đã rời gian hàng, không còn chỉnh được.');
      const latest = await tx.orderFlowerProof.findFirst({ where: { orderId: order.id }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (!latest) throw new NotFoundException('Đơn này chưa có ảnh bó hoa.');
      if (latest.id !== proofId) throw new ConflictException('Gian hàng vừa gửi ảnh mới. Bạn xem ảnh mới rồi chọn lại nhé.');
      await tx.orderFlowerProof.update({ where: { id: latest.id }, data: { decision, feedback: check.feedback, decidedAt: new Date() } });
    });
    return this.listForCustomer(userId, code);
  }
}
