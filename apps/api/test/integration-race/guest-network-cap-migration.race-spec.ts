import { PrismaClient } from '@prisma/client';
import { readApiSql, runSqlScriptIn } from './sql-script';

/**
 * Migration 20261225090000_guest_network_cap_20 chạy CHÍNH file migration.sql trên schema nháp: chỉ nâng khi trần còn đúng 5 (giá trị
 * migration cũ tạo), số admin đã đặt thì giữ, có một dòng lịch sử, chạy lại không đổi gì thêm, không đụng khoá khác.
 */
const SCHEMA = 'guest_network_cap_2512';
const KEY = 'checkout.guest_daily_ip_cap';
const MIGRATION = readApiSql('prisma/migrations/20261225090000_guest_network_cap_20/migration.sql');

describe('migration guest_network_cap_20 (real Postgres)', () => {
  const prisma = new PrismaClient();
  const exec = (sql: string) => prisma.$executeRawUnsafe(sql);
  const run = () => runSqlScriptIn(prisma, SCHEMA, MIGRATION);
  const config = (key: string, value: number) =>
    exec(`INSERT INTO ${SCHEMA}.system_configs ("key", "value", "category", "updatedAt") VALUES ('${key}', '${value}'::jsonb, 'checkout', now())`);
  const values = async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ key: string; value: unknown }>>(`SELECT "key", "value" FROM ${SCHEMA}.system_configs`);
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  };
  const history = () =>
    prisma.$queryRawUnsafe<unknown[]>(`SELECT "key", "oldValue", "newValue", "changedBy" FROM ${SCHEMA}.system_config_history`);

  beforeEach(async () => {
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await exec(`CREATE SCHEMA ${SCHEMA}`);
    for (const t of ['system_configs', 'system_config_history']) await exec(`CREATE TABLE ${SCHEMA}.${t} (LIKE public.${t} INCLUDING ALL)`);
  });

  afterAll(async () => {
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await prisma.$disconnect();
  });

  it('trần còn 5: lên 20, ghi một dòng lịch sử; chạy lại không ghi thêm; khoá khác giữ nguyên', async () => {
    await config(KEY, 5);
    await config('checkout.guest_cod_max', 5);
    await run();
    await run();
    expect(await values()).toEqual({ [KEY]: 20, 'checkout.guest_cod_max': 5 });
    expect(await history()).toEqual([{ key: KEY, oldValue: 5, newValue: 20, changedBy: 'migration:guest_network_cap_20' }]);
  });

  it('admin đã đặt số khác: giữ nguyên, không ghi lịch sử', async () => {
    await config(KEY, 8);
    await run();
    expect(await values()).toEqual({ [KEY]: 8 });
    expect(await history()).toEqual([]);
  });

  it('admin tự đặt lại đúng 5 (dòng có updatedBy): giữ nguyên, không ghi lịch sử', async () => {
    await config(KEY, 5);
    await exec(`UPDATE ${SCHEMA}.system_configs SET "updatedBy" = 'admin-1'`);
    await run();
    expect(await values()).toEqual({ [KEY]: 5 });
    expect(await history()).toEqual([]);
  });

  it('chưa có dòng: không tạo dòng (mã dùng mặc định 20)', async () => {
    await run();
    expect(await values()).toEqual({});
  });
});
