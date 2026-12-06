import type { Logger } from '@nestjs/common';
import { safeErrorText } from './prisma-log-safe';

/**
 * Việc phụ không được làm hỏng luồng chính, nhưng lỗi cũng không được mất dấu: ghi MỘT dòng cảnh báo (nhãn + ngữ cảnh không phải dữ liệu khách),
 * trả `fallback`. Lỗi Prisma đi qua safeErrorText nên message không kèm giá trị cột.
 */
export async function logAndSwallow<T, F = undefined>(
  logger: Pick<Logger, 'warn'>,
  label: string,
  context: string,
  work: Promise<T>,
  fallback?: F,
): Promise<T | F | undefined> {
  try {
    return await work;
  } catch (err) {
    logger.warn(`${label} lỗi (${context}): ${safeErrorText(err)}`);
    return fallback;
  }
}
