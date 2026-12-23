// Bài Cẩm nang mẫu "5 điểm mua nông sản Đà Lạt" cho máy dev. TOÀN BỘ LÀ DỮ LIỆU GIẢ: tên, khu vực, ghi chú, giờ mở cửa đều bịa, không phải địa điểm thật.
// Tạo:  cd apps/api && DATABASE_URL=<DB dev> npx tsx scripts/dev-sample-places.ts --apply --confirm-db=<nhãn DB>
// Gỡ:   thêm --remove. Thiếu --apply thì chỉ in DB đích. Chỉ nhận DB trên máy này; muốn thấy trên web phải bật cờ articles.places_enabled.
import { PrismaClient } from '@prisma/client';
import { exitCodeFor, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';

const PREFIX = 'gia-lap-';
const ARTICLE_SLUG = `${PREFIX}5-diem-mua-nong-san-da-lat`;
const DAY_MS = 86_400_000;

/** `checkedDaysAgo` lớn hơn 90 thì địa điểm quá hạn kiểm. */
const PLACES = [
  { slug: 'cho-nong-san-a', name: 'Chợ nông sản A (giả)', area: 'Khu mẫu 1, Đà Lạt', kind: 'Chợ', note: 'Dữ liệu giả. Rau lá bày từ sáng sớm, nên đi trước 8 giờ.', openingHours: '5:00 đến 17:00 mỗi ngày', checkedDaysAgo: 3 },
  { slug: 'vuon-dau-b', name: 'Vườn dâu B (giả)', area: 'Khu mẫu 2, Đà Lạt', kind: 'Vườn bán tại chỗ', note: 'Dữ liệu giả. Khách tự hái rồi cân, mang theo hộp cứng để dâu không dập.', openingHours: '7:00 đến 16:30, nghỉ thứ Hai', checkedDaysAgo: 10 },
  { slug: 'cua-hang-mut-c', name: 'Cửa hàng mứt C (giả)', area: 'Khu mẫu 3, Đà Lạt', kind: 'Cửa hàng', note: 'Dữ liệu giả. Có hàng đóng gói sẵn để gửi xe về nhà.', openingHours: '8:00 đến 21:00 mỗi ngày', checkedDaysAgo: 20 },
  { slug: 'quay-ca-phe-d', name: 'Quầy cà phê D (giả)', area: 'Khu mẫu 4, Đà Lạt', kind: 'Quầy rang xay', note: 'Dữ liệu giả. Xay theo cách pha, hỏi ngày rang trước khi mua.', openingHours: null, checkedDaysAgo: 45 },
  { slug: 'hop-tac-xa-e', name: 'Hợp tác xã E (giả)', area: 'Khu mẫu 5, Đà Lạt', kind: 'Hợp tác xã', note: 'Dữ liệu giả. Bán theo thùng, gọi trước nếu mua ít.', openingHours: '7:30 đến 11:30, thứ Hai đến thứ Sáu', checkedDaysAgo: 120 },
].map((p) => ({ ...p, slug: `${PREFIX}${p.slug}` }));

const BODY = [
  '<p>Bài mẫu trên máy dev. Mọi địa điểm dưới đây là dữ liệu giả, chỉ để xem cách hiển thị.</p>',
  '<h2>Mua rau và trái cây</h2>',
  ...PLACES.slice(0, 2).map((p) => `<p>{{place:${p.slug}}}</p>`),
  '<h2>Mua quà mang về</h2>',
  ...PLACES.slice(2).map((p) => `<p>{{place:${p.slug}}}</p>`),
  '<p>Kết bài mẫu.</p>',
].join('');

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: argv.find((a) => a.startsWith('--confirm-db='))?.slice('--confirm-db='.length) });
  console.log(`DB đích: ${target.label}`);
  if (!apply) return console.log(`Chưa ghi gì. Ghi thật: thêm --apply --confirm-db=${target.label}`);

  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    if (argv.includes('--remove')) {
      const [a, p] = await prisma.$transaction([prisma.article.deleteMany({ where: { slug: ARTICLE_SLUG } }), prisma.place.deleteMany({ where: { slug: { in: PLACES.map((x) => x.slug) } } })]);
      return console.log(`Đã gỡ ${a.count} bài mẫu và ${p.count} địa điểm giả.`);
    }
    const now = Date.now();
    for (const { checkedDaysAgo, slug, ...text } of PLACES) {
      const checkedAt = new Date(now - checkedDaysAgo * DAY_MS);
      const data = { ...text, checkedAt, expiresAt: new Date(checkedAt.getTime() + 90 * DAY_MS), deletedAt: null };
      await prisma.place.upsert({ where: { slug }, create: { slug, ...data }, update: data });
    }
    const article = {
      title: '[Dữ liệu giả] 5 điểm mua nông sản Đà Lạt',
      description: 'Bài mẫu trên máy dev, mọi địa điểm là dữ liệu giả.',
      bodyHtml: BODY,
      status: 'PUBLISHED' as const,
      publishedAt: new Date(now),
    };
    await prisma.article.upsert({ where: { slug: ARTICLE_SLUG }, create: { slug: ARTICLE_SLUG, ...article }, update: article });
    console.log(`Đã tạo ${PLACES.length} địa điểm giả và bài /cam-nang/${ARTICLE_SLUG}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(exitCodeFor(e));
});
