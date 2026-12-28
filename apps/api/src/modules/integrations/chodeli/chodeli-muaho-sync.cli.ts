/**
 * ERP Chợ Deli (danh mục B2C, chỉ hàng Mua hộ) → gian hàng Thực phẩm Tubu. DRY-RUN mặc định: in việc sẽ tạo, sửa, tắt và không ghi gì.
 *
 *   pnpm --filter @tubutree/api chodeli:muaho-sync -- --branch=HCM            # dry run
 *   pnpm --filter @tubutree/api chodeli:muaho-sync -- --branch=HCM --apply    # ghi; bị từ chối khi food.sync.enabled hoặc food.muaho.enabled tắt,
 *                                                                              # hoặc cầu đẩy đơn ERP (PARTNER_B2C_ORDER_WEBHOOK_*) tắt
 *
 *   ... --branch=HCM --clear-photos=<mã>       # đồng ý gỡ ảnh đúng các món lượt xem thử vừa liệt kê (ERP không gửi ảnh); mã in ở lượt đó
 *   ... --branch=HCM --adopt-only [--apply]    # chỉ đổi mã cũ CDL-<8 ký tự cuối> của món Mua hộ đang bán về CDL-MH-<mã ERP>; không cần cờ food.*
 *   ... --branch=HCM --undo-adopt [--apply]    # trả các mã đó về như cũ (không đọc ERP)
 *
 * Cần CHODELI_BASE_URL (ERP chỉ bị đọc, GET /api/public/b2c-catalog). Gian hàng đích = system_configs food.chodeli_storefront_id.
 * Mã thoát: 0 xong, 3 xong nhưng chưa sạch (dòng bị từ chối, việc tắt bị giữ, chữ/ảnh người sửa trên Tubu khác ERP, chữ ERP vướng bộ chặn tuyên bố),
 * 2 bị từ chối, 1 lỗi khác.
 * DB không phải máy này cần --allow-remote; mọi --apply cần --confirm-db=<user@host:port/db> đúng nhãn đích.
 */
import { PrismaClient } from '@prisma/client';
import {
  DbTargetError,
  guardDbTarget,
  guardedPrismaOptions,
} from '../../../common/db-target-guard';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { ChodeliMenuClient } from './chodeli-client';
import { ChodeliMuaHoAdoptService } from './chodeli-muaho-adopt';
import { photoClearCode } from './chodeli-muaho-plan';
import { ChodeliMuaHoSyncService } from './chodeli-muaho-sync.service';
import { ChodeliSyncError } from './chodeli-sync.service';

