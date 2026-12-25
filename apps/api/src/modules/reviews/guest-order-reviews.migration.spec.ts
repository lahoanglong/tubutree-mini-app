import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SQL = readFileSync(join(__dirname, '../../../prisma/migrations/20261223190000_guest_order_reviews/migration.sql'), 'utf8');

it('đặt lock_timeout trước ALTER TABLE: chờ khoá bảng reviews quá lâu thì bỏ, không chặn đọc ghi đánh giá', () => {
  const timeout = SQL.indexOf("SET LOCAL lock_timeout = '5s';");
  expect(timeout).toBeGreaterThanOrEqual(0);
  expect(timeout).toBeLessThan(SQL.indexOf('ALTER TABLE'));
});
