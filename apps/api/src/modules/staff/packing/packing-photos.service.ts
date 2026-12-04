import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { PACKING_CONFIRM_MAX_AGE_MS } from './packing-photo-cleanup.service';
import { PackingLookupService } from './packing-lookup.service';
import { PACKING_URL_TTL_SECONDS, PackingStorage, newPackingKey, packingExtOf, type PackingContentType } from './packing-storage.service';

/** Số ảnh tối đa mỗi đơn (ảnh thứ 7 bị 400). Ảnh đã ẩn KHÔNG tính (chỉ ADMIN ẩn được); hiện lại ảnh cũng không được làm vượt trần. */
const ADMIN_LIST_LIMIT = 100;
export const PACKING_MAX_PHOTOS_PER_ORDER = 6;
/** Bản ghi PENDING quá hạn URL tải lên thì không còn giữ chỗ (nhân viên bỏ dở không khoá đơn). */
const PENDING_HOLD_MS = (PACKING_URL_TTL_SECONDS + 60) * 1000;
const LIMIT_MESSAGE = `Mỗi đơn chỉ có tối đa ${PACKING_MAX_PHOTOS_PER_ORDER} ảnh đóng gói.`;

export interface PackingActor {
  sub: string;
  role: string;
}

/**
 * Ảnh đóng gói (TB-88), sau cờ packing.photos_enabled (tắt → 404) và kho riêng PACKING_R2_* (thiếu → 503). Ảnh đi thẳng từ máy nhân viên lên R2 bằng URL ký sẵn;
 * máy chủ không nhận nội dung ảnh. Phản hồi không chứa SĐT, địa chỉ hay người nhận (chỉ mã đơn nhân viên vừa quét).
 */
