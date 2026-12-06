import type { Logger } from '@nestjs/common';
import { safeErrorText } from '../../common/prisma-log-safe';

/**
 * Việc phụ của luồng game (sưu tập, hồ cộng đồng, XP mùa) không được chặn thu hoạch/điểm danh, nhưng lỗi cũng không được mất dấu:
 * ghi một dòng cảnh báo có userId. Lỗi Prisma đi qua safeErrorText nên message không kèm giá trị cột.
 */
export async function bestEffort<T>(logger: Pick<Logger, 'warn'>, label: string, userId: string, work: Promise<T>): Promise<T | undefined> {
  try {
    return await work;
  } catch (err) {
    logger.warn(`${label} lỗi (user=${userId}): ${safeErrorText(err)}`);
    return undefined;
  }
}
