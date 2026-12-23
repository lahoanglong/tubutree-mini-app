import { PrismaClient } from '@prisma/client';
import { readApiSql, runSqlScriptIn } from './sql-script';

/**
 * Migration 20261223210000_tet_landing_countdown chạy CHÍNH file migration.sql trên schema nháp: dòng mốc /tet nạp sẵn 12/12 (đã qua) chuyển sang
 * giao thừa; mốc admin tự đặt, cờ bật/tắt và ba khoá của đợt 12.12 giữ nguyên.
 */
const SCHEMA = 'tet_countdown_2312';
const MIGRATION = readApiSql('prisma/migrations/20261223210000_tet_landing_countdown/migration.sql');
const OLD = '2026-12-12T16:59:59.000Z';
const EVE = '2027-02-05T16:59:59.000Z';
const KEY = 'campaign.tet_landing_countdown_to';
const ORDER_BY = 'campaign.tet_landing_order_by';

describe('migration tet_landing_countdown (real Postgres)', () => {
  const prisma = new PrismaClient();
  const exec = (sql: string) => prisma.$executeRawUnsafe(sql);
  const run = () => runSqlScriptIn(prisma, SCHEMA, MIGRATION);
  const config = (key: string, value: unknown) =>
    exec(`INSERT INTO ${SCHEMA}.system_configs ("key", "value", "category", "updatedAt") VALUES ('${key}', '${JSON.stringify(value)}'::jsonb, 'campaign', now())`);
  const values = async () =>
    Object.fromEntries((await prisma.$queryRawUnsafe<Array<{ key: string; value: unknown }>>(`SELECT "key", "value" FROM ${SCHEMA}.system_configs`)).map((r) => [r.key, r.value]));
  const history = () => prisma.$queryRawUnsafe<Array<{ key: string; oldValue: unknown; newValue: unknown }>>(`SELECT "key", "oldValue", "newValue" FROM ${SCHEMA}.system_config_history`);

  beforeEach(async () => {
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await exec(`CREATE SCHEMA ${SCHEMA}`);
    for (const t of ['system_configs', 'system_config_history']) await exec(`CREATE TABLE ${SCHEMA}.${t} (LIKE public.${t} INCLUDING ALL)`);
  });
  afterAll(async () => {
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await prisma.$disconnect();
  });

  it('dòng còn giữ mốc 12/12: chuyển sang giao thừa, ghi một dòng lịch sử, cờ vẫn TẮT, đợt 12.12 không đổi; chạy lại không đổi thêm', async () => {
    await config('campaign.tet_landing_enabled', false);
    await config(KEY, OLD);
    await config('campaign.sale1212_home_ends_at', OLD);
    await run();
    await run();
    expect(await values()).toEqual({ 'campaign.tet_landing_enabled': false, [KEY]: EVE, 'campaign.sale1212_home_ends_at': OLD, [ORDER_BY]: '' });
    expect(await history()).toEqual([{ key: KEY, oldValue: OLD, newValue: EVE }]);
  });

  it('admin đã đặt mốc khác: giữ nguyên, không ghi lịch sử', async () => {
    await config(KEY, '2027-01-20T16:59:59.000Z');
    await run();
    expect(await values()).toEqual({ [KEY]: '2027-01-20T16:59:59.000Z', [ORDER_BY]: '' });
    expect(await history()).toEqual([]);
  });

  it('DB chưa có dòng nào: chỉ thêm khoá hạn đặt (rỗng = không ghi hạn), không tạo mốc hay bật cờ', async () => {
    await run();
    expect(await values()).toEqual({ [ORDER_BY]: '' });
    expect(await history()).toEqual([]);
  });

  it('khoá hạn đặt đã có giá trị: giữ nguyên', async () => {
    await config(ORDER_BY, '2027-01-28');
    await run();
    expect(await values()).toEqual({ [ORDER_BY]: '2027-01-28' });
  });
});
