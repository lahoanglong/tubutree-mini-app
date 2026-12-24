import { PrismaClient } from '@prisma/client';
import { readApiSql, runSqlScriptIn } from './sql-script';

/**
 * Migration 20261221220000_notify_quiet_minutes chạy CHÍNH file migration.sql trên schema nháp (bảng dựng bằng LIKE bảng public):
 * deploy xong cờ trần tin chủ động vẫn TẮT, số tin/ngày không đổi, dòng giờ nghỉ admin đã có giữ nguyên, không ghi lịch sử; chỉ thêm
 * hai khoá phút. Khoá phút nhận 30 chỉ khi khung giờ đang là 21 → 7 hoặc chưa có dòng giờ (mã dùng mặc định 21:30–07:30); khung có
 * sẵn khác (PROD 21 → 8) nhận 0 để giờ nghỉ không lệch sau deploy.
 */
const SCHEMA = 'notify_quiet_minutes_2112';
const MIGRATION = readApiSql('prisma/migrations/20261221220000_notify_quiet_minutes/migration.sql');

describe('migration notify_quiet_minutes (real Postgres)', () => {
  const prisma = new PrismaClient();
  const exec = (sql: string) => prisma.$executeRawUnsafe(sql);
  const run = () => runSqlScriptIn(prisma, SCHEMA, MIGRATION);
  const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

  async function config(key: string, value: unknown) {
    await exec(
      `INSERT INTO ${SCHEMA}.system_configs ("key", "value", "category", "updatedAt") VALUES (${lit(key)}, ${lit(JSON.stringify(value))}::jsonb, 'x', now())`,
    );
  }
  async function values(): Promise<Record<string, unknown>> {
    const rows = await prisma.$queryRawUnsafe<Array<{ key: string; value: unknown }>>(`SELECT "key", "value" FROM ${SCHEMA}.system_configs`);
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }
  const historyCount = async () =>
    Number((await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM ${SCHEMA}.system_config_history`))[0]!.n);

  beforeEach(async () => {
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await exec(`CREATE SCHEMA ${SCHEMA}`);
    for (const t of ['system_configs', 'system_config_history']) await exec(`CREATE TABLE ${SCHEMA}.${t} (LIKE public.${t} INCLUDING ALL)`);
  });

  afterAll(async () => {
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await prisma.$disconnect();
  });

  it('PROD hiện tại (cờ tắt, 1 tin/ngày, giờ nghỉ 21 → 8): deploy xong cờ vẫn TẮT, mọi dòng có sẵn giữ nguyên, phút = 0', async () => {
    await config('notify.proactive_cap_enabled', false);
    await config('notify.proactive_per_day', 1);
    await config('notifications.zns_quiet_start_hour', 21);
    await config('notifications.zns_quiet_end_hour', 8);
    await run();
    expect(await values()).toEqual({
      'notify.proactive_cap_enabled': false,
      'notify.proactive_per_day': 1,
      'notifications.zns_quiet_start_hour': 21,
      'notifications.zns_quiet_end_hour': 8,
      'notifications.zns_quiet_start_minute': 0,
      'notifications.zns_quiet_end_minute': 0,
    });
    expect(await historyCount()).toBe(0);
  });

  it('DB chưa có dòng giờ nghỉ: thêm phút 30 (khớp mặc định mã 21:30–07:30), không tạo dòng trần tin chủ động', async () => {
    await run();
    expect(await values()).toEqual({ 'notifications.zns_quiet_start_minute': 30, 'notifications.zns_quiet_end_minute': 30 });
  });

  it('khung có sẵn 21 → 7: phút 30; chỉ có dòng giờ kết thúc 8: phút 0', async () => {
    await config('notifications.zns_quiet_start_hour', 21);
    await config('notifications.zns_quiet_end_hour', 7);
    await run();
    expect((await values())['notifications.zns_quiet_start_minute']).toBe(30);
    await exec(`DELETE FROM ${SCHEMA}.system_configs`);
    await config('notifications.zns_quiet_end_hour', 8);
    await run();
    const v = await values();
    expect([v['notifications.zns_quiet_start_minute'], v['notifications.zns_quiet_end_minute']]).toEqual([0, 0]);
  });

  it('dòng phút admin đã đặt giữ nguyên; chạy lại không đổi gì', async () => {
    await config('notifications.zns_quiet_start_minute', 15);
    await run();
    await run();
    const v = await values();
    expect(v['notifications.zns_quiet_start_minute']).toBe(15);
    expect(v['notifications.zns_quiet_end_minute']).toBe(30);
    expect(await historyCount()).toBe(0);
  });
});
