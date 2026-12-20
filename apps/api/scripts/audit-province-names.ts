/**
 * Đếm địa chỉ, đơn và điểm nhận rác có thể mang tên tỉnh sai do bản Mini cũ tra tên chỉ theo mã (mã chung nhiều tỉnh cũ: bản cũ luôn ghi
 * tên đứng đầu nhóm, vd khách Hồ Chí Minh lưu thành "Bà Rịa-Vũng Tàu", Bắc Ninh thành "Bắc Giang"). CHỈ ĐỌC, CHỈ ĐẾM: Postgres gộp số
 * theo (mã tỉnh, tên tỉnh, mã phường), script chỉ in mã tỉnh, tên tỉnh và số đếm. Không đọc tên, SĐT, đường của khách; không ghi gì.
 *
 *   tsx scripts/audit-province-names.ts --provinces=/tmp/provinces.json            # DB máy này, in tóm tắt
 *   tsx scripts/audit-province-names.ts --provinces=/tmp/provinces.json --json     # in JSON
 *
 * --provinces: danh mục tỉnh đúng thứ tự Pancake trả (mảng { code, name }), lấy từ GET /geo/provinces của API (công khai, không có dữ
 * liệu khách). Thứ tự quan trọng: tên đứng đầu mỗi nhóm cùng mã là tên bản Mini cũ ghi.
 * Nhóm có Hồ Chí Minh: nếu cấu hình `zones.hcm_excluded_wards` có mã phường cùng mã tỉnh, dòng mang tên đầu nhóm được chia theo phường
 * (phường ngoài danh sách loại = phường TP.HCM cũ, tên lưu gần chắc sai). Không có thì không chia.
 *
 * DB đích đi qua cổng chung `db-target-guard`: DB không phải máy này bị từ chối. KHÔNG chạy trên PROD khi chưa có lệnh rõ của chủ
 * (khi chủ cho: coordinator thêm --allow-remote).
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, exitCodeFor, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { auditProvinceNames, type ProvinceCountRow, type ProvinceNameAudit, type ProvinceOption } from '../src/common/province-name-audit';
import { ZONE_HCM_EXCLUDED_WARDS_KEY, normalizeWardCode } from '../src/modules/catalog/zone-storefronts';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => process.argv.includes(`--${name}`);

function readProvinces(file: string): ProvinceOption[] {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('--provinces phải là mảng { code, name } không rỗng');
  return raw.map((p, i) => {
    const o = p as { code?: unknown; name?: unknown };
    if (typeof o.code !== 'string' || typeof o.name !== 'string') throw new Error(`--provinces dòng ${i}: thiếu code/name`);
    return { code: o.code, name: o.name };
  });
}

type CountSql = { code: string | null; name: string | null; ward: string | null; n: bigint };
const toRows = (rows: CountSql[]): ProvinceCountRow[] =>
  rows.map((r) => ({ code: r.code ?? '', name: (r.name ?? '').trim(), wardCode: r.ward, count: Number(r.n) }));

function summary(label: string, a: ProvinceNameAudit): string[] {
  const out = [`== ${label}: ${a.atRisk} dòng mang tên đầu nhóm (có thể sai)` + (a.likelyWrongHcm === null ? '' : `, ${a.likelyWrongHcm} gần chắc sai (phường TP.HCM cũ)`) + `; ${a.unknownCode} dòng mã tỉnh lạ/rỗng`];
  for (const g of a.groups) {
    out.push(`  ${g.code} (${g.total} dòng):`);
    for (const n of g.names) out.push(`    ${n.first ? '* ' : '  '}${n.name || '(trống)'}: ${n.count}${n.inList ? '' : ' (tên không có trong danh mục)'}`);
    if (g.hcmSplit) out.push(`    tên đầu nhóm chia theo phường: phường TP.HCM cũ ${g.hcmSplit.oldHcmWard}, phường tỉnh khác ${g.hcmSplit.otherWard}, không có phường ${g.hcmSplit.noWard}`);
  }
  return out;
}

async function main() {
  const file = arg('provinces');
  if (!file) throw new Error('Thiếu --provinces=<tệp JSON danh mục tỉnh>');
  const provinces = readProvinces(file);
  const target = guardDbTarget(process.env.DATABASE_URL, { apply: false, allowRemote: has('allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    const cfg = await prisma.systemConfig.findUnique({ where: { key: ZONE_HCM_EXCLUDED_WARDS_KEY }, select: { value: true } });
    const wards = Array.isArray(cfg?.value) ? cfg.value.map(normalizeWardCode).filter((w): w is string => w !== null) : [];
    const excludedWards = wards.length > 0 ? new Set(wards) : undefined;
    const opts = { provinces, excludedWards };

    const addresses = await prisma.$queryRaw<CountSql[]>`
      SELECT "provinceCode" AS code, province AS name, "wardCode" AS ward, COUNT(*) AS n FROM addresses GROUP BY 1, 2, 3`;
    const orders = await prisma.$queryRaw<(CountSql & { platform: string | null })[]>`
      SELECT "shippingAddress"->>'provinceCode' AS code, "shippingAddress"->>'province' AS name, "shippingAddress"->>'wardCode' AS ward,
             platform, COUNT(*) AS n
      FROM orders GROUP BY 1, 2, 3, 4`;
    const points = await prisma.$queryRaw<CountSql[]>`
      SELECT "provinceCode" AS code, "provinceName" AS name, "communeCode" AS ward, COUNT(*) AS n FROM waste_points GROUP BY 1, 2, 3`;

    const byPlatform = (p: string | null) => toRows(orders.filter((o) => o.platform === p));
    const report = {
      db: target.label,
      excludedWards: wards.length,
      addresses: auditProvinceNames(toRows(addresses), opts),
      orders: auditProvinceNames(toRows(orders), opts),
      ordersMiniapp: auditProvinceNames(byPlatform('miniapp'), opts),
      ordersWeb: auditProvinceNames(byPlatform('web'), opts),
      ordersNoPlatform: auditProvinceNames(byPlatform(null), opts),
      ordersOtherPlatform: auditProvinceNames(toRows(orders.filter((o) => o.platform !== null && o.platform !== 'miniapp' && o.platform !== 'web')), opts),
      wastePoints: auditProvinceNames(toRows(points), opts),
    };
    if (has('json')) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(
      `DB: ${report.db} (chỉ đọc). Danh sách phường loại TP.HCM: ${wards.length} mã, ${report.addresses.excludedWardsInGroup} mã cùng mã tỉnh nhóm Hồ Chí Minh` +
        ' (danh sách thiếu thì số "gần chắc sai" bị phóng to).',
    );
    for (const line of [
      ...summary('Địa chỉ đã lưu', report.addresses),
      ...summary('Đơn (mọi nơi đặt)', report.orders),
      `   trong đó Mini App ${report.ordersMiniapp.atRisk}, web ${report.ordersWeb.atRisk}, nơi đặt khác (system, admin…) ${report.ordersOtherPlatform.atRisk}, đơn cũ chưa ghi nơi đặt ${report.ordersNoPlatform.atRisk}`,
      ...summary('Điểm nhận rác', report.wastePoints),
    ])
      console.log(line);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof DbTargetError ? e.message : e);
  process.exit(exitCodeFor(e));
});
