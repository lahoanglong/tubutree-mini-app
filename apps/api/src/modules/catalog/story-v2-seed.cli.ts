/**
 * Seed NHÁP câu chuyện v2 + số liệu xanh trống cho SKU chủ lực (mặc định 10 SKU Fuwa3e bán chạy nhất). Chạy từ apps/api:
 *   pnpm exec tsx src/modules/catalog/story-v2-seed.cli.ts                       # DRY-RUN (mặc định): in kế hoạch, KHÔNG ghi DB
 *   pnpm exec tsx src/modules/catalog/story-v2-seed.cli.ts --apply               # GHI nháp
 *   thêm --limit=N, --brand=Tên, --slugs=a,b (ép đúng danh sách)
 * Idempotent: bỏ SKU đã có storyConfig, bỏ loại số liệu đã có dòng. Không bật cờ product_story.v2_enabled, không duyệt số liệu: story `enabled:false`,
 * số liệu DRAFT không nguồn. Chạy với DATABASE_URL nào thì ghi vào DB đó (script in tên DB đích). Cache API không được làm tươi.
 */
import { PrismaClient } from '@prisma/client';
import { applySeed, parseSeedArgs, pickFlagship, planSeed, renderSeedTable, type SeedProduct, type SeedStore } from './story-v2-seed.core';

function target(): string {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  } catch {
    return '(không đọc được DATABASE_URL)';
  }
}

async function loadCandidates(prisma: PrismaClient, brand: string): Promise<SeedProduct[]> {
  const rows = await prisma.product.findMany({
    where: { storefrontId: null, isActive: true, approvalStatus: 'APPROVED', brand: { equals: brand, mode: 'insensitive' } },
    orderBy: [{ slug: 'asc' }],
    select: {
      id: true, slug: true, name: true, brand: true, isCombo: true, storyConfig: true, soldApp30d: true, soldApp: true, soldExternal: true,
      variations: { where: { isActive: true }, select: { id: true, name: true }, orderBy: { sku: 'asc' } },
      ecoFacts: { select: { kind: true } },
    },
  });
  const brandRow = await prisma.brand.findFirst({ where: { name: { equals: brand, mode: 'insensitive' } }, select: { story: true, origin: true } });
  const brandHasText = !!brandRow && [brandRow.story, brandRow.origin].some((t) => typeof t === 'string' && t.trim() !== '');
  return rows.map((r) => ({
    id: r.id, slug: r.slug, name: r.name, brand: r.brand, isCombo: r.isCombo, storyConfig: r.storyConfig,
    sold: r.soldApp30d + r.soldApp + r.soldExternal,
    variations: r.variations, brandHasText, existingKinds: r.ecoFacts.map((e) => e.kind),
  }));
}

async function main(): Promise<void> {
  const args = parseSeedArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(args.error);
    process.exitCode = 2;
    return;
  }
  const { apply, limit, brand, slugs } = args.value;
  const prisma = new PrismaClient();
  try {
    console.log(`\n=== SEED NHÁP CÂU CHUYỆN v2 ${apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'} ===`);
    console.log(`DB đích: ${target()}  |  nhãn: ${brand}  |  tối đa ${slugs ? slugs.length : limit} SKU\n`);
    const picked = pickFlagship(await loadCandidates(prisma, brand), limit, slugs);
    if (picked.length === 0) {
      console.log('Không có SKU nào hợp lệ (đang bán, đã duyệt, chưa có storyConfig).');
      return;
    }
    const plans = picked.map(planSeed);
    console.log(renderSeedTable(plans));
    const written = await applySeed(prisma as unknown as SeedStore, plans, { apply });
    const n = (r: string) => written.filter((w) => w.result === r).length;
    if (apply) {
      console.log(`\nĐã ghi ${n('APPLIED')} SP, ${written.reduce((s, w) => s + w.ecoCreated, 0)} dòng số liệu nháp. Bỏ qua ${n('SKIPPED_CHANGED')} (vừa bị sửa xen giữa, chạy lại), bị chặn ${n('BLOCKED')}.`);
      if (n('SKIPPED_CHANGED') > 0) process.exitCode = 1;
    } else {
      console.log(`\n⚠️  DRY-RUN: chưa ghi gì (${plans.length} SKU, ${plans.reduce((s, p) => s + p.ecoDrafts.length, 0)} dòng số liệu nháp). Chạy lại với --apply để ghi.`);
    }
    console.log('\nBước tiếp (người làm): điền link nguồn + ghi chú + chữ hiển thị cho từng dòng ở /admin/su-that-xanh rồi duyệt; bật cờ product_story.v2_enabled; mở từng câu chuyện và đặt enabled=true (API chỉ nhận khi mọi số liệu đã duyệt).');
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
