/**
 * Nạp tiêu đề, mô tả Google và mô tả món chủ đã duyệt. Mặc định CHẠY THỬ (DB chỉ đọc); ghi khi có --apply --confirm-db=<nhãn in ở lượt thử>.
 *   npx tsx scripts/apply-product-search-copy.ts --file=../../docs/2026-12-26-dang-cam-nang-va-seo/seo-12-mon.json [--undo]
 * --batch=<tên gói> là tên người ghi trong nhật ký quản trị, để phân biệt các gói chữ khác nhau.
 * Bản đóng gói mang sẵn dữ liệu trong `globalThis.__SEARCH_COPY__`, khi đó không cần --file.
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { runSearchCopy, type SearchCopyItem } from '../src/modules/catalog/product-search-copy.core';

const FLAGS = ['--apply', '--undo', '--allow-remote'];
const VALUES = ['--confirm-db=', '--file=', '--batch='];
const sentences = (t = ''): string[] => t.split(/<[^>]+>|(?<=[.?])\s+/).map((s) => s.trim()).filter(Boolean);
const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (n: string): boolean => args.includes(`--${n}`);
const value = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);

function readItems(): SearchCopyItem[] {
  const embedded = (globalThis as { __SEARCH_COPY__?: SearchCopyItem[] }).__SEARCH_COPY__;
  if (embedded) return embedded;
  const file = value('file');
  if (!file) throw new DbTargetError('Thiếu --file=<seo-12-mon.json>.');
  return JSON.parse(readFileSync(file, 'utf8')) as SearchCopyItem[];
}

async function main(): Promise<void> {
  const unknown = args.filter((a) => !FLAGS.includes(a) && !VALUES.some((v) => a.startsWith(v)));
  if (unknown.length > 0) throw new DbTargetError(`Cờ lạ: ${unknown.join(' ')}`);
  const apply = flag('apply');
  const undo = flag('undo');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: value('confirm-db'), allowRemote: flag('allow-remote') });
  const items = readItems();
  const db = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(`DB ${target.label}\n${formatFingerprint(await dbFingerprint(db, 'products'), 'products')}`);
    const plan = await runSearchCopy(db, items, { apply, undo, batch: value('batch') });
    for (const i of plan.change) {
      const [from, to] = undo ? [i.moi, i.cu] : [i.cu, i.moi];
      console.log(i.slug);
      for (const f of ['metaTitle', 'metaDesc', 'shortDesc', 'description'] as const) {
        const [a, b] = [sentences(from[f]), sentences(to[f])];
        for (const s of a.filter((x) => !b.includes(x))) console.log(`  - ${f}: ${s}`);
        for (const s of b.filter((x) => !a.includes(x))) console.log(`  + ${f}: ${s}`);
      }
    }
    for (const s of plan.done) console.log(`Đã đúng sẵn: ${s}`);
    for (const p of plan.problems) console.log(`LỖI: ${p}`);
    for (const s of plan.skipped) console.log(`BỎ QUA: ${s}`);
    const head = plan.problems.length > 0 ? 'CHƯA GHI GÌ vì có lỗi. Còn chờ' : apply ? 'ĐÃ GHI' : 'CHẠY THỬ, chưa ghi gì. Sẽ ghi';
    console.log(`${head} ${plan.change.length} món${undo ? ' (trả chữ cũ)' : ''}, đã đúng ${plan.done.length}, lỗi ${plan.problems.length}, bỏ qua ${plan.skipped.length}.`);
    if (plan.problems.length + plan.skipped.length > 0) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = exitCodeFor(err);
});
