/**
 * Nạp 30 ý tưởng bài viết biên tập vào tab "Ý tưởng" của trang Cẩm nang (bảng article_ideas), trạng thái chờ duyệt. Không tạo, không soạn, không đăng bài.
 *
 * Chạy trong apps/api:
 *   npx tsx scripts/import-editorial-ideas.ts                                    # CHẠY THỬ: in từng dòng sẽ thêm, DB ở chế độ chỉ đọc
 *   ... --apply --confirm-db=<nhãn DB in ở lượt thử>                             # GHI: chỉ khi chủ ra lệnh
 *   ... --undo                                                                   # xem trước dòng sẽ xoá
 *   ... --undo --apply --confirm-db=<nhãn DB>                                    # HOÀN TÁC
 *   ... --allow-remote                                                           # DB không nằm trên máy này (cả khi chỉ xem)
 *
 * Chạy lại an toàn: ý đã có trong hàng (kể cả đã bỏ) hoặc đã có bài thì không thêm. Ý đã bị "Xoá hẳn" ở trang quản trị thì lượt sau thêm lại.
 * Hoàn tác chỉ xoá dòng do lệnh này thêm và còn chờ duyệt; dòng chủ đã duyệt, bỏ, ghim hoặc đang viết thì giữ và in ra.
 */
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import {
  applyEditorialImport,
  previewEditorialImport,
  undoEditorialImport,
  type EditorialImportPlan,
  type EditorialUndoResult,
} from '../src/modules/article-ideas/editorial-ideas-import.core';

const FLAGS = new Set(['--apply', '--undo', '--allow-remote']);
const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (name: string): boolean => args.includes(`--${name}`);
const confirmDb = args.find((a) => a.startsWith('--confirm-db='))?.slice('--confirm-db='.length);

function printPlan(plan: EditorialImportPlan, apply: boolean): void {
  plan.create.forEach((c, i) => console.log(`${String(i + 1).padStart(2)}. [${c.cluster}] ${c.keyword} | món: ${c.products.map((p) => p.slug).join(', ') || '(chưa có)'}`));
  for (const s of plan.skipped) console.log(`Bỏ ra: ${s.keyword} | ${s.reason === 'IN_QUEUE' ? 'đã có trong hàng' : 'đã có bài'}: ${s.detail}`);
  for (const m of plan.missingProducts) console.log(`Không gắn món ${m.slug} (${m.keyword}): ${m.why}`);
  console.log(`${apply ? 'ĐÃ THÊM' : 'CHẠY THỬ, chưa ghi gì. Sẽ thêm'} ${plan.create.length} dòng, bỏ ra ${plan.skipped.length}. Trạng thái: chờ duyệt.`);
}

function printUndo(r: EditorialUndoResult, apply: boolean): void {
  for (const x of r.removed) console.log(`${apply ? 'Đã xoá' : 'Sẽ xoá'}: ${x.keyword}`);
  for (const x of r.kept) console.log(`Giữ lại: ${x.keyword} (${x.status}${x.pinned ? ', đã ghim' : ''})`);
  console.log(`${apply ? 'ĐÃ HOÀN TÁC' : 'CHẠY THỬ, chưa xoá gì. Sẽ xoá'} ${r.removed.length} dòng, giữ ${r.kept.length}.`);
}

async function main(): Promise<void> {
  const unknown = args.filter((a) => !FLAGS.has(a) && !a.startsWith('--confirm-db='));
  if (unknown.length > 0) throw new DbTargetError(`Cờ lạ: ${unknown.join(' ')}`);
  const apply = flag('apply');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb, allowRemote: flag('allow-remote') });
  const db = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(`DB ${target.label}\n${formatFingerprint(await dbFingerprint(db, 'article_ideas'), 'article_ideas')}`);
    if (flag('undo')) printUndo(await undoEditorialImport(db, { apply }), apply);
    else printPlan(apply ? await applyEditorialImport(db) : await previewEditorialImport(db), apply);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = exitCodeFor(err);
});
