/**
 * Gian hàng thử nghiệm Thực phẩm (Chợ Deli HCM, D+1) và Hoa (La Vie Est Belle HCM, hoả tốc) kèm 1 đến 20 món giá bán lẻ B2C.
 *
 *   tsx scripts/storefront-pilot-seed.ts --zone=food  --items=/đường/dẫn/mon.json              # DRY-RUN (mặc định): in kế hoạch + checklist, KHÔNG đụng DB
 *   tsx scripts/storefront-pilot-seed.ts --zone=flower --items=mon.json --checklist             # chỉ in checklist
 *   tsx scripts/storefront-pilot-seed.ts --zone=food  --items=mon.json --apply --confirm-db=<nhãn DB>   # GHI (chỉ DB thử, khi chủ cho lệnh); món tạo ở trạng thái TẮT
 *   tsx scripts/storefront-pilot-seed.ts --zone=food  --items=mon.json --apply --activate --confirm-db=<nhãn DB>   # SAU khi cờ khu đã bật: kích hoạt món
 *
 * Tệp --items là mảng JSON [{ sku, name, description, retailPrice, stock, images:[https...] }]; xem scripts/storefront-pilot-items.example.json (dòng mẫu có
 * "example": true và bị chặn). Chỉ giá bán lẻ B2C: khoá giá sỉ/giá vốn bị từ chối. Gian hàng tạo ở chế độ KHÔNG công khai; script KHÔNG BAO GIỜ ghi cờ hay cấu hình
 * hệ thống (xem flagChecklist trong kế hoạch). DB đích đi qua cổng chung `db-target-guard` (host từ xa bị từ chối). KHÔNG chạy trên PROD khi chưa có lệnh của chủ.
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { applyPilotPlan } from '../src/modules/catalog/pilot/storefront-pilot-apply';
import { buildPilotPlan, pilotApplyBlockers, pilotChecklist, type PilotItemInput, type PilotZone } from '../src/modules/catalog/pilot/storefront-pilot-plan';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const zone = arg('zone');
  if (zone !== 'food' && zone !== 'flower') throw new Error('Thiếu --zone=food hoặc --zone=flower');
  if (has('checklist')) {
    console.log(pilotChecklist(zone));
    return;
  }
  const file = arg('items');
  if (!file) throw new Error('Thiếu --items=<tệp.json>');
  const items = JSON.parse(readFileSync(file, 'utf8')) as PilotItemInput[];
  if (!Array.isArray(items)) throw new Error('Tệp --items phải là mảng JSON');
  const plan = buildPilotPlan(zone as PilotZone, items);
  console.log(JSON.stringify(plan, null, 2));
  console.log(`\nKế hoạch: 1 gian hàng ${plan.storefront.slug} (KHÔNG công khai), ${plan.products.length} sản phẩm. Chưa ghi gì (dry-run).`);
  if (!has('apply')) {
    console.log('Thêm --apply --confirm-db=<nhãn DB> để ghi vào DB THỬ (chỉ khi chủ cho lệnh).');
    return;
  }
  const blockers = pilotApplyBlockers(items);
  if (blockers.length > 0) throw new Error(`Chưa ghi được (dry-run vẫn chạy):\n- ${blockers.join('\n- ')}`);
  const target = guardDbTarget(process.env.DATABASE_URL, { apply: true, confirmDb: arg('confirm-db'), allowRemote: has('allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(formatFingerprint(await dbFingerprint(prisma, 'storefronts'), 'storefronts'));
    const r = await applyPilotPlan(prisma, plan, { activate: has('activate') });
    console.log(has('activate') ? 'Món ĐƯỢC KÍCH HOẠT (isActive true).' : 'Món tạo/cập nhật ở trạng thái TẮT (chưa kích hoạt).');
    console.log(`Đã ghi: ${r.storefronts} gian hàng, ${r.products} sản phẩm, ${r.variations} biến thể. Cờ KHÔNG được đụng tới.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(e instanceof DbTargetError ? exitCodeFor(e) : 1);
});
