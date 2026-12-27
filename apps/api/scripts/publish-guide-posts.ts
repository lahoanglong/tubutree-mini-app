/**
 * Đăng từng bài Cẩm nang chủ đã duyệt. Mặc định CHẠY THỬ (DB chỉ đọc); ghi khi có --apply --confirm-db=<nhãn in ở lượt thử>.
 *   npx tsx scripts/publish-guide-posts.ts --dir=../../docs/2026-12-26-dang-cam-nang-va-seo/bai --slug=<slug> [--cover=<https> --cover-alt=<chữ>]
 *   ... --undo --slug=<slug>     gỡ bài về nháp
 *   ... --slug=all               chỉ xem trước cả bộ
 * Bản đóng gói mang sẵn bài trong `globalThis.__GUIDE_POSTS__`, khi đó không cần --dir.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { ArticlesService } from '../src/modules/articles/articles.service';
import { parseGuidePost, planGuidePost, publishGuidePost, unpublishGuidePost, type GuidePostPlan } from '../src/modules/articles/guide-posts-publish.core';

const FLAGS = ['--apply', '--undo', '--allow-remote'];
const VALUES = ['--confirm-db=', '--dir=', '--slug=', '--cover=', '--cover-alt='];
const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (n: string): boolean => args.includes(`--${n}`);
const value = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);

function rawPosts(): string[] {
  const embedded = (globalThis as { __GUIDE_POSTS__?: string[] }).__GUIDE_POSTS__;
  if (embedded) return embedded;
  const dir = value('dir');
  if (!dir) throw new DbTargetError('Thiếu --dir=<thư mục chứa các tệp .md>.');
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'));
}

function print(slug: string, plan: GuidePostPlan, applied: boolean): void {
  for (const n of plan.notes) console.log(`  Lưu ý: ${n}`);
  for (const p of plan.problems) console.log(`  LỖI: ${p}`);
  if (plan.action === 'none' && plan.problems.length === 0) console.log(`${slug}: đang đăng rồi, không làm gì.`);
  else if (applied) console.log(`ĐÃ ĐĂNG ${slug}`);
  else console.log(plan.problems.length > 0 ? `CHƯA ĐĂNG ĐƯỢC ${slug}` : `CHẠY THỬ, chưa ghi gì. Sẽ đăng ${slug} (${plan.productIds.length} món)`);
}

async function main(): Promise<void> {
  const unknown = args.filter((a) => !FLAGS.includes(a) && !VALUES.some((v) => a.startsWith(v)));
  if (unknown.length > 0) throw new DbTargetError(`Cờ lạ: ${unknown.join(' ')}`);
  const apply = flag('apply');
  const slug = value('slug');
  if (!slug) throw new DbTargetError('Thiếu --slug=<slug bài> (hoặc all để xem trước).');
  if (slug === 'all' && (apply || flag('undo') || value('cover'))) throw new DbTargetError('Mỗi lần chỉ đăng hoặc gỡ một bài.');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: value('confirm-db'), allowRemote: flag('allow-remote') });
  const posts = rawPosts()
    .map(parseGuidePost)
    .filter((p) => slug === 'all' || p.slug === slug);
  if (posts.length === 0) throw new DbTargetError(`Không có bài ${slug} trong bộ này.`);
  const cover = value('cover');
  if (cover) Object.assign(posts[0]!, { coverImage: cover, coverAlt: value('cover-alt') ?? '' });
  const db = new PrismaClient(guardedPrismaOptions(target));
  // Thêm, đăng, gỡ chỉ dùng Prisma. Cờ cổng chất lượng không cần đọc: `planGuidePost` luôn chạy báo cáo đó và chặn theo nó.
  const articles = new ArticlesService(db as never, null as never, { isEnabled: async () => false } as never);
  try {
    console.log(`DB ${target.label}\n${formatFingerprint(await dbFingerprint(db, 'articles'), 'articles')}`);
    if (flag('undo')) return console.log(await unpublishGuidePost(db, articles, slug, apply));
    for (const post of posts) {
      const plan = apply ? await publishGuidePost(db, articles, post) : await planGuidePost(db, post);
      print(post.slug, plan, apply);
      if (plan.problems.length > 0) process.exitCode = 1;
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = exitCodeFor(err);
});
