import { createHmac, randomBytes } from 'crypto';
import path from 'path';
import { writableTempDb } from './waste-db';

/**
 * W213: ghi/đọc DB tạm cho e2e của tính năng có migration (hộp định kỳ W209, giá lúc lưu yêu thích W166). Mọi ghi chỉ đi qua `writableTempDb`:
 * DB khác DB tạm thì ném lỗi, không bao giờ ghi.
 */
type Db = any;

export function openDb(): Db {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) throw new Error('W213: DATABASE_URL không phải DB tạm của web-gate, không ghi.');
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => Db };
  return new PrismaClient({ datasources: { db: { url } } });
}

const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');
export function signJwt(userId: string): string {
  const secret = process.env.JWT_ACCESS_SECRET ?? '';
  if (secret.length < 16) throw new Error('W213: thiếu JWT_ACCESS_SECRET');
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ sub: userId, role: 'CUSTOMER', zaloId: `zalo-${userId}`, iat: now, exp: now + 3600 }));
  return `${head}.${body}.${b64(createHmac('sha256', secret).update(`${head}.${body}`).digest())}`;
}

export const tag = () => randomBytes(4).toString('hex').toUpperCase();

export async function seedUser(db: Db, opts: { wallet?: number } = {}) {
  const t = tag();
  const user = await db.user.create({
    data: { referralCode: `W213${t}`, fullName: `W213 ${t}`, zaloId: `zalo-w213-${t}`, ...(opts.wallet ? { walletBalance: opts.wallet } : {}) },
  });
  const address = await db.address.create({
    data: {
      userId: user.id, recipient: 'Khach W213', phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, province: 'Ha Noi', district: '', ward: 'Phuong W213',
      street: '1 Duong W213', provinceCode: '84_VN01', districtCode: '', wardCode: '00001',
    },
  });
  return { user, address, token: signJwt(user.id) };
}

export async function seedProduct(db: Db, o: { retail: number; sale?: number | null; stock?: number; brand?: string }) {
  const t = tag();
  const product = await db.product.create({
    data: { pancakeId: `w213-p-${t}`, brand: o.brand ?? 'W213 Brand', slug: `w213-sp-${t.toLowerCase()}`, name: `SP W213 ${t}`, description: 'W213', basePrice: o.retail },
  });
  const variation = await db.variation.create({
    data: { pancakeId: `w213-v-${t}`, productId: product.id, sku: `W213-${t}`, name: 'Mặc định', attributes: {}, retailPrice: o.retail, salePrice: o.sale ?? null, stock: o.stock ?? 20, affiliateRate: 10 },
  });
  return { product, variation };
}

export async function addVariation(db: Db, productId: string, o: { retail: number; sale?: number | null; stock?: number }) {
  const t = tag();
  return db.variation.create({
    data: { pancakeId: `w213-v-${t}`, productId, sku: `W213-${t}`, name: `Loại ${t}`, attributes: {}, retailPrice: o.retail, salePrice: o.sale ?? null, stock: o.stock ?? 20, affiliateRate: 10 },
  });
}
