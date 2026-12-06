import type { PrismaService } from '../../prisma/prisma.service';

/**
 * Khách có yêu cầu xoá tài khoản đang chờ admin xử lý. Bảng yêu cầu không có quan hệ với `users` nên phải hỏi riêng. Nơi gửi tin tiếp thị
 * (tin trong app/ZNS, ghi và gửi sự kiện nhắc giỏ sang MSS) cùng dùng hàm này; truy vấn dò huỷ lần nhắc MSS trong
 * `MssCartEventSender.detectRecoveries` viết lại cùng điều kiện bằng SQL.
 */
export async function hasPendingDeletionRequest(prisma: Pick<PrismaService, 'accountDeletionRequest'>, userId: string): Promise<boolean> {
  const pending = await prisma.accountDeletionRequest.findFirst({ where: { userId, status: 'PENDING' }, select: { id: true } });
  return pending !== null;
}
