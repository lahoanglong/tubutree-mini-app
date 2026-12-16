/**
 * Suy ra danh sách MÃ phường loại khỏi khu giao TP.HCM cũ (Bình Dương cũ, Bà Rịa-Vũng Tàu cũ) từ danh mục địa giới Pancake, rồi xuất hai tệp để công cụ nạp `hcm-excluded-wards.ts` dùng.
 * GIẢ ĐỊNH CHƯA KIỂM trên API thật (máy này không có khoá Pancake): GET /geo/communes?province_id=<id tỉnh CŨ> trả phường cũ kèm `new_id` là mã phường mới (cột `new_id` có trong PancakeCommuneDTO). Nếu API trả khác (thiếu new_id),
 * script báo `unmapped` và KHÔNG ghi danh sách: người vận hành xem bao-cao.txt trước.
 * CHỈ ĐỌC từ Pancake (GET /geo/provinces, /geo/communes): không đụng DB, không ghi cấu hình. Cần PANCAKE_API_KEY, PANCAKE_SHOP_ID, PANCAKE_BASE_URL trong môi trường (người vận hành chạy, không tự chạy trên PROD).
 *
 *   tsx scripts/hcm-wards-derive.ts --out-dir=/tmp/hcm-wards [--allow-conflicts]
 *
 * Xuất: phuong-loai.json (mảng mã, đưa thẳng vào `hcm-excluded-wards.ts --file=`), danh-muc.json (mọi phường mới của mã tỉnh 79: { code, name }, đưa vào `--catalog=`), bao-cao.txt (từng mã kèm
 * tên phường cũ, tỉnh cũ, phần mơ hồ và phần thiếu ánh xạ). Có lý do chặn (thiếu tỉnh cũ, phường mới gộp từ cả hai phía, phường cũ thiếu new_id...) thì thoát mã 3 và KHÔNG ghi phuong-loai.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PancakeClient } from '../src/modules/integrations/pancake/pancake.client';
import { deriveBlockers, deriveExcludedWards, hcmNewProvinceId, oldProvinceKey, type GeoCommune } from '../src/modules/catalog/pilot/hcm-wards-derive';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const outDir = arg('out-dir');
  if (!outDir) throw new Error('Thiếu --out-dir=<thư mục>');
  const env = { get: (k: string) => process.env[k] } as never;
  const client = new PancakeClient(env);
  const provinces = await client.fetchProvinces();
  const wanted = provinces.filter((p) => oldProvinceKey(p.name) !== null);
  console.log(`Tỉnh cũ cần đọc: ${wanted.map((p) => `${p.name} (${p.id})`).join('; ') || 'KHÔNG TÌM THẤY'}`);
  const communesByOldProvince: Record<string, GeoCommune[]> = {};
  for (const p of wanted) {
    // Truyền id tỉnh CŨ (không phải new_id) để nhận phường cũ kèm new_id (mã phường mới).
    communesByOldProvince[p.id] = await client.fetchCommunes(p.id);
  }
  const result = deriveExcludedWards({ provinces, communesByOldProvince });
  const blockers = deriveBlockers(result, { allowConflicts: has('allow-conflicts') });
  // Mã tỉnh TP.HCM mới lấy từ new_id của tỉnh cũ tên TP.HCM; thiếu thì dự phòng 84_VN129 (kiểm API thật 16/12). 84_VN79 cũ trả 0 phường.
  const newProvinceId = hcmNewProvinceId(provinces) ?? '84_VN129';
  const catalog = (await client.fetchCommunes(newProvinceId)).map((x) => ({ code: x.id, name: x.name }));
  console.log(`Danh mục phường mới: tỉnh ${newProvinceId}, ${catalog.length} phường/xã.`);
  if (catalog.length === 0) throw new Error(`Danh mục phường của ${newProvinceId} rỗng: dừng, không ghi gì.`);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'danh-muc.json'), JSON.stringify(catalog, null, 2));
  const report = [
    `Số phường cũ đọc được: ${JSON.stringify(result.counts)}`,
    `Mã phường mới cần loại: ${result.excluded.length}`,
    ...result.excluded.map((e) => `  ${e.code}  ${e.from}  ${e.name}`),
    `Phần mơ hồ (gộp từ cả hai phía): ${result.conflicts.length}`,
    ...result.conflicts.map((x) => `  ${x.code}  HCM cũ: ${x.hcmOld.join(' + ')}  |  khác: ${x.otherOld.join(' + ')}`),
    `Phường cũ thiếu ánh xạ: ${result.unmapped.length}`,
    ...result.unmapped.map((u) => `  ${u.from}  ${u.name}`),
    blockers.length ? `LÝ DO CHẶN:\n  - ${blockers.join('\n  - ')}` : 'Không có lý do chặn.',
  ].join('\n');
  writeFileSync(join(outDir, 'bao-cao.txt'), report);
  console.log(report);
  if (blockers.length > 0) {
    console.error('Không ghi phuong-loai.json (còn lý do chặn).');
    process.exitCode = 3;
    return;
  }
  writeFileSync(join(outDir, 'phuong-loai.json'), JSON.stringify(result.excluded.map((e) => e.code), null, 2));
  console.log(`Đã ghi ${join(outDir, 'phuong-loai.json')} và danh-muc.json. Bước kế: hcm-excluded-wards.ts --file=... --catalog=... (dry-run), người duyệt đọc rồi mới --apply.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
