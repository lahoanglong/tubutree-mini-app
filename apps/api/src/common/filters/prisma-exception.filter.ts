import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { capturePrismaError } from '../../config/sentry';
import { maskPhoneLikeRuns } from '../mask-pii';
import { LOCK_BUSY_MESSAGE } from '../lock-busy';
import { redactUrl } from './redact-url';

/**
 * Global filter: map Prisma errors → HTTP nhất quán, không lộ chi tiết DB.
 * P2025 (record not found) → 404
 * P2002 (unique violation)  → 409
 * P2003 (FK violation)      → 400
 * P2034 (transaction conflict) → 409
 * P2028 (không mở/giữ được transaction kịp giờ), P2024 (hết kết nối trong pool) → 503 + Retry-After: quá tải, thử lại được
 * Còn lại (PrismaClientKnownRequestError khác) → 500 (log raw).
 *
 * Ngoài PrismaClientKnownRequestError, Prisma còn có thể ném:
 * - PrismaClientInitializationError: mất kết nối DB / DB restart giữa lúc chạy.
 * - PrismaClientValidationError: sai kiểu/thiếu field khi build query.
 * - PrismaClientUnknownRequestError, PrismaClientRustPanicError: lỗi engine không rõ nguyên nhân.
 * Các loại này KHÔNG khớp instanceof PrismaClientKnownRequestError — nếu không bắt riêng sẽ
 * rơi về handler mặc định của Nest, mất format {statusCode,code,message} nhất quán và mất log
 * qua logger riêng của filter này.
 */
/**
 * Thông điệp Prisma Validation/Unknown chèn cả đoạn mã gọi kèm giá trị đối số (SĐT, địa chỉ khách đang ghi), nên không log nguyên văn:
 * chỉ model, tên trường và dòng đầu (đã che số giống SĐT), cùng các dòng "at ..." của stack.
 */
function safePrismaLogText(exception: Error): { summary: string; frames: string } {
  const msg = exception.message ?? '';
  const model = /prisma\.(\w+)\./.exec(msg)?.[1];
  const fields = [...new Set([...msg.matchAll(/Argument `(\w+)`/g)].map((m) => m[1]))];
  const firstLine = maskPhoneLikeRuns((msg.split('\n')[0] ?? '').slice(0, 200));
  const parts = [firstLine];
  if (model) parts.push(`model=${model}`);
  if (fields.length > 0) parts.push(`fields=${fields.join(',')}`);
  const frames = (exception.stack ?? '')
    .split('\n')
    .filter((l) => /^\s+at /.test(l))
    .join('\n');
  return { summary: parts.join(' | '), frames };
}

@Catch(
  Prisma.PrismaClientKnownRequestError,
  Prisma.PrismaClientValidationError,
  Prisma.PrismaClientInitializationError,
  Prisma.PrismaClientUnknownRequestError,
  Prisma.PrismaClientRustPanicError,
)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(
    exception:
      | Prisma.PrismaClientKnownRequestError
      | Prisma.PrismaClientValidationError
      | Prisma.PrismaClientInitializationError
      | Prisma.PrismaClientUnknownRequestError
      | Prisma.PrismaClientRustPanicError,
    host: ArgumentsHost,
  ): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<{ method?: string; originalUrl?: string; url?: string }>();
    const res = ctx.getResponse<Response>();
    // Che bí mật webhook trong URL (/webhooks/gomdon/<token>, ?token=…) trước khi ghi log — xem redact-url.ts.
    const route = `${req?.method ?? '?'} ${redactUrl(req?.originalUrl ?? req?.url ?? '?')}`;

    if (!(exception instanceof Prisma.PrismaClientKnownRequestError)) {
      // Không có `code` ổn định để phân loại (Init/Validation/Unknown/RustPanic) — log đầy đủ,
      // trả 500 chung, không lộ chi tiết lỗi thật ra ngoài.
      const safe = safePrismaLogText(exception);
      this.logger.error(`Prisma ${exception.constructor.name} on ${route}: ${safe.summary}`, safe.frames);
      capturePrismaError(exception, route);
      res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        code: 'INTERNAL_ERROR',
        message: 'Đã có lỗi xảy ra, bạn thử lại sau nhé.',
      });
      return;
    }

    const map: Record<string, { status: number; message: string }> = {
      P2025: { status: HttpStatus.NOT_FOUND, message: 'Không tìm thấy bản ghi.' },
      P2002: { status: HttpStatus.CONFLICT, message: 'Dữ liệu trùng (vi phạm ràng buộc duy nhất).' },
      P2003: { status: HttpStatus.BAD_REQUEST, message: 'Tham chiếu không hợp lệ.' },
      P2034: { status: HttpStatus.CONFLICT, message: 'Xung đột giao dịch, bạn thử lại nhé.' },
      P2028: { status: HttpStatus.SERVICE_UNAVAILABLE, message: LOCK_BUSY_MESSAGE },
      P2024: { status: HttpStatus.SERVICE_UNAVAILABLE, message: LOCK_BUSY_MESSAGE },
    };
    const known = map[exception.code];
    // Log MỌI Prisma error mapped — trước đây P2025 nuốt im lặng → không debug được khi
    // P2025 thực ra là invariant violation trong internal caller (affiliate.createCommissionForOrder,
    // loyalty.creditOrderPoints…) thay vì 404 hợp lệ của public endpoint.
    if (known) {
      this.logger.warn(`Prisma ${exception.code} on ${route}: ${exception.message}`);
      if (known.status === HttpStatus.SERVICE_UNAVAILABLE) {
        res.setHeader?.('Retry-After', '2');
        // Khách thấy 503 êm, nhưng cạn pool/giao dịch quá hạn vẫn là tín hiệu vận hành: giữ đường báo Sentry như trước khi map.
        capturePrismaError(exception, route);
      }
      res.status(known.status).json({ statusCode: known.status, message: known.message, code: exception.code });
      return;
    }
    this.logger.error(`Prisma ${exception.code} on ${route}: ${exception.message}`);
    capturePrismaError(exception, route);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Đã có lỗi xảy ra, bạn thử lại sau nhé.',
      code: exception.code,
    });
  }
}
