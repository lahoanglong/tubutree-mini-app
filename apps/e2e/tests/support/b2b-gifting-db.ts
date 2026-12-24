import path from 'path';
import { writableTempDb } from './waste-db';

/** Chạy `fn` trên DB tạm của web-gate.sh; URL khác thì ném, không bao giờ ghi vào DB dùng chung. */
async function withTempDb<T>(fn: (prisma: any) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) throw new Error('b2b-gifting-db: chỉ chạy trên DB tạm của web-gate.sh');
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    return await fn(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

export const setB2bGiftingFlag = (value: boolean) => withTempDb((p) => p.systemConfig.update({ where: { key: 'b2b.gifting_enabled' }, data: { value } }));

export const readB2bGiftingConfig = (): Promise<Record<string, unknown>> =>
  withTempDb(async (p) => Object.fromEntries((await p.systemConfig.findMany({ where: { key: { startsWith: 'b2b.' } } })).map((r: { key: string; value: unknown }) => [r.key, r.value])));

export const b2bInquiriesOf = (phone: string): Promise<{ companyName: string; quantity: number; discountPct: number; source: string; status: string }[]> =>
  withTempDb((p) => p.b2bInquiry.findMany({ where: { phone }, select: { companyName: true, quantity: true, discountPct: true, source: true, status: true }, orderBy: { createdAt: 'asc' } }));
