import path from 'path';
import { writableTempDb } from './waste-db';

/** Q-T14: bật `subscriptions.box_enabled` trong DB tạm TRƯỚC khi API khởi động và web dựng (E2E_BOX_ON=1). Chỉ ghi vào DB tạm (`writableTempDb`). */
export async function seedBoxFlagOn(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return false;
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await prisma.systemConfig.upsert({ where: { key: 'subscriptions.box_enabled' }, update: { value: true }, create: { key: 'subscriptions.box_enabled', value: true, category: 'subscriptions' } });
    return true;
  } finally {
    await prisma.$disconnect();
  }
}

/** Hai biến thể kho Tubu còn hàng để gom vào hộp. */
export async function boxVariationIds(): Promise<string[]> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return [];
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const rows = await prisma.variation.findMany({ where: { isActive: true, stock: { gt: 20 }, product: { fulfilment: 'TUBU', storefrontId: null, isActive: true } }, select: { id: true, productId: true }, take: 40 });
    const seen = new Set<string>();
    return rows.filter((r: { productId: string }) => (seen.has(r.productId) ? false : (seen.add(r.productId), true))).slice(0, 2).map((r: { id: string }) => r.id);
  } finally {
    await prisma.$disconnect();
  }
}
