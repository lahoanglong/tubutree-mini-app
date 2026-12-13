import { createHmac, randomBytes } from 'crypto';
import path from 'path';
import { seedDatabaseUrl } from './a11y-db';
import { parseEnvFile } from './env-file';
import { writableTempDb } from './waste-db';

/**
 * Q-T15: hai gian hàng đối tác tự giao (MERCHANT, mỗi gian một chủ DEALER) trong DB tạm, mỗi gian có đơn CONFIRMED giao hộ (fulfiller MERCHANT).
 * Gian A có 2 đơn, gian B 1 đơn: chủ A không được thấy hay đụng đơn của B. Chỉ ghi vào DB tạm (writableTempDb).
 */
export interface MerchantWorld {
  tokenA: string;
  tokenB: string;
  orderA: string[];
  orderB: string;
  customerToken: string;
}

function sign(userId: string, role: string): string | null {
  const secret = process.env.JWT_ACCESS_SECRET ?? parseEnvFile(path.resolve(__dirname, '../../../api/.env'))['JWT_ACCESS_SECRET'] ?? '';
  if (secret.length < 16) return null;
  const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ sub: userId, role, iat: now, exp: now + 3600 }));
  return `${head}.${body}.${b64(createHmac('sha256', secret).update(`${head}.${body}`).digest())}`;
}

export async function seedMerchantWorld(): Promise<MerchantWorld | null> {
  const url = seedDatabaseUrl();
  if (!writableTempDb(url)) return null;
  const tag = randomBytes(4).toString('hex');
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const variation = await prisma.variation.findFirst({ where: { isActive: true }, select: { id: true } });
    if (!variation) return null;
    const mk = async (key: string) => {
      const user = await prisma.user.create({ data: { id: `e2e-t15-${key}-${tag}`, role: 'DEALER', fullName: `Chủ gian ${key}`, referralCode: `T15${key}${tag}`.toUpperCase() } });
      await prisma.storefront.create({ data: { ownerUserId: user.id, type: 'MERCHANT', isPartner: true, slug: `e2e-t15-${key}-${tag}`, title: `Gian thử ${key}`, approvedAt: new Date(), isPublished: true, publishedAt: new Date() } });
      return user;
    };
    const buyer = await prisma.user.create({ data: { id: `e2e-t15-buyer-${tag}`, role: 'CUSTOMER', fullName: 'Khách T15', referralCode: `T15B${tag}`.toUpperCase() } });
    const a = await mk('a');
    const b = await mk('b');
    const storeA = await prisma.storefront.findFirst({ where: { ownerUserId: a.id }, select: { id: true } });
    const storeB = await prisma.storefront.findFirst({ where: { ownerUserId: b.id }, select: { id: true } });
    const order = async (code: string, storeId: string, method: 'COD' | 'WALLET') =>
      (
        await prisma.order.create({
          data: {
            code, userId: buyer.id, type: 'RETAIL', status: 'CONFIRMED', subtotal: 100_000, shippingFee: 20_000, total: 120_000, paymentMethod: method, paymentStatus: method === 'WALLET' ? 'PAID' : 'PENDING',
            fulfiller: 'MERCHANT', fulfillerStorefrontId: storeId,
            shippingAddress: { recipient: 'Khách T15', phone: '0912345678', province: 'TP. Hồ Chí Minh', district: 'Quận 1', ward: 'Phường Bến Nghé', street: '1 Lê Lợi' },
            items: { create: [{ variationId: variation.id, productName: 'Món thử T15', variationName: '1', unitPrice: 100_000, quantity: 1, total: 100_000 }] },
          },
        })
      ).id as string;
    const orderA = [await order(`T15A1${tag}`.toUpperCase(), storeA.id, 'COD'), await order(`T15A2${tag}`.toUpperCase(), storeA.id, 'WALLET')];
    const orderB = await order(`T15B1${tag}`.toUpperCase(), storeB.id, 'COD');
    const tokenA = sign(a.id, 'DEALER');
    const tokenB = sign(b.id, 'DEALER');
    const customerToken = sign(buyer.id, 'CUSTOMER');
    if (!tokenA || !tokenB || !customerToken) return null;
    return { tokenA, tokenB, orderA, orderB, customerToken };
  } finally {
    await prisma.$disconnect();
  }
}
