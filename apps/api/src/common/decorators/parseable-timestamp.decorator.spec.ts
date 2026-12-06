import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NotificationListQuery } from '../../modules/notifications/dto/notification-list-query.dto';
import { PointsTransactionsQuery } from '../../modules/loyalty/dto/points-transactions.dto';

// Ngày dạng tuần/thứ tự/gọn đúng chuẩn ISO 8601 nhưng `new Date()` không đọc được → Invalid Date → Prisma 500.
const UNPARSEABLE = ['2026-W10', '2026-W10-3', '20261207', '2026-123'];
const OK = ['2026-12-07T01:02:03.456Z', '2026-12-07T08:00:00+07:00', '2026-12-07'];

async function errors<T extends object>(cls: new () => T, body: Record<string, unknown>) {
  return validate(plainToInstance(cls, body));
}

describe.each([
  ['GET /me/notifications', NotificationListQuery],
  ['GET /me/points/transactions', PointsTransactionsQuery],
] as const)('%s: mốc `before`', (_name, cls) => {
  it.each(UNPARSEABLE)('từ chối %s (không đọc được thành ngày)', async (before) => {
    const errs = await errors(cls as new () => object, { before });
    expect(errs.some((e) => e.property === 'before')).toBe(true);
  });

  it.each(OK)('nhận %s', async (before) => {
    expect(await errors(cls as new () => object, { before, beforeId: 'x' })).toEqual([]);
  });

  it('không gửi before: hợp lệ', async () => {
    expect(await errors(cls as new () => object, {})).toEqual([]);
  });
});
