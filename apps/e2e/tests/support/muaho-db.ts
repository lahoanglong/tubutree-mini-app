import path from 'path';
import { writableTempDb } from './waste-db';
import feed from './muaho-feed.fixture.json';

/**
 * Hàng Mua hộ trong gian `cho-deli` cho muaho-zone.web.spec.ts: chạy ĐÚNG dịch vụ đồng bộ Mua hộ (kế hoạch + ghi) trên DB tạm, với feed mẫu cắt từ
 * `GET /api/public/b2c-catalog?branch=HCM` của ERP ngày 20/12 (5 món Mua hộ, 1 bia, 1 dòng hàng thường). Cần `seedZonesOn` chạy trước (gian
 * `cho-deli` + `food.chodeli_storefront_id`). Chỉ khi `E2E_MUAHO_ON=1` và chỉ ghi DB tạm.
 */
export const MUAHO_E2E_FEED = feed;
export const MUAHO_E2E_STOCK = 20;
export const MUAHO_E2E_SLUG = (erpId: string) => `cdl-mh-${erpId.toLowerCase()}`;

export async function seedMuaHoOn(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return false;
  const api = path.resolve(__dirname, '../../../api');
  const { PrismaClient } = require(path.join(api, 'node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const { ChodeliMuaHoSyncService } = require(path.join(api, 'src/modules/integrations/chodeli/chodeli-muaho-sync.service'));
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const cfg = (key: string, value: unknown) => prisma.systemConfig.upsert({ where: { key }, update: { value }, create: { key, value, category: 'food' } });
  try {
    await cfg('food.sync.enabled', true);
    await cfg('food.muaho.enabled', true);
    await cfg('food.chodeli.default_stock', MUAHO_E2E_STOCK);
    const reader = { get: async <T>(key: string, fallback?: T): Promise<T> => ((await prisma.systemConfig.findUnique({ where: { key } }))?.value ?? fallback) as T };
    const client = { fetchB2cCatalog: async () => structuredClone(feed) };
    const s = await new ChodeliMuaHoSyncService(prisma, reader, client, () => true).run({ apply: true, branchCode: 'HCM' });
    return s.written.created === 5;
  } finally {
    await prisma.$disconnect();
  }
}
