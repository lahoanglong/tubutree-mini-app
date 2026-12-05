import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger, UseGuards, applyDecorators } from '@nestjs/common';
import type { JwtPayload } from '@tubutree/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { parseTypedVnPhone } from './phone';

/**
 * Super admin theo env `STAFF_SUPER_ADMIN_PHONES` (CSV số điện thoại, 0xxxxxxxxx / +84 / 84 đều nhận). Không có số nào trong repo.
 * - Env rỗng/không đặt: TẮT, mọi quản trị viên làm như cũ.
 * - Env có giá trị: chỉ tài khoản có `phone` khớp VÀ `phoneVerifiedAt` khác null (số đã chứng minh, không phải số tự gõ) VÀ không bị khoá
 *   mới là super admin. Env đặt nhưng không số nào hợp lệ (gõ sai) → KHÔNG ai là super admin (đóng thay vì mở).
 */
const logger = new Logger('SuperAdmin');

let lastWarned: string | null = null;

export function parseSuperAdminPhones(raw: string | undefined | null): { restricted: boolean; phones: Set<string> } {
  // Tách theo dấu phẩy/chấm phẩy/xuống dòng (khoảng trắng trong một số như "0912 345 678" vẫn là một số).
  const items = (raw ?? '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  if (items.length === 0) return { restricted: false, phones: new Set() };
  const phones = new Set<string>();
  let invalid = 0;
  for (const it of items) {
    const p = parseTypedVnPhone(it);
    if (p) phones.add(p);
    else invalid++;
  }
  if (invalid > 0 && lastWarned !== raw) {
    lastWarned = raw ?? null;
    // Chỉ ghi số mục hỏng và có ai còn hợp lệ không; không bao giờ ghi số thật.
    const nobodyLeft = phones.size === 0;
    logger.warn(`STAFF_SUPER_ADMIN_PHONES có ${invalid} mục không phải SĐT hợp lệ (bị bỏ qua)${nobodyLeft ? ': không ai là super admin' : ''}`);
  }
  return { restricted: true, phones };
}

export function superAdminAccess(
  user: { phone: string | null; phoneVerifiedAt: Date | null; isBlocked?: boolean } | null,
  raw: string | undefined | null = process.env.STAFF_SUPER_ADMIN_PHONES,
): { restricted: boolean; isSuperAdmin: boolean } {
  const { restricted, phones } = parseSuperAdminPhones(raw);
  if (!restricted) return { restricted: false, isSuperAdmin: true };
  const ok = !!user && !user.isBlocked && user.phoneVerifiedAt !== null && user.phone !== null && phones.has(user.phone);
  return { restricted: true, isSuperAdmin: ok };
}

@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!parseSuperAdminPhones(process.env.STAFF_SUPER_ADMIN_PHONES).restricted) return true;
    const req = context.switchToHttp().getRequest<{ user?: JwtPayload }>();
    const id = req.user?.sub;
    const user = id ? await this.prisma.user.findUnique({ where: { id }, select: { phone: true, phoneVerifiedAt: true, isBlocked: true } }) : null;
    if (superAdminAccess(user).isSuperAdmin) return true;
    throw new ForbiddenException('Thao tác tiền lương này chỉ dành cho quản trị viên cấp cao.');
  }
}

/** Chỉ kiểm super admin khi request đặt `reprice=1|true` (định giá lại cả ngày đã tính); không có thì qua như cũ. */
@Injectable()
export class SuperAdminOnRepriceGuard extends SuperAdminGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const q = context.switchToHttp().getRequest<{ query?: { reprice?: unknown } }>().query?.reprice;
    const on = (v: unknown) => v === '1' || v === 'true';
    if (!(Array.isArray(q) ? q.some(on) : on(q))) return true;
    return super.canActivate(context);
  }
}

/** Gắn lên route tiền lương nhạy cảm: đổi đơn giá, điều chỉnh, mở lại, chốt, đánh dấu đã trả. */
export const SuperAdminOnly = () => applyDecorators(UseGuards(SuperAdminGuard));

/** Như @SuperAdminOnly nhưng chỉ khi request có `reprice=1`. */
export const SuperAdminOnReprice = () => applyDecorators(UseGuards(SuperAdminOnRepriceGuard));
