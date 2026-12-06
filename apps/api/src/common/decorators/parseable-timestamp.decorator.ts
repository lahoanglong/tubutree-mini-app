import { isISO8601, registerDecorator } from 'class-validator';
import type { ValidationOptions } from 'class-validator';

/**
 * Mốc thời gian ISO 8601 mà `new Date()` đọc được. `@IsISO8601()` / `@IsDateString()` cho cả ngày dạng tuần (`2026-W10`), thứ tự
 * (`2026-123`) và dạng gọn (`20261207`): hợp chuẩn nhưng thành Invalid Date, xuống Prisma thì ném lỗi và khách thấy 500. Dùng cho tham
 * số phân trang `before` mà service đổi bằng `new Date(...)`.
 */
export function IsParseableTimestamp(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) =>
    registerDecorator({
      name: 'isParseableTimestamp',
      target: target.constructor,
      propertyName: propertyKey as string,
      options,
      validator: {
        validate: (value: unknown) => typeof value === 'string' && isISO8601(value) && !Number.isNaN(new Date(value).getTime()),
        defaultMessage: () => 'Mốc thời gian không hợp lệ.',
      },
    });
}
