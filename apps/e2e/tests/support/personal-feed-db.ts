import path from 'path';
import { writableTempDb } from './waste-db';

/**
 * "Gợi ý theo món vừa xem" (cờ `home.personal_feed_enabled`) trên API thật + Postgres tạm: web-gate.sh với E2E_ZONES_ON=1 E2E_PERSONAL_FEED_ON=1.
 * Chạy SAU seedZonesOn (cần gian cho-deli và la-vie-est-belle) và TRƯỚC khi API khởi động (cấu hình được cache ở API). Chỉ ghi vào DB tạm.
 *
 * Một danh mục riêng `PF_CATEGORY` để kết quả không lẫn hàng của seed chung:
 * - `viewed`: món khách đã xem (hàng Tubu);
 * - `top`, `second`: hàng Tubu cùng danh mục, còn hàng, bán chạy giảm dần;
 * - `oos`: cùng danh mục, bán chạy nhất nhưng HẾT HÀNG, không được gợi ý;
 * - `food`: khu Thực phẩm (đang mở), cùng danh mục, chỉ lấp chỗ sau hàng Tubu vì khách chưa xem món khu này;
 * - `flower`: khu Hoa, cùng danh mục, bán chạy nhất; khu Hoa bị ĐÓNG ở đây nên không được lọt ra.
 * Số bán đặt ở `soldApp` (xếp hạng gợi ý), `soldApp30d` = 0 để món mẫu không lên kệ Bán chạy phía trên (kệ đó loại món khỏi lưới Gợi ý).
 */
export const PF_CATEGORY = 'e2e-pf-cat';
export const PF_SLUG = {
  viewed: 'e2e-pf-viewed',
  top: 'e2e-pf-top',
  second: 'e2e-pf-second',
  oos: 'e2e-pf-oos',
  food: 'e2e-pf-food',
  flower: 'e2e-pf-flower',
} as const;
export type PfKey = keyof typeof PF_SLUG;
/** Thứ tự API phải trả cho lịch sử [viewed]: hàng Tubu theo bán chạy, rồi khu Thực phẩm; không có viewed, oos, flower. */
export const PF_EXPECTED_PICKS = [PF_SLUG.top, PF_SLUG.second, PF_SLUG.food] as const;
export const PF_NEVER = [PF_SLUG.viewed, PF_SLUG.oos, PF_SLUG.flower] as const;
export const PF_NAME: Record<PfKey, string> = {
  viewed: 'Bình giữ nhiệt tre e2e',
  top: 'Ly tre gợi ý e2e',
  second: 'Ống hút tre gợi ý e2e',
  oos: 'Hộp tre hết hàng e2e',
  food: 'Rau sạch gợi ý e2e',
  flower: 'Bó hoa gợi ý e2e',
};

export async function seedPersonalFeedOn(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return false;
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const db = new PrismaClient({ datasources: { db: { url } } });
  const cfg = (key: string, value: unknown, category: string) => db.systemConfig.upsert({ where: { key }, update: { value }, create: { key, value, category } });
  try {
    const sf = async (slug: string) => db.storefront.findUnique({ where: { slug }, select: { id: true } });
    const [food, flower] = await Promise.all([sf('cho-deli'), sf('la-vie-est-belle')]);
    if (!food || !flower) {
      console.error('seedPersonalFeedOn: thiếu gian cho-deli / la-vie-est-belle, cần E2E_ZONES_ON=1');
      return false;
    }
    // Hàng của khu lấy đúng kiểu giao của món mẫu seedZonesOn dựng (giống đồng bộ thật).
    const zoneRow = await db.product.findFirst({ where: { storefrontId: food.id }, select: { fulfilment: true } });
    const zoneFulfilment = zoneRow?.fulfilment ?? 'TUBU';
    const rows: Record<PfKey, { sold: number; stock: number; price: number; storefrontId: string | null }> = {
      viewed: { sold: 0, stock: 20, price: 120_000, storefrontId: null },
      top: { sold: 500, stock: 20, price: 45_000, storefrontId: null },
      second: { sold: 300, stock: 20, price: 35_000, storefrontId: null },
      oos: { sold: 900, stock: 0, price: 150_000, storefrontId: null },
      food: { sold: 400, stock: 20, price: 30_000, storefrontId: food.id },
      flower: { sold: 999, stock: 20, price: 350_000, storefrontId: flower.id },
    };
    for (const [key, r] of Object.entries(rows) as [PfKey, (typeof rows)[PfKey]][]) {
      const id = `e2e-pf-p-${key}`;
      const data = {
        slug: PF_SLUG[key],
        name: PF_NAME[key],
        brand: 'Tubu',
        description: 'e2e gợi ý theo món vừa xem',
        basePrice: r.price,
        isActive: true,
        approvalStatus: 'APPROVED',
        fulfilment: r.storefrontId ? zoneFulfilment : 'TUBU',
        storefrontId: r.storefrontId,
        categoryIds: [PF_CATEGORY],
        soldApp: r.sold,
        soldApp30d: 0,
      };
      await db.product.upsert({ where: { id }, update: data, create: { id, ...data } });
      const v = { sku: `E2E-PF-${key.toUpperCase()}`, name: 'Mặc định', attributes: {}, retailPrice: r.price, stock: r.stock, isActive: true };
      await db.variation.upsert({ where: { id: `e2e-pf-v-${key}` }, update: v, create: { id: `e2e-pf-v-${key}`, productId: id, pancakeId: `e2e-pf-pk-${key}`, ...v } });
    }
    await cfg('home.personal_feed_enabled', true, 'home');
    // Khu Hoa đóng công khai (seedZonesOn bật nó): hàng của khu đóng không được lọt vào gợi ý.
    await cfg('zones.flower_enabled', false, 'zones');
    return true;
  } finally {
    await db.$disconnect();
  }
}

/** Món e2e nằm trong DB tạm chưa (spec dùng để báo "thiếu dữ liệu gieo" thay vì đỏ khó hiểu). */
export async function personalFeedSeeded(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return false;
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    return (await db.product.count({ where: { slug: { in: Object.values(PF_SLUG) } } })) === Object.keys(PF_SLUG).length;
  } finally {
    await db.$disconnect();
  }
}
