/**
 * Chodeli -> Tubu menu sync (TB-81). DRY-RUN by default: prints what a run would create, update and switch off, and writes nothing.
 *
 *   pnpm --filter @tubutree/api chodeli:sync -- --branch=HCM            # dry run
 *   pnpm --filter @tubutree/api chodeli:sync -- --branch=HCM --apply    # writes; refused unless food.sync.enabled is true
 *
 * Needs CHODELI_BASE_URL (Chodeli is only read, GET). Target storefront = system_configs food.chodeli_storefront_id.
 * Exit codes: 0 done, 3 done but not clean: feed rows rejected (bad price/data, duplicate id, sku owned by other, not a plain product) or the switch-off was withheld (their products keep the old price or stay on sale), 2 refused (flag off, storefront not set/invalid, bad arguments), 1 any other failure.
 * Running against a DB that is not this machine needs --allow-remote (coordinator only, owner approved); every --apply needs --confirm-db=<user@host:port/db> equal to the target label.
 */
import { PrismaClient } from '@prisma/client';
import { ChodeliMenuClient } from './chodeli-client';
import { DbTargetError, guardDbTarget, guardedPrismaOptions } from '../../../common/db-target-guard';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { ChodeliSyncError, ChodeliSyncService, type ChodeliConfigReader } from './chodeli-sync.service';

function argOf(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

/** Uncached read of system_configs: one run reads three keys, a cache would only hide a flag flipped a second ago. */
function reader(prisma: PrismaClient): ChodeliConfigReader {
  return {
    async get<T>(key: string, fallback?: T): Promise<T> {
      const row = await prisma.systemConfig.findUnique({ where: { key } });
      return (row ? row.value : fallback) as T;
    },
  };
}

async function main(): Promise<number> {
  const apply = process.argv.includes('--apply');
  const branchCode = argOf('branch') ?? process.env.CHODELI_BRANCH_CODE ?? '';
  if (!branchCode) {
    console.error('Thiếu --branch=<mã chi nhánh> (hoặc CHODELI_BRANCH_CODE).');
    return 2;
  }
  let dbTarget;
  try {
    dbTarget = guardDbTarget(process.env.DATABASE_URL, { apply, allowRemote: process.argv.includes('--allow-remote'), confirmDb: argOf('confirm-db') });
  } catch (err) {
    if (err instanceof DbTargetError) {
      console.error(`Từ chối: ${safeErrorText(err)}`);
      return 2;
    }
    throw err;
  }
  const prisma = new PrismaClient(guardedPrismaOptions(dbTarget));
  try {
    console.log(`DB: ${dbTarget.label} | chi nhánh: ${branchCode} | chế độ: ${apply ? 'APPLY (ghi thật)' : 'dry-run (không ghi)'}`);
    const service = new ChodeliSyncService(prisma, reader(prisma), new ChodeliMenuClient(process.env.CHODELI_BASE_URL));
    const s = await service.run({ apply, branchCode });
    const p = s.plan;
    console.log(`Gian hàng ${s.storefrontId} | tồn cho sản phẩm mới: ${s.stockForNew}`);
    console.log(`Tạo ${p.create.length} | sửa ${p.update.length} | tắt ${p.deactivate.length} | từ chối ${p.reject.length} | đang tắt giữ nguyên ${p.heldInactive.length} | tên chờ ${p.nameChangePending.length} | loại Mua hộ ${p.excluded.length}`);
    if (p.haltedReason) console.log(`CHÚ Ý: không tắt sản phẩm nào vì ${p.haltedReason}`);
    for (const c of p.create) console.log(`  + ${c.sku} "${c.productName}" ${c.price}đ ${c.priceSource === 'B2C' ? '(giá khách lẻ)' : ''} (chờ duyệt)`);
    for (const u of p.update) console.log(`  ~ ${u.sku} ${JSON.stringify(u.changes)}${u.priceLog ? ` giá ${u.priceLog.from}->${u.priceLog.to} (${u.priceLog.source === 'B2C' ? 'giá khách lẻ' : 'giá feed'})` : ''}`);
    for (const m of p.missingImage) console.log(`  i ${m.sku} feed không có ảnh https dùng được (giữ ảnh cũ)`);
    for (const d of p.deactivate) console.log(`  - ${d.sku} (${d.reason})`);
    for (const n of p.nameChangePending) console.log(`  ? ${n.sku} NAME_CHANGE_PENDING (tên đã duyệt không bị ghi đè)`);
    for (const x of p.excluded) console.log(`  x ${x.sku} ${x.reason} (không đồng bộ)`);
    for (const r of p.reject) console.log(`  ! ${r.externalId ?? '(không có id)'} ${r.reason}${r.detail ? ` ${r.detail}` : ''}`);
    console.log(apply ? `Đã ghi: tạo ${s.written.created}, sửa ${s.written.updated}, tắt ${s.written.deactivated}` : 'Dry-run: chưa ghi gì.');
    // Rows that leave a product at its old price, and a withheld switch-off (items Chodeli no longer sells stay on sale): done, but not clean.
    const stale = p.reject.filter((r) => r.reason === 'INVALID_ITEM' || r.reason.startsWith('PRICE_') || r.reason === 'DUPLICATE_ID' || r.reason === 'SKU_OWNED_BY_OTHER' || r.reason.startsWith('NOT_') || r.reason === 'UNIT_CHANGE_HELD');
    // An approved product whose feed name differs stays on its old name until a person decides: exit 3 so a cron or monitor sees it every run.
    if (stale.length > 0 || p.haltedReason || p.nameChangePending.length > 0) {
      console.error(`CHÚ Ý: ${stale.length} dòng bị từ chối, ${p.nameChangePending.length} tên đã duyệt khác thực đơn (NAME_CHANGE_PENDING)${p.haltedReason ? ` và việc tắt món bị giữ lại (${p.haltedReason})` : ''}: sản phẩm tương ứng GIỮ NGUYÊN giá/tên cũ hoặc vẫn đang bán. Kiểm tra trước khi coi là xong.`);
      return 3;
    }
    return 0;
  } catch (err) {
    if (err instanceof ChodeliSyncError && err.code !== 'write_conflict') {
      console.error(`Từ chối: ${safeErrorText(err)}`);
      return 2;
    }
    console.error(`Lỗi: ${safeErrorText(err)}`);
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().then((code) => process.exit(code));
