import path from 'path';
import { writableTempDb } from './waste-db';

/**
 * W208: bật hai cờ đánh giá ("Hữu ích", trả lời của shop) trong DB tạm TRƯỚC khi API khởi động, kèm một đánh giá của khách khác và một tài khoản quản trị
 * để spec API thật (review-feedback-api.spec.ts) chạy end-to-end. Chỉ chạy khi `E2E_W208_FLAGS_ON=1` và chỉ ghi vào DB tạm (`writableTempDb`).
 */
export const W208_AUTHOR_ID = 'e2e-w208-author-000000';
export const W208_ADMIN_ID = 'e2e-w208-admin-0000000';
export const W208_REVIEW_ID = 'e2e-w208-review-0000000';
export const W208_FLAGS = ['reviews.helpful_enabled', 'reviews.shop_reply_enabled'] as const;

export async function seedW208FlagsOn(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return false;
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    for (const key of W208_FLAGS) {
      await prisma.systemConfig.upsert({ where: { key }, update: { value: true }, create: { key, value: true, category: 'reviews' } });
    }
    const product = await prisma.product.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
    if (!product) return false;
    await prisma.user.upsert({ where: { id: W208_AUTHOR_ID }, update: {}, create: { id: W208_AUTHOR_ID, zaloId: 'e2e-w208-author', role: 'CUSTOMER', fullName: 'Khách W208', referralCode: 'W208AUTH' } });
    await prisma.user.upsert({ where: { id: W208_ADMIN_ID }, update: {}, create: { id: W208_ADMIN_ID, zaloId: 'e2e-w208-admin', role: 'ADMIN', fullName: 'Quản trị W208', referralCode: 'W208ADMN' } });
    await prisma.review.upsert({
      where: { id: W208_REVIEW_ID },
      update: { isVisible: true, helpfulCount: 0, shopReplyText: null, shopReplyAt: null, shopReplyById: null },
      create: { id: W208_REVIEW_ID, userId: W208_AUTHOR_ID, productId: product.id, rating: 5, comment: 'Đánh giá e2e W208', images: [] },
    });
    return true;
  } finally {
    await prisma.$disconnect();
  }
}

export async function w208ProductSlug(): Promise<string | null> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return null;
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const r = await prisma.review.findUnique({ where: { id: W208_REVIEW_ID }, select: { product: { select: { slug: true } } } });
    return r?.product.slug ?? null;
  } finally {
    await prisma.$disconnect();
  }
}
