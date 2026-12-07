import { readFileSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(join(__dirname, '..', '..', '..', '..', 'prisma', 'migrations', '20261207160000_tubu_w343_mss_order_mirror_outbox', 'migration.sql'), 'utf8');

/** Khoá ngoại tới "orders" giữ SHARE ROW EXCLUSIVE trên bảng đơn; không có lock_timeout thì migrate deploy xếp hàng sau giao dịch đang ghi đơn và làm treo checkout. */
describe('migration mss_order_mirror_outbox', () => {
  it('đặt SET LOCAL lock_timeout ở câu lệnh đầu tiên, trước mọi ALTER lên orders', () => {
    const firstStatement = SQL.split('\n').find((l) => l.trim() !== '' && !l.trim().startsWith('--'));
    expect(firstStatement).toMatch(/^SET LOCAL lock_timeout = '\d+s';$/);
    expect(SQL.indexOf('lock_timeout')).toBeLessThan(SQL.indexOf('REFERENCES "orders"'));
  });
});