@Injectable()
export class PackingPhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lookup: PackingLookupService,
    private readonly storage: PackingStorage,
  ) {}

  private async gate(needStorage = true): Promise<void> {
    if (!(await this.lookup.enabled())) throw new NotFoundException();
    if (needStorage) this.storage.assertConfigured();
  }

  private async orderOrThrow(code: string) {
    const found = await this.lookup.resolve(code);
    if (!found) throw new NotFoundException('Không tìm thấy đơn với mã này.');
    return found;
  }

  async presign(actor: PackingActor, code: string, contentType: PackingContentType, bytes: number, now = new Date()) {
    await this.gate();
    const { id: orderId, match } = await this.orderOrThrow(code);
    const key = newPackingKey(now, randomUUID(), packingExtOf(contentType));
    const upload = await this.storage.presignUpload(key, contentType, bytes);
    const photo = await this.prisma.$transaction(async (tx) => {
      // Khoá theo đơn để hai lượt chụp cùng lúc không cùng thấy "còn chỗ" rồi vượt trần.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'packing-photos'}), hashtext(${`${match.kind}:${orderId}`}))`;
      const holding = await tx.packingPhoto.count({
        where: {
          orderKind: match.kind,
          orderId,
          OR: [{ status: 'UPLOADED', hiddenAt: null }, { status: 'PENDING', createdAt: { gt: new Date(now.getTime() - PENDING_HOLD_MS) } }],
        },
      });
      if (holding >= PACKING_MAX_PHOTOS_PER_ORDER) throw new BadRequestException(LIMIT_MESSAGE);
      return tx.packingPhoto.create({
        data: { orderKind: match.kind, orderId, orderCode: match.code, objectKey: key, contentType, bytes, uploadedById: actor.sub },
        select: { id: true },
      });
    });
    return { photoId: photo.id, upload };
  }

  async confirm(actor: PackingActor, photoId: string, now = new Date()) {
    await this.gate();
    const photo = await this.prisma.packingPhoto.findUnique({ where: { id: photoId } });
    if (!photo) throw new NotFoundException('Không tìm thấy ảnh.');
    if (actor.role !== 'ADMIN' && photo.uploadedById !== actor.sub) throw new ForbiddenException('Chỉ người chụp hoặc quản trị xác nhận được ảnh này.');
    if (photo.status === 'UPLOADED') return { photoId: photo.id, status: 'UPLOADED' as const };
    if (now.getTime() - photo.createdAt.getTime() > PACKING_CONFIRM_MAX_AGE_MS) throw new BadRequestException('Ảnh này tải lên đã quá lâu nên không xác nhận được. Hãy chụp và tải lại.');
    const head = await this.storage.head(photo.objectKey);
    if (!head) throw new BadRequestException('Chưa thấy ảnh trên kho. Hãy tải lên rồi xác nhận lại.');
    if (!head.etag) throw new BadRequestException('Kho không trả dấu nhận diện tệp. Hãy tải lên lại.');
    if (head.bytes !== photo.bytes || head.contentType !== photo.contentType) throw new BadRequestException('Ảnh tải lên không khớp kích thước hoặc loại đã khai.');
    // Cùng khoá theo đơn như presign và đếm lại ảnh UPLOADED chưa ẩn: ảnh PENDING quá hạn giữ chỗ không được xác nhận muộn để vượt trần.
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'packing-photos'}), hashtext(${`${photo.orderKind}:${photo.orderId}`}))`;
      const uploaded = await tx.packingPhoto.count({ where: { orderKind: photo.orderKind, orderId: photo.orderId, status: 'UPLOADED', hiddenAt: null } });
      if (uploaded >= PACKING_MAX_PHOTOS_PER_ORDER) throw new BadRequestException(LIMIT_MESSAGE);
      // Chỉ chuyển PENDING → UPLOADED: hai lần xác nhận cùng lúc không ghi đè nhau.
      await tx.packingPhoto.updateMany({ where: { id: photo.id, status: 'PENDING' }, data: { status: 'UPLOADED', confirmedAt: now, etag: head.etag || null } });
    });
    return { photoId: photo.id, status: 'UPLOADED' as const };
  }

  async list(actor: PackingActor, code: string) {
    await this.gate();
    const { id: orderId, match } = await this.orderOrThrow(code);
    const isAdmin = actor.role === 'ADMIN';
    const rows = await this.prisma.packingPhoto.findMany({
      where: { orderKind: match.kind, orderId, status: 'UPLOADED', ...(isAdmin ? {} : { hiddenAt: null }) },
      orderBy: { createdAt: 'asc' },
      take: isAdmin ? ADMIN_LIST_LIMIT : PACKING_MAX_PHOTOS_PER_ORDER,
      select: { id: true, objectKey: true, createdAt: true, hiddenAt: true, etag: true },
    });
    // Mỗi ảnh HEAD lại trên kho: ETag khác lúc xác nhận nghĩa là tệp bị ghi đè bằng URL tải lên còn sống. Nhân viên không thấy ảnh đó; ADMIN thấy kèm changed=true.
    const checked = await Promise.all(
      rows.map(async (r) => {
        const head = await this.storage.head(r.objectKey);
        return { r, changed: !head || !r.etag || head.etag !== r.etag };
      }),
    );
    const photos = await Promise.all(
      checked
        .filter((c) => isAdmin || !c.changed)
        .map(async ({ r, changed }) => {
          const view = await this.storage.presignView(r.objectKey);
          return { id: r.id, createdAt: r.createdAt.toISOString(), hidden: r.hiddenAt !== null, ...(isAdmin ? { changed } : {}), url: view.url, expiresInSeconds: view.expiresInSeconds };
        }),
    );
    return { kind: match.kind, code: match.code, photos };
  }

  /** Chỉ ADMIN (route khai @Roles('ADMIN') không có @AllowStaff). Không xoá dòng hay tệp: ẩn khỏi nhân viên, ADMIN vẫn xem. */
  async setHidden(adminId: string, photoId: string, hidden: boolean, reason?: string, now = new Date()) {
    await this.gate(false);
    const photo = await this.prisma.packingPhoto.findUnique({ where: { id: photoId }, select: { id: true, status: true, orderKind: true, orderId: true, hiddenAt: true } });
    if (!photo || photo.status !== 'UPLOADED') throw new NotFoundException('Không tìm thấy ảnh.');
    const data = hidden ? { hiddenAt: now, hiddenById: adminId, hiddenReason: reason?.trim() || null } : { hiddenAt: null, hiddenById: null, hiddenReason: null };
    if (hidden || photo.hiddenAt === null) {
      await this.prisma.packingPhoto.update({ where: { id: photoId }, data });
      return { photoId, hidden };
    }
    // Hiện lại một ảnh đã ẩn: cùng khoá theo đơn, không để số ảnh đang hiện vượt trần.
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'packing-photos'}), hashtext(${`${photo.orderKind}:${photo.orderId}`}))`;
      const visible = await tx.packingPhoto.count({ where: { orderKind: photo.orderKind, orderId: photo.orderId, status: 'UPLOADED', hiddenAt: null } });
      if (visible >= PACKING_MAX_PHOTOS_PER_ORDER) throw new BadRequestException(LIMIT_MESSAGE);
      await tx.packingPhoto.update({ where: { id: photoId }, data });
    });
    return { photoId, hidden };
  }
}
