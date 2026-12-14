import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { readReviewUploadConfig } from '../../reviews/review-upload';
import { PackingLookupService } from './packing-lookup.service';
import { isOwnedPackingUpload, signPackingUpload, type SignedPackingUpload } from './packing-upload';

/** Tối đa ảnh cho một đơn: đủ chụp các mặt gói hàng, không thành kho ảnh vô hạn. */
export const PACKING_MAX_PHOTOS_PER_CODE = 10;

export interface PackingPhotoDto {
  id: string;
  url: string;
  createdAt: string;
  /** Ảnh của chính người đang xem (chỉ để màn hiện nút gỡ nếu sau này cần); không lộ id nhân viên khác. */
  mine: boolean;
}

/**
 * Ảnh đóng gói thật (thay cho ảnh chỉ xem tạm trên máy). Mọi thao tác đi qua `PackingLookupService.lookup`: mã phải ra một đơn có thật (web hoặc sàn) và cờ
 * `packing.photos_enabled` phải bật (tắt thì 404 như chưa có route). Ảnh tải thẳng lên Cloudinary bằng chữ ký riêng của nhân viên; máy chủ chỉ lưu URL đã xác minh.
 */
@Injectable()
export class PackingPhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lookup: PackingLookupService,
  ) {}

  private async resolve(rawCode: string): Promise<{ code: string; kind: 'ORDER' | 'EXTERNAL_ORDER' }> {
    const r = await this.lookup.lookup(rawCode);
    if (r.result !== 'MATCHED') throw new NotFoundException('Không thấy đơn với mã này');
    return { code: r.code, kind: r.kind };
  }

  async sign(staffId: string, rawCode: string): Promise<{ enabled: false } | ({ enabled: true } & SignedPackingUpload)> {
    const { code } = await this.resolve(rawCode);
    const cfg = readReviewUploadConfig();
    // Thiếu khoá Cloudinary: tính năng tắt êm, màn kho báo "chưa lưu được" thay vì lỗi lạ.
    if (!cfg) return { enabled: false };
    return { enabled: true, ...signPackingUpload(cfg, { staffId, code }) };
  }

  async add(staffId: string, rawCode: string, url: string): Promise<PackingPhotoDto> {
    const { code, kind } = await this.resolve(rawCode);
    const cfg = readReviewUploadConfig();
    if (!cfg) throw new ServiceUnavailableException('Chưa cấu hình lưu ảnh');
    if (!isOwnedPackingUpload(url, { staffId, code, cloudName: cfg.cloudName, secret: cfg.secret })) throw new BadRequestException('Ảnh không hợp lệ');
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // Đếm rồi ghi cùng một khoá theo mã đơn: tải song song không cùng thấy "còn chỗ" và vượt trần.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`packing-photos:${code}`}))`;
        const same = await tx.packingPhoto.findUnique({ where: { url }, select: { id: true, url: true, createdAt: true, code: true, staffId: true } });
        // Gửi lại đúng URL đó (mạng chập chờn): coi như đã lưu, trả lại dòng cũ thay vì lỗi hay tính thêm vào trần.
        if (same && same.code === code) return { ...same, existing: true as const };
        const count = await tx.packingPhoto.count({ where: { code } });
        if (count >= PACKING_MAX_PHOTOS_PER_CODE) throw new ConflictException(`Mỗi đơn tối đa ${PACKING_MAX_PHOTOS_PER_CODE} ảnh`);
        const created = await tx.packingPhoto.create({ data: { code, kind, url, staffId }, select: { id: true, url: true, createdAt: true } });
        return { ...created, staffId, existing: false as const };
      });
      return { id: row.id, url: row.url, createdAt: row.createdAt.toISOString(), mine: row.staffId === staffId };
    } catch (e) {
      // Ràng buộc duy nhất của url là lưới cuối nếu có ghi lọt qua khoá.
      if ((e as { code?: string }).code === 'P2002') {
        const existing = await this.prisma.packingPhoto.findUnique({ where: { url }, select: { id: true, url: true, createdAt: true, code: true, staffId: true } });
        if (existing && existing.code === code) return { id: existing.id, url: existing.url, createdAt: existing.createdAt.toISOString(), mine: existing.staffId === staffId };
      }
      throw e;
    }
  }

  async list(staffId: string, rawCode: string): Promise<PackingPhotoDto[]> {
    const { code } = await this.resolve(rawCode);
    const rows = await this.prisma.packingPhoto.findMany({
      where: { code },
      orderBy: { createdAt: 'asc' },
      take: PACKING_MAX_PHOTOS_PER_CODE,
      select: { id: true, url: true, createdAt: true, staffId: true },
    });
    return rows.map((r) => ({ id: r.id, url: r.url, createdAt: r.createdAt.toISOString(), mine: r.staffId === staffId }));
  }
}
