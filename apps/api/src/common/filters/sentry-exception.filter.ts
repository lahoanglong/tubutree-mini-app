import { ArgumentsHost, Catch, HttpException, HttpStatus } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { captureServerError } from '../../config/sentry';

/**
 * Bắt mọi exception chưa có filter riêng: báo Sentry nếu là 5xx rồi giao lại cho BaseExceptionFilter,
 * nên phản hồi cho khách giống hệt khi không có filter này.
 */
@Catch()
export class SentryExceptionFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    captureServerError(exception);
    // 503 do service chủ động ném (đặt đơn thua tranh khoá/pool): cùng gợi ý chờ 2 giây như PrismaExceptionFilter.
    if (exception instanceof HttpException && exception.getStatus() === HttpStatus.SERVICE_UNAVAILABLE) {
      const res = host.switchToHttp().getResponse<{ setHeader?: (k: string, v: string) => void; getHeader?: (k: string) => unknown }>();
      if (!res.getHeader?.('Retry-After')) res.setHeader?.('Retry-After', '2');
    }
    super.catch(exception, host);
  }
}
