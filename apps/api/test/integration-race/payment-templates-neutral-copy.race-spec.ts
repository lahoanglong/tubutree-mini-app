import { PrismaClient } from '@prisma/client';
import { readApiSql, runSqlScriptIn } from './sql-script';

/**
 * Chạy CHÍNH file migration.sql trên schema nháp (bảng dựng bằng LIKE public.notification_templates): hai mẫu còn bản mặc định cũ thì đổi,
 * bản admin đã sửa giữ nguyên, chạy lại không đổi gì.
 */
const SCHEMA = 'pay_tpl_neutral';

const OLD_TO_NEW: Array<[code: string, oldBody: string, newBody: string]> = [
  [
    'ORDER_PAYMENT_REMINDER',
    'Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu Tree chưa nhận {{amount}}. Bạn mở đơn để quét mã VietQR thanh toán, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé.',
    'Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu Tree chưa nhận {{amount}}. Bạn mở đơn trên website để thanh toán, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé.',
  ],
  [
    'SUBSCRIPTION_ORDER_AWAITING_PAYMENT',
    'Đơn định kỳ {{order_code}} đã được tạo. Bạn chuyển khoản {{amount}}đ trong {{hours}} giờ để Tubu Tree giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau.',
    'Đơn định kỳ {{order_code}} đã được tạo. Bạn thanh toán {{amount}}đ trong {{hours}} giờ để Tubu Tree giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau.',
  ],
];

describe('migration đổi chữ hai mẫu tin nhắc trả tiền (real Postgres)', () => {
  const prisma = new PrismaClient();
  const exec = (sql: string) => prisma.$executeRawUnsafe(sql);
  const run = () => runSqlScriptIn(prisma, SCHEMA, readApiSql('prisma/migrations/20261224150000_payment_templates_neutral_copy/migration.sql'));
  const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const insert = (code: string, body: string) =>
    exec(
      `INSERT INTO ${SCHEMA}.notification_templates ("id", "code", "channel", "bodyTemplate") VALUES (${lit(`id-${code}`)}, ${lit(code)}, 'INAPP', ${lit(body)})`,
    );

  async function bodies(): Promise<Record<string, string>> {
    const rows = await prisma.$queryRawUnsafe<Array<{ code: string; bodyTemplate: string }>>(
      `SELECT "code", "bodyTemplate" FROM ${SCHEMA}.notification_templates`,
    );
    return Object.fromEntries(rows.map((r) => [r.code, r.bodyTemplate]));
  }

  beforeEach(async () => {
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await exec(`CREATE SCHEMA ${SCHEMA}`);
    await exec(`CREATE TABLE ${SCHEMA}.notification_templates (LIKE public.notification_templates INCLUDING ALL)`);
  });

  afterAll(async () => {
    await exec(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await prisma.$disconnect();
  });

  it('bản mặc định cũ đổi sang chữ mới, chạy lại vẫn vậy', async () => {
    for (const [code, oldBody] of OLD_TO_NEW) await insert(code, oldBody);
    const want = Object.fromEntries(OLD_TO_NEW.map(([code, , newBody]) => [code, newBody]));
    await run();
    expect(await bodies()).toEqual(want);
    await run();
    expect(await bodies()).toEqual(want);
  });

  it('bản admin đã sửa và mẫu khác giữ nguyên', async () => {
    const before: Record<string, string> = {
      ORDER_PAYMENT_REMINDER: 'Bạn quét mã VietQR giúp Tubu Tree nhé.',
      SOME_OTHER_CODE: OLD_TO_NEW[1]![1],
    };
    for (const [code, body] of Object.entries(before)) await insert(code, body);
    await run();
    expect(await bodies()).toEqual(before);
  });
});
