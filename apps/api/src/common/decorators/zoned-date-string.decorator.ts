import { isDateString, registerDecorator } from 'class-validator';

/** Phần giờ rồi mới tới múi giờ: ngày trần "2026-12-12" kết thúc bằng "-12" không được tính là độ lệch -12:00. */
const HAS_ZONE = /[T\s][\d:.,]+(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
const LABELS: Record<string, string> = { startAt: 'Thời gian bắt đầu', endAt: 'Thời gian kết thúc' };

/**
 * Mốc thời gian của khuyến mãi (khung giờ vàng, combo) phải kèm múi giờ ("…Z" hoặc "…+07:00"). `@IsDateString()` nhận cả "2026-12-12" và
 * "2026-12-12T23:59:59"; `new Date()` đọc ngày trần theo UTC (07:00 giờ VN) và giờ trần theo múi giờ máy chủ, nên một mốc "hết 12/12" gõ trần
 * lệch tới 7 tiếng mà không báo lỗi. Đặt cùng `@IsDateString()`: chuỗi không phải ngày chỉ bị câu "ngày giờ hợp lệ" của nó.
 */
export function IsZonedDateString(): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) =>
    registerDecorator({
      name: 'isZonedDateString',
      target: target.constructor,
      propertyName: propertyKey as string,
      validator: {
        validate: (value: unknown) => typeof value !== 'string' || !isDateString(value) || HAS_ZONE.test(value),
        defaultMessage: (args) =>
          `${LABELS[args?.property ?? ''] ?? 'Thời gian'} phải kèm múi giờ, ví dụ 2026-12-12T23:59:59.999+07:00 hoặc 2026-12-12T16:59:59.999Z (ngày hay giờ không kèm múi giờ bị đọc lệch tới 7 tiếng).`,
      },
    });
}
