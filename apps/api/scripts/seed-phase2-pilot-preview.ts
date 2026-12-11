/**
 * Thử nghiệm nội bộ Phase 2: 10 món Thực phẩm Chợ Deli (D+1) + 10 món Hoa La Vie Est Belle (hoả tốc 2–4 giờ), chỉ giao TP.HCM cũ + TP. Thủ Đức.
 *
 *   tsx scripts/seed-phase2-pilot-preview.ts                                   # DRY-RUN (mặc định): in kế hoạch + luật khu giao, KHÔNG mở DB
 *   tsx scripts/seed-phase2-pilot-preview.ts --check-db                        # dry-run kèm đọc trạng thái cờ/phường loại trên DB (chỉ đọc)
 *   tsx scripts/seed-phase2-pilot-preview.ts --apply --images=anh.json --confirm-db=<nhãn DB>             # GHI món ở trạng thái TẮT (chỉ khi chủ cho lệnh)
 *   tsx scripts/seed-phase2-pilot-preview.ts --apply --activate --images=anh.json --confirm-db=<nhãn DB>  # kích hoạt cho người thử nghiệm nội bộ
 *   --zone=food | --zone=flower                                                # chỉ một mảng (mặc định cả hai)
 *
 * `--images` là JSON { "<SKU>": "https://..." }: còn ảnh giữ chỗ example.com thì --apply bị chặn. Chạy lại không nhân đôi (upsert theo slug/SKU).
 * Script KHÔNG BAO GIỜ ghi cấu hình hệ thống: `zones.food_enabled`, `zones.flower_enabled` đang bật thì dừng; sau khi ghi đọc lại và báo nếu chúng đổi.
 * DB đích đi qua cổng `db-target-guard` (host từ xa bị từ chối). KHÔNG chạy trên PROD khi chưa có lệnh của chủ.
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { PHASE2_DELIVERY_NOTE, PHASE2_SERVICE_AREA, runPhase2PreviewSeed, type Phase2Preflight } from '../src/modules/catalog/pilot/phase2-preview-seed';
import type { PilotZone } from '../src/modules/catalog/pilot/storefront-pilot-plan';
import { ZONE_HCM_EXCLUDED_WARDS_KEY } from '../src/modules/catalog/zone-storefronts';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => process.argv.includes(`--${name}`);

function printPolicy() {
  console.log('\n# Luật khu giao (cả hai mảng)');
  console.log(`- Chỉ giao: ${PHASE2_SERVICE_AREA.allowed.join(', ')}`);
  console.log(`- Không giao: ${PHASE2_SERVICE_AREA.excluded.join(', ')}`);
  console.log(`- Bình Dương cũ, Bà Rịa - Vũng Tàu cũ: chặn bằng mã phường trong "${ZONE_HCM_EXCLUDED_WARDS_KEY}" (nạp bằng scripts/hcm-excluded-wards.ts). Côn Đảo: luôn chặn trong code (HCM_ALWAYS_EXCLUDED_WARD_NAMES).`);
  console.log(`- Thực phẩm: ${PHASE2_DELIVERY_NOTE.food}`);
  console.log(`- Hoa: ${PHASE2_DELIVERY_NOTE.flower}`);
}

function printPreflight(p: Phase2Preflight) {
  console.log('\n# Trạng thái DB (chỉ đọc)');
  console.log(`- Phường loại: ${p.wards.validCodes} mã 84_VN79 hợp lệ${p.wards.invalidEntries.length ? `, ${p.wards.invalidEntries.length} mã sai: ${p.wards.invalidEntries.join(', ')}` : ''}; hcm_only ${p.wards.hcmOnly ? 'BẬT' : 'TẮT'}; luôn chặn trong code: ${p.wards.alwaysExcludedByCode.join(', ')}`);
  for (const b of p.blockers) console.log(`- CHẶN GHI: ${b}`);
  for (const b of p.activationBlockers) console.log(`- CHẶN KÍCH HOẠT: ${b}`);
  for (const n of p.notes) console.log(`- Lưu ý: ${n}`);
  if (p.blockers.length === 0) console.log('- Cờ công khai zones.food_enabled / zones.flower_enabled: TẮT (giữ nguyên).');
}

async function main() {
  const z = arg('zone');
  if (z && z !== 'food' && z !== 'flower') throw new Error('--zone chỉ nhận food hoặc flower');
  const zones: PilotZone[] = z === 'food' || z === 'flower' ? [z] : ['food', 'flower'];
  const imagesFile = arg('images');
  const images = imagesFile ? (JSON.parse(readFileSync(imagesFile, 'utf8')) as Record<string, string>) : {};
  const apply = has('apply');
  const needDb = apply || has('check-db');
  let prisma: PrismaClient | null = null;
  try {
    if (needDb) {
      const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: arg('confirm-db'), allowRemote: has('allow-remote') });
      prisma = new PrismaClient(guardedPrismaOptions(target));
      console.log(formatFingerprint(await dbFingerprint(prisma, 'products'), 'products'));
    }
    const r = await runPhase2PreviewSeed(prisma, { zones, apply, activate: has('activate'), images });
    for (const plan of r.plans) {
      console.log(`\n# ${plan.storefront.title}: gian hàng ${plan.storefront.slug} (KHÔNG công khai), ${plan.products.length} món`);
      for (const p of plan.products) console.log(`- ${p.variations[0]!.sku}  ${p.slug}  ${p.basePrice.toLocaleString('vi-VN')}đ  tồn ${p.variations[0]!.stock}`);
    }
    printPolicy();
    if (r.preflight) printPreflight(r.preflight);
    if (!apply) {
      console.log('\nDRY-RUN: chưa ghi gì. Thêm --apply --images=<tệp> --confirm-db=<nhãn DB> để ghi món TẮT (chỉ khi chủ cho lệnh).');
      return;
    }
    for (const w of r.written) console.log(`Đã ghi ${w.products} món ${w.zone} (${w.activated ? 'ĐÃ kích hoạt cho thử nghiệm nội bộ' : 'trạng thái TẮT'}).`);
    console.log('Cờ công khai zones.food_enabled / zones.flower_enabled: không đụng tới, vẫn TẮT.');
  } finally {
    await prisma?.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(e instanceof DbTargetError ? exitCodeFor(e) : 1);
});
