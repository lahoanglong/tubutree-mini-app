import type { Logger } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';

/** Phần của NotificationsService mà helper cần (khai báo cấu trúc để common/ không import ngược module). */
interface AdminNotifier {
  notify(userId: string, templateCode: string, data: Record<string, string>, opts?: { dedupeKey?: string }): Promise<void>;
}

export interface NotifyAdminsContext {
  prisma: Pick<PrismaClient, 'user'>;
  /** Có thể thiếu: nhiều test dựng service trực tiếp và NotificationsService là @Optional() ở các service gọi. */
  notifications: AdminNotifier | undefined;
  logger: Pick<Logger, 'warn'>;
}

/**
 * `admins` (mặc định): chỉ ADMIN. `admins+cskh`: thêm nhân viên có quyền CSKH, cho việc nhân viên trực chat phải biết.
 * `admins+kho`: thêm nhân viên có quyền KHO, cho việc kho phải làm (đơn mới cần chuẩn bị hàng).
 */
export type AdminAudience = 'admins' | 'admins+cskh' | 'admins+kho';

export interface AdminNotice {
  template: string;
  audience?: AdminAudience;
  /** Cụm mô tả sự việc, dùng trong log cảnh báo ("đại lý X đã chuyển khoản"). */
  subject: string;
  /** Khoá chống trùng theo từng admin: cùng khoá thì mỗi admin chỉ nhận một lần (sự việc chỉ báo một lần, vd một suất Giờ vàng bị ẩn). */
  dedupeKey?: string;
  /** Chạy song song với truy vấn admin; chỉ dùng khi có admin để báo. */
  data: () => Promise<Record<string, string>> | Record<string, string>;
}

/** Số admin tối đa được báo một lần, đủ cho vận hành mà không quét cả bảng user. */
const MAX_ADMINS = 20;

/**
 * Chỉ nhóm lẫn vai trò mới cần thứ tự. Enum UserRole khai báo STAFF trước ADMIN nên `desc` đặt ADMIN lên đầu: nếu vượt MAX_ADMINS thì
 * nhân viên bị cắt, không phải ADMIN. Nhóm `admins` toàn ADMIN, giữ nguyên truy vấn cũ.
 */
const AUDIENCE_ORDER: Partial<Record<AdminAudience, Prisma.UserOrderByWithRelationInput>> = {
  'admins+cskh': { role: 'desc' },
  'admins+kho': { role: 'desc' },
};

const AUDIENCE_WHERE: Record<AdminAudience, Prisma.UserWhereInput> = {
  admins: { role: 'ADMIN', isBlocked: false },
  'admins+cskh': { isBlocked: false, OR: [{ role: 'ADMIN' }, { role: 'STAFF', staffPermissions: { has: 'CSKH' } }] },
  'admins+kho': { isBlocked: false, OR: [{ role: 'ADMIN' }, { role: 'STAFF', staffPermissions: { has: 'KHO' } }] },
};

/**
 * Báo mọi tài khoản ADMIN chưa bị khoá (hoặc cả nhân viên CSKH hay KHO, theo `audience`) về một sự việc cần xử lý. Best-effort: thiếu wiring, không có
 * admin hay một admin lỗi chỉ ghi cảnh báo, không chặn việc đã ghi nhận của khách. Lỗi truy vấn
 * (admin, data) thì ném ra để nơi gọi tự bắt và ghi log theo ngữ cảnh của mình.
 * Trả số admin gửi không lỗi: 0 là chưa ai nhận được, nơi gọi có khoá chống lặp không được coi là đã báo.
 */
export async function notifyAdmins(ctx: NotifyAdminsContext, notice: AdminNotice): Promise<number> {
  const { prisma, notifications, logger } = ctx;
  if (!notifications) {
    logger.warn(`NotificationsService chưa wiring — không báo được admin ${notice.subject}.`);
    return 0;
  }
  const audience = notice.audience ?? 'admins';
  const orderBy = AUDIENCE_ORDER[audience];
  const [admins, data] = await Promise.all([
    prisma.user.findMany({ where: AUDIENCE_WHERE[audience], select: { id: true }, ...(orderBy ? { orderBy } : {}), take: MAX_ADMINS }),
    (async () => notice.data())(),
  ]);
  if (admins.length === 0) {
    logger.warn(`Không có tài khoản ADMIN nào để báo ${notice.subject}.`);
    return 0;
  }
  const results = await Promise.allSettled(admins.map((a) =>
      notice.dedupeKey ? notifications.notify(a.id, notice.template, data, { dedupeKey: notice.dedupeKey }) : notifications.notify(a.id, notice.template, data),
    ));
  const failed = results.filter((r) => r.status === 'rejected').length;
  if (failed > 0) logger.warn(`Báo admin ${notice.subject}: lỗi ${failed}/${admins.length}.`);
  return admins.length - failed;
}
