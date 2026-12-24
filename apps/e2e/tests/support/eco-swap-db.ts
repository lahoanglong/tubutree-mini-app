import path from 'path';
import type { APIRequestContext } from '@playwright/test';
import { seedDatabaseUrl } from './a11y-db';
import { writableTempDb } from './waste-db';

const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
const FLAG_KEYS = ['catalog.pdp_eco_swap_enabled', 'eco.product_badges_enabled'] as const;
export const ECO_SWAP_SRC = 'https://www.pannature.org/bao-cao-refill';
export const ECO_SWAP_INGREDIENTS = [
  { name: 'Chiết xuất bồ hòn', benefit: 'Tạo bọt mịn' },
  { name: 'Glycerin thực vật', benefit: 'Giữ ẩm cho da tay' },
  { name: 'Nước' },
];

export interface EcoSwapPdp {
  slug: string;
  name: string;
  productId: string;
  factId: string;
  /** Giá trị cũ để trả lại sau spec: cờ (undefined = chưa có dòng), thành phần, sự thật Giảm nhựa cấp sản phẩm đã có. */
  prior: { flags: Record<string, unknown>; ingredients: unknown; fact: Record<string, unknown> | null };
}

type Prisma = {
  systemConfig: {
    findUnique: (a: unknown) => Promise<{ value: unknown } | null>;
    upsert: (a: unknown) => Promise<unknown>;
    delete: (a: unknown) => Promise<unknown>;
    deleteMany: (a: unknown) => Promise<unknown>;
    update: (a: unknown) => Promise<unknown>;
  };
  product: { findUnique: (a: unknown) => Promise<{ ingredients: unknown } | null>; update: (a: unknown) => Promise<unknown> };
  productEcoFact: {
    findFirst: (a: unknown) => Promise<Record<string, unknown> | null>;
    create: (a: unknown) => Promise<{ id: string }>;
    delete: (a: unknown) => Promise<unknown>;
    deleteMany: (a: unknown) => Promise<unknown>;
  };
  $transaction: <T>(fn: (tx: Omit<Prisma, '$transaction' | '$disconnect'>) => Promise<T>) => Promise<T>;
  $disconnect: () => Promise<void>;
};

const prismaModule = () =>
  require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as {
    PrismaClient: new (o: unknown) => any;
    Prisma: { DbNull: unknown; JsonNull: unknown };
  };

function client(url: string): Prisma {
  return new (prismaModule().PrismaClient)({ datasources: { db: { url } } }) as Prisma;
}

/**
 * Bật hai cờ của thẻ Đổi xanh và gieo một sự thật Giảm nhựa ĐÃ DUYỆT (1.180 g, mốc "so với 20 chai 500ml cùng loại") cùng ba thành phần cho MỘT sản phẩm
 * còn hàng trong DB tạm (writableTempDb): ưu tiên món có chữ "refill" trong tên hay slug. `null` khi không ghi được. `restoreEcoSwapPdp` trả lại như cũ.
 */
export async function seedEcoSwapPdp(request: APIRequestContext): Promise<EcoSwapPdp | null> {
  const url = seedDatabaseUrl();
  if (!writableTempDb(url)) {
    console.warn('[eco-swap] bỏ qua: DATABASE_URL không phải DB tạm của web-gate/CI');
    return null;
  }
  const list = await request.get(`${API_ORIGIN}/api/products?limit=50`).catch(() => null);
  if (!list?.ok()) {
    console.warn(`[eco-swap] bỏ qua: GET /api/products?limit=50 lỗi (${list?.status() ?? 'không kết nối'})`);
    return null;
  }
  const items = ((await list.json()) as { data?: { slug: string; name: string; inStock?: boolean }[] }).data ?? [];
  const inStock = items.filter((p) => p.inStock !== false);
  const listed = inStock.find((p) => /refill/i.test(`${p.name} ${p.slug}`)) ?? inStock[0];
  const detail = listed ? await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(listed.slug)}`).catch(() => null) : null;
  const pick = detail?.ok() ? ((await detail.json()) as { id: string; slug: string; name: string }) : null;
  if (!pick) {
    console.warn(`[eco-swap] bỏ qua: không đọc được sản phẩm còn hàng nào trong ${items.length} sản phẩm đầu danh sách`);
    return null;
  }
  const prisma = client(url);
  try {
    const flags: Record<string, unknown> = {};
    for (const key of FLAG_KEYS) flags[key] = (await prisma.systemConfig.findUnique({ where: { key } }))?.value;
    const row = await prisma.product.findUnique({ where: { id: pick.id }, select: { ingredients: true } });
    if (!row) return null;
    const fact = await prisma.productEcoFact.findFirst({ where: { productId: pick.id, variationId: null, kind: 'PLASTIC_AVOIDED' } });
    // Một giao dịch: lỗi giữa chừng thì DB tạm giữ nguyên, không mất sự thật cũ hay kẹt cờ bật mà afterAll không biết để trả lại.
    const created = await prisma.$transaction(async (tx) => {
      if (fact) await tx.productEcoFact.delete({ where: { id: fact.id } });
      for (const key of FLAG_KEYS) {
        await tx.systemConfig.upsert({ where: { key }, update: { value: true }, create: { key, value: true, category: key.split('.')[0] } });
      }
      await tx.product.update({ where: { id: pick.id }, data: { ingredients: ECO_SWAP_INGREDIENTS } });
      return tx.productEcoFact.create({
        data: {
          productId: pick.id,
          variationId: null,
          kind: 'PLASTIC_AVOIDED',
          valueGrams: 1180,
          baselineText: 'so với 20 chai 500ml cùng loại',
          sourceUrl: ECO_SWAP_SRC,
          sourceNote: 'e2e eco-swap-pdp-db',
          status: 'APPROVED',
          approvedAt: new Date(),
        },
      });
    });
    return { slug: pick.slug, name: pick.name, productId: pick.id, factId: created.id, prior: { flags, ingredients: row.ingredients, fact } };
  } finally {
    await prisma.$disconnect();
  }
}

export async function restoreEcoSwapPdp(seed: EcoSwapPdp): Promise<void> {
  const prisma = client(seedDatabaseUrl());
  try {
    // Một giao dịch: lỗi ở bước nào thì cờ, sự thật và thành phần cùng giữ trạng thái gieo, không để DB tạm nửa trả nửa không.
    await prisma.$transaction(async (tx) => {
      for (const key of FLAG_KEYS) {
        const value = seed.prior.flags[key];
        if (value === undefined) await tx.systemConfig.deleteMany({ where: { key } });
        else await tx.systemConfig.update({ where: { key }, data: { value: value === null ? prismaModule().Prisma.JsonNull : value } });
      }
      await tx.productEcoFact.deleteMany({ where: { id: seed.factId } });
      if (seed.prior.fact) {
        const { id: _id, createdAt: _c, updatedAt: _u, ...data } = seed.prior.fact;
        await tx.productEcoFact.create({ data });
      }
      const ingredients = seed.prior.ingredients ?? prismaModule().Prisma.DbNull;
      await tx.product.update({ where: { id: seed.productId }, data: { ingredients } });
    });
  } finally {
    await prisma.$disconnect();
  }
}