function argOf(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

async function main(): Promise<number> {
  const apply = process.argv.includes('--apply');
  const branchCode = argOf('branch') ?? process.env.CHODELI_BRANCH_CODE ?? '';
  if (!branchCode) {
    console.error('Thiếu --branch=<mã chi nhánh> (hoặc CHODELI_BRANCH_CODE).');
    return 2;
  }
  const undoAdopt = process.argv.includes('--undo-adopt');
  const adoptOnly = process.argv.includes('--adopt-only');
  if (undoAdopt && adoptOnly) {
    console.error('Chọn một: --adopt-only hoặc --undo-adopt.');
    return 2;
  }
  const clearPhotos = argOf('clear-photos');
  if (clearPhotos !== undefined && !/^[0-9a-f]{12}$/.test(clearPhotos)) {
    console.error('--clear-photos phải là mã 12 ký tự in ở lượt xem thử.');
    return 2;
  }
  let dbTarget;
  try {
    dbTarget = guardDbTarget(process.env.DATABASE_URL, {
      apply,
      allowRemote: process.argv.includes('--allow-remote'),
      confirmDb: argOf('confirm-db'),
    });
  } catch (err) {
    if (err instanceof DbTargetError) {
      console.error(`Từ chối: ${safeErrorText(err)}`);
      return 2;
    }
    throw err;
  }
  const prisma = new PrismaClient(guardedPrismaOptions(dbTarget));
  try {
    console.log(
      `DB: ${dbTarget.label} | chi nhánh: ${branchCode} | chế độ: ${apply ? 'APPLY (ghi thật)' : 'dry-run (không ghi)'}`,
    );
    // Đọc thẳng system_configs, không bộ đệm: cờ vừa bật/tắt phải có hiệu lực ngay ở lượt này.
    const reader = {
      get: async <T>(key: string, fallback?: T): Promise<T> =>
        ((await prisma.systemConfig.findUnique({ where: { key } }))?.value ?? fallback) as T,
    };
    const client = new ChodeliMenuClient(process.env.CHODELI_BASE_URL);
    if (adoptOnly || undoAdopt) {
      const a = await new ChodeliMuaHoAdoptService(prisma, reader, client).run({
        apply,
        undo: undoAdopt,
        branchCode,
      });
      for (const m of a.plan.adopt) console.log(`  ~ ${m.from} -> ${m.to}`);
      for (const x of a.plan.ambiguous) console.log(`  ! ${x.sku} ${x.reason}`);
      if (a.plan.notInFeed.length > 0)
        console.log(
          `  ? ${a.plan.notInFeed.length} mã cũ không có trong danh mục B2C của ERP, không biết là hàng thường hay Mua hộ, giữ nguyên: ${a.plan.notInFeed.join(' ')}`,
        );
      console.log(
        `Gian hàng ${a.storefrontId} | đổi mã ${a.plan.adopt.length} | không chắc ${a.plan.ambiguous.length} | để yên ${a.plan.untouched} | ${apply ? `đã ghi ${a.written}` : 'dry-run: chưa ghi gì'}`,
      );
      return a.plan.ambiguous.length > 0 ? 3 : 0;
    }
    const s = await new ChodeliMuaHoSyncService(prisma, reader, client).run({ apply, branchCode, clearPhotos });
    const p = s.plan;
    console.log(
      `Gian hàng ${s.storefrontId} | tồn cho món mới: ${s.stockForNew} | bỏ qua ${p.skippedStandard} dòng hàng thường (đi đồng bộ thực đơn)`,
    );
    console.log(
      `Tạo ${p.create.length} | sửa ${p.update.length} | tắt ${p.deactivate.length} | từ chối ${p.reject.length} | đang tắt giữ nguyên ${p.heldInactive.length} | sửa tay trên Tubu ${p.editedOnTubu.length} | vướng chữ ${p.claimsBlocked.length}`,
    );
    if (p.haltedReason) console.log(`CHÚ Ý: không tắt món nào vì ${p.haltedReason}`);
    for (const c of p.create)
      console.log(
        `  + ${c.sku} "${c.name}" ${c.price}đ${c.illustrative ? ' (Hình minh hoạ)' : ''}${c.images.length === 0 ? ' (chưa có ảnh)' : ''}`,
      );
    for (const u of p.update)
      console.log(
        `  ~ ${u.sku} ${JSON.stringify(u.changes)}${u.priceLog ? ` giá ${u.priceLog.from}->${u.priceLog.to}` : ''}`,
      );
    for (const d of p.deactivate) console.log(`  - ${d.sku} (${d.reason})`);
    for (const e of p.editedOnTubu)
      console.log(`  ? ${e.sku} giữ bản sửa trên Tubu: ${e.fields.join(', ')}`);
    for (const sku of p.photoHeld) console.log(`  * ${sku} ERP không gửi ảnh, còn giữ ảnh cũ`);
    if (p.photoHeld.length > 0)
      console.log(
        `CHÚ Ý: ERP không gửi ảnh cho ${p.photoHeld.length} món, vì ảnh bị đánh trượt hoặc chưa ai kiểm. Chưa gỡ món nào. Xem danh sách trên, đồng ý gỡ hết thì thêm --clear-photos=${photoClearCode(p.photoHeld)}`,
      );
    for (const b of p.claimsBlocked)
      console.log(
        `  # ${b.sku} ${b.action === 'PENDING_REVIEW' ? 'tạo ở trạng thái chờ duyệt' : 'giữ chữ cũ'}: ${b.claims.join(', ')}`,
      );
    for (const r of p.reject)
      console.log(
        `  ! ${r.externalId ?? '(không có mã)'} ${r.reason}${r.detail ? ` ${r.detail}` : ''}`,
      );
    console.log(
      apply
        ? `Đã ghi: tạo ${s.written.created}, sửa ${s.written.updated}, tắt ${s.written.deactivated}`
        : 'Dry-run: chưa ghi gì.',
    );
    if (
      p.reject.length > 0 ||
      p.haltedReason ||
      p.editedOnTubu.length > 0 ||
      p.photoHeld.length > 0 ||
      p.claimsBlocked.length > 0
    ) {
      console.error(
        `CHÚ Ý: ${p.reject.length} dòng bị từ chối, ${p.editedOnTubu.length} món có chữ/ảnh sửa tay khác ERP, ${p.claimsBlocked.length} món có chữ ERP vướng bộ chặn tuyên bố${p.haltedReason ? `, việc tắt món bị giữ (${p.haltedReason})` : ''}. Kiểm tra trước khi coi là xong.`,
      );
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
