import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../../src/prisma/prisma.service';

const SQL_PATH = join(__dirname, '../../prisma/migrations/20261230100000_refund_bank_since_note/migration.sql');
const CODE = 'REFUND_BANK_REQUESTED';
const OLD = 'Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 7 ngày làm việc, không mất phí.';
const NEW = 'Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 7 ngày làm việc{{since_note}}, không mất phí.';

describe('migration refund_bank_since_note (real Postgres)', () => {
  let prisma: PrismaService;
  let before: string | undefined;
  const sql = () => readFileSync(SQL_PATH, 'utf-8');
  const put = (bodyTemplate: string) =>
    prisma.notificationTemplate.upsert({ where: { code: CODE }, create: { id: 'nt-refund-bank-requested', code: CODE, channel: 'INAPP', bodyTemplate }, update: { bodyTemplate } });
  const read = async () => (await prisma.notificationTemplate.findUniqueOrThrow({ where: { code: CODE } })).bodyTemplate;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    before = (await prisma.notificationTemplate.findUnique({ where: { code: CODE } }))?.bodyTemplate;
  });
  afterAll(async () => {
    if (before !== undefined) await put(before);
    await prisma?.$disconnect();
  });

  it('thêm chỗ điền mốc vào câu mặc định; chạy lại không đổi gì; khớp seed', async () => {
    await put(OLD);
    expect(await prisma.$executeRawUnsafe(sql())).toBe(1);
    expect(await read()).toBe(NEW);
    expect(await prisma.$executeRawUnsafe(sql())).toBe(0);
    expect(readFileSync(join(__dirname, '../../prisma/seed.ts'), 'utf-8')).toContain(`bodyTemplate: '${NEW}'`);
  });

  it('câu quản trị đã sửa thì giữ nguyên', async () => {
    await put('Câu quản trị tự viết {{amount}}');
    expect(await prisma.$executeRawUnsafe(sql())).toBe(0);
    expect(await read()).toBe('Câu quản trị tự viết {{amount}}');
  });
});
