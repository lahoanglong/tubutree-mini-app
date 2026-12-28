import path from 'path';
import { writableTempDb } from './waste-db';

/**
 * Trang Tết `/tet` trên API thật: bật cờ, đặt hạn đặt hàng, gieo 4 combo và 5 bài Tết vào DB tạm TRƯỚC khi web-gate.sh khởi động API và dựng web.
 * Chỉ chạy khi `E2E_TET_ON=1`; chỉ ghi vào DB tạm (`writableTempDb`). Mốc đếm ngược KHÔNG đặt ở đây: phải ra đúng mặc định trong mã và bản nạp.
 */
const DAY = 86_400_000;

/** Ngày hạn đặt "YYYY-MM-DD" (giờ Việt Nam): 20 ngày sau lúc gieo, không quá giao thừa (API bỏ ngày sau đó). */
export const tetOrderByDay = (now = Date.now()): string => {
  const day = new Date(now + 7 * 3_600_000 + 20 * DAY).toISOString().slice(0, 10);
  return day < '2027-02-05' ? day : '2027-02-05';
};

/** Ba tên đầu đúng tên combo Tết thật (bài Cẩm nang chỉ dẫn tới các tên này); combo cuối là đồ uống để có lựa chọn người nhận. */
export const TET_E2E_COMBOS = [
  { id: 'e2e-tet-an-khang', title: 'Combo Tết An Khang', pct: 10, products: ['p-fuwa-floor', 'p-fuwa-dishwash'] },
  { id: 'e2e-tet-sum-vay', title: 'Combo Tết Sum Vầy', pct: 5, products: ['p-fuwa-laundry', 'p-fuwa-handwash'] },
  { id: 'e2e-tet-du-day', title: 'Combo Tết Đủ Đầy', pct: 10, products: ['p-fuwa-floor', 'p-fuwa-laundry', 'p-fuwa-bottle'] },
  { id: 'e2e-tet-nham-nhi', title: 'Combo Nhâm Nhi Ngày Tết', pct: 10, products: ['p-leplateau-arabica', 'p-bhnong-honey', 'p-bhnong-tea'] },
] as const;

export const TET_E2E_ARTICLES = [
  { slug: 'qua-tet-ca-phe', title: 'Quà Tết cà phê: chọn loại nào cho hợp người nhận' },
  { slug: 'qua-tet-cho-bo-me', title: 'Quà Tết cho bố mẹ: món thiết thực dùng được hằng ngày' },
  { slug: 'giat-chan-man-cuoi-nam', title: 'Giặt chăn màn cuối năm: thứ tự làm cho kịp Tết' },
  { slug: 'don-nha-don-tet-lich-don-tung-phong', title: 'Dọn nhà đón Tết: lịch dọn từng phòng' },
  { slug: 'cach-lau-ban-tho-ngay-tet', title: 'Cách lau bàn thờ ngày Tết' },
] as const;

export async function seedTetOn(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return false;
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    for (const [key, value] of [['campaign.tet_landing_enabled', true], ['campaign.tet_landing_order_by', tetOrderByDay()], ['theme.seasonal', 'tet']] as const) {
      await prisma.systemConfig.upsert({ where: { key }, update: { value }, create: { key, value, category: 'campaign' } });
    }
    for (const [i, c] of TET_E2E_COMBOS.entries()) {
      const live = { title: c.title, pct: c.pct, isActive: true, startAt: new Date(Date.now() - DAY), endAt: new Date(Date.now() + 40 * DAY), sortOrder: i };
      await prisma.bundle.upsert({
        where: { id: c.id },
        update: live,
        create: { id: c.id, kind: 'BUNDLE_PCT', ...live, items: { create: c.products.map((productId, sortOrder) => ({ productId, sortOrder })) } },
      });
    }
    for (const [i, a] of TET_E2E_ARTICLES.entries()) {
      const row = { title: a.title, description: `${a.title}: gợi ý ngắn gọn từ Tubu Tree.`, bodyHtml: '<p>Chuẩn bị sớm để Tết thảnh thơi.</p>', status: 'PUBLISHED', publishedAt: new Date(Date.now() - (i + 1) * DAY) };
      await prisma.article.upsert({ where: { slug: a.slug }, update: row, create: { slug: a.slug, ...row } });
    }
  } finally {
    await prisma.$disconnect();
  }
  return true;
}
