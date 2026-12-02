/**
 * Dựng bộ khuyến mãi mùa 12.12 và Tết 2027, mọi thứ TẮT sẵn: 2 mã 12.12 (TUBU1212, XANH1212) và 3 combo Tết (An Khang, Sum Vầy, Đủ Đầy).
 * Mặc định chỉ in kế hoạch (DRY-RUN), không ghi gì.
 *
 *   pnpm --filter @tubutree/api campaign:1212-tet
 *   pnpm --filter @tubutree/api campaign:1212-tet -- --apply --confirm-db=<host:port/db> [--actor=<id ADMIN>]
 *
 * Chạy lại an toàn: mã đã có (theo code) và combo đã có (theo đúng tên) để nguyên, kể cả khi admin đã sửa hay bật. Không đụng 3 mã demo
 * FREESHIP, WELCOME30, XANH10. Combo đi qua đúng luật của trang quản trị (`BundlesAdminService.create`). Ghi PROD phải có lệnh của chủ.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { BundlesAdminService } from '../src/modules/bundles/bundles-admin.service';
import { CAMPAIGN_1212_COUPONS, TET_COMBOS, TET_COMBO_BASE_SLUGS, TET_COMBO_END, planCombos, planCoupons } from '../src/modules/bundles/campaign-1212-tet';
import { MINIAPP_RESTRICTED_PRODUCT_WHERE, RESTRICTION_FACTS_SELECT } from '../src/modules/catalog/miniapp-restricted';
import { normalizeCouponCode } from '../src/modules/coupons/coupons.service';
import { SystemConfigService } from '../src/modules/system-config/system-config.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const prisma = new PrismaClient();

function target(): string {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  } catch {
    return '(không đọc được DATABASE_URL)';
  }
}

const vnd = (n: number): string => `${n.toLocaleString('vi-VN')}đ`;
const vnTime = (d: Date): string => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });

async function main() {
  const apply = process.argv.includes('--apply');
  const db = target();
  console.log(`\n=== BỘ KHUYẾN MÃI 12.12 + TẾT ${apply ? '(APPLY — sẽ ghi DB, mọi thứ TẮT sẵn)' : '(DRY-RUN — chỉ xem)'} ===`);
  console.log(`DB đích: ${db}\n`);
  const confirmed = process.argv.find((a) => a.startsWith('--confirm-db='))?.slice('--confirm-db='.length);
  if (apply && confirmed !== db) {
    console.error(`Kiểm lại đúng DB đích rồi chạy lại với --confirm-db=${db}`);
    process.exitCode = 2;
    return;
  }
  const actorId = process.argv.find((a) => a.startsWith('--actor='))?.slice('--actor='.length);
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN', ...(actorId ? { id: actorId } : {}) }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!admin) {
    console.error(actorId ? `Không có tài khoản ADMIN id ${actorId}.` : 'DB chưa có tài khoản ADMIN nào để ghi là người tạo.');
    process.exitCode = 2;
    return;
  }

  const codes = CAMPAIGN_1212_COUPONS.map((c) => normalizeCouponCode(c.code));
  const existingCodes = new Set((await prisma.coupon.findMany({ where: { code: { in: codes } }, select: { code: true } })).map((c) => c.code));
  const couponPlans = planCoupons(CAMPAIGN_1212_COUPONS, existingCodes);
  const existingTitles = new Set((await prisma.bundle.findMany({ where: { title: { in: TET_COMBOS.map((c) => c.title) } }, select: { title: true } })).map((b) => b.title));
  const candidates = await prisma.product.findMany({
    where: { AND: [{ OR: TET_COMBO_BASE_SLUGS.map((b) => ({ slug: { startsWith: b } })) }, { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE }] },
    select: {
      id: true,
      name: true,
      isActive: true,
      approvalStatus: true,
      storefrontId: true,
      ...RESTRICTION_FACTS_SELECT,
      variations: { where: { isActive: true }, select: { retailPrice: true, salePrice: true, stock: true } },
    },
  });
  const comboPlans = planCombos(TET_COMBOS, candidates, existingTitles);

  console.log('Mã 12.12:');
  for (const p of couponPlans) {
    const t = p.template;
    const money = t.type === 'AMOUNT' ? `giảm ${vnd(t.value)}` : `giảm ${t.value}%, tối đa ${vnd(t.maxDiscount ?? 0)}`;
    const terms = `${money}, đơn từ ${vnd(t.minOrder)}, ${t.usageLimit} lượt, ${t.perUserLimit} lượt/khách, ${vnTime(t.startAt)} → ${vnTime(t.endAt)}`;
    const state = p.status === 'exists' ? 'đã có, để nguyên' : p.status === 'expired' ? `đã hết hạn, bỏ qua (${terms})` : `SẼ TẠO (tắt) — ${terms}`;
    console.log(`• ${p.code}: ${state}`);
  }
  console.log(`\nCombo Tết (hết hạn ${vnTime(TET_COMBO_END)}):`);
  for (const p of comboPlans) {
    if (p.status === 'exists') console.log(`• ${p.title}: đã có, để nguyên`);
    else if (p.status === 'skip') console.log(`• ${p.title}: BỎ QUA — chưa có món bán được: ${p.missing.join('; ')}`);
    else console.log(`• ${p.title}: SẼ TẠO (tắt), giảm ${p.pct}% mỗi món — ${p.picked.map((x) => x.name).join(', ')}`);
  }
  if (!apply) {
    console.log('\nDRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=<DB> để tạo.');
    return;
  }

  for (const p of couponPlans) {
    if (p.status !== 'create') continue;
    const t = p.template;
    try {
      await prisma.coupon.create({
        data: {
          code: p.code,
          type: t.type,
          value: t.value,
          minOrder: t.minOrder,
          maxDiscount: t.maxDiscount,
          startAt: t.startAt,
          endAt: t.endAt,
          usageLimit: t.usageLimit,
          perUserLimit: t.perUserLimit,
          scope: 'PUBLIC',
          isActive: false,
          listed: false,
          title: t.title,
          createdById: admin.id,
          updatedById: admin.id,
        },
      });
      console.log(`✓ Đã tạo mã ${p.code} (đang tắt)`);
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      console.log(`• Mã ${p.code} vừa được tạo ở nơi khác, để nguyên`);
    }
  }

  const bundles = new BundlesAdminService(prisma as unknown as PrismaService, new SystemConfigService(prisma as unknown as PrismaService));
  for (const p of comboPlans) {
    if (p.status !== 'create') continue;
    if (await prisma.bundle.findFirst({ where: { title: p.title }, select: { id: true } })) {
      console.log(`• ${p.title} vừa được tạo ở nơi khác, để nguyên`);
      continue;
    }
    try {
      const created = await bundles.create(
        {
          kind: 'BUNDLE_PCT',
          title: p.title,
          pct: p.pct,
          startAt: new Date().toISOString(),
          endAt: TET_COMBO_END.toISOString(),
          isActive: false,
          sortOrder: p.sortOrder,
          items: p.picked.map((x) => ({ productId: x.id })),
        },
        { id: admin.id, staff: false },
      );
      console.log(`✓ Đã tạo ${p.title} (đang tắt), id ${created.id}`);
    } catch (err) {
      process.exitCode = 1;
      console.log(`✗ ${p.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log('\nXong. Mở Quản trị → Voucher và Combo để xem lại rồi bật.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
