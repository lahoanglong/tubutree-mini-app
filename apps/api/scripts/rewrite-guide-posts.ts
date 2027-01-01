/**
 * Viết lại, thêm và gộp bài Cẩm nang theo bảng chủ đã duyệt. Mặc định CHẠY THỬ (DB chỉ đọc); ghi khi có --apply --confirm-db=<nhãn in ở lượt thử>.
 *   npx tsx scripts/rewrite-guide-posts.ts --bundle=<bundle.json>             xem trước cả đợt
 *   ... --only=<slug>,<slug>                                                  chỉ các bài này
 *   ... --snapshot                                                            in một dòng JSON nội dung đang có (cất lại trước khi ghi)
 *   ... --undo --snapshot-file=<tệp JSON của --snapshot>                      lùi về nội dung đó
 * Tệp bundle: `GuideRewriteBundle` với `posts` là chữ gốc của từng tệp .md. Bản đóng gói mang sẵn trong `globalThis.__GUIDE_REWRITE__` và `globalThis.__GUIDE_SNAPSHOT__`.
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { ArticlesService } from '../src/modules/articles/articles.service';
import { parseGuidePost } from '../src/modules/articles/guide-posts-publish.core';
import { applyRewrite, pickBundle, planRewrite, planUndo, snapshotRewrite, undoRewrite, type GuideRewriteBundle, type GuideSnapshot, type GuideStepAction } from '../src/modules/articles/guide-posts-rewrite.core';

type RawBundle = Omit<GuideRewriteBundle, 'posts'> & { posts: string[] };
const FLAGS = ['--apply', '--undo', '--snapshot', '--allow-remote'];
const VALUES = ['--confirm-db=', '--bundle=', '--only=', '--snapshot-file='];
const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (n: string): boolean => args.includes(`--${n}`);
const value = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const embedded = globalThis as { __GUIDE_REWRITE__?: RawBundle; __GUIDE_SNAPSHOT__?: GuideSnapshot };

const LABEL: Record<GuideStepAction, string> = {
  create: 'thêm và đăng',
  'publish-draft': 'đăng lại nháp',
  update: 'viết lại, giữ slug',
  patch: 'sửa một đoạn',
  merge: 'ẩn và chuyển hướng',
  restore: 'trả chữ cũ',
  unpublish: 'đưa về nháp',
  none: 'không đổi',
};

function read<T>(inline: T | undefined, name: 'bundle' | 'snapshot-file'): T {
  if (inline) return inline;
  const file = value(name);
  if (!file) throw new DbTargetError(`Thiếu --${name}=<tệp JSON>.`);
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

async function main(): Promise<void> {
  const unknown = args.filter((a) => !FLAGS.includes(a) && !VALUES.some((v) => a.startsWith(v)));
  if (unknown.length > 0) throw new DbTargetError(`Cờ lạ: ${unknown.join(' ')}`);
  const apply = flag('apply');
  const undo = flag('undo');
  if (flag('snapshot') && (apply || undo)) throw new DbTargetError('--snapshot chỉ đọc, chạy riêng.');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: value('confirm-db'), allowRemote: flag('allow-remote') });
  const raw = read(embedded.__GUIDE_REWRITE__, 'bundle');
  const full: GuideRewriteBundle = { ...raw, posts: raw.posts.map(parseGuidePost) };
  const only = value('only');
  const bundle = only === undefined ? full : pickBundle(full, only.split(','));
  const db = new PrismaClient(guardedPrismaOptions(target));
  // Chỉ dùng Prisma. Cờ cổng chất lượng không cần đọc: `planRewrite` luôn chạy báo cáo đó và chặn theo nó.
  const articles = new ArticlesService(db as never, null as never, { isEnabled: async () => false } as never);
  try {
    if (flag('snapshot')) return console.log(JSON.stringify(await snapshotRewrite(db, bundle)));
    console.log(`DB ${target.label}\n${formatFingerprint(await dbFingerprint(db, 'articles'), 'articles')}`);
    const snap = undo ? read(embedded.__GUIDE_SNAPSHOT__, 'snapshot-file') : null;
    const plan = snap ? await (apply ? undoRewrite(db, articles, bundle, snap) : planUndo(db, bundle, snap)) : await (apply ? applyRewrite(db, articles, bundle) : planRewrite(db, bundle));
    for (const s of plan.steps) console.log(`  ${s.slug}: ${LABEL[s.action]}${s.to ? ` sang ${s.to}` : ''}`);
    for (const n of plan.notes) console.log(`  Lưu ý: ${n}`);
    for (const p of plan.problems) console.log(`  LỖI: ${p}`);
    const todo = plan.steps.filter((s) => s.action !== 'none').length;
    console.log(apply ? `ĐÃ CHẠY ${todo} việc, ${plan.problems.length} lỗi.` : `CHẠY THỬ, chưa ghi gì: ${todo} việc sẽ làm, ${plan.problems.length} lỗi.`);
    if (plan.problems.length > 0) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = exitCodeFor(err);
});
