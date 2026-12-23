/**
 * Chuyển bài từ blog WordPress (blog.tubutree.com) sang Cẩm nang của web (bảng `articles`).
 *
 * Dùng:
 *   pnpm --filter @tubutree/api blog:import-articles             # DRY-RUN 5 bài Tết: tải bài, in kết quả, KHÔNG ghi DB
 *   pnpm --filter @tubutree/api blog:import-articles -- --apply  # GHI: tạo hoặc cập nhật theo slug
 *   ... -- --posts=<id | slug | địa chỉ blog>,<...>              # danh sách bất kỳ (hoặc --file=<tệp>, mỗi dòng một bài)
 *
 * Với --posts hoặc --file mọi bài LUÔN là NHÁP để admin đọc rồi đăng, và bài đang đăng không bao giờ bị ghi, kể cả có --overwrite. Danh sách nên lấy
 * từ `blog:inventory`. Sau khi admin đăng bài: thêm bài vào apps/web/src/lib/blog-migrated-posts.json (xem ops/blog-wp/README-chuyen-bai.md).
 *
 * Script chỉ GET công khai từ blog (REST `wp/v2/posts/<id>` + trang bài để đọc mô tả Rank Math). Giữ slug, tiêu đề, mô tả, ảnh đại diện;
 * link sang bài sẽ đọc được trên web thành `/cam-nang/<slug>` (bài thành nháp thì giữ link blog), link sản phẩm thành `/san-pham/<slug>` (sản phẩm
 * không có trong DB thì bỏ link, giữ chữ); đoạn "Mua chính hãng" cuối bài thành khối sản phẩm gắn kèm.
 * Bài còn câu bị bộ chặn tuyên bố bắt, hoặc còn chữ cảnh báo chưa ai xác nhận, thì lưu NHÁP để admin sửa hoặc tích xác nhận.
 *
 * Chạy với DATABASE_URL nào thì ghi vào DB đó: in DB đích trước khi chạy. Khi --apply luôn phải thêm `--confirm-db=<host:port/db>` đúng như
 * dòng "DB đích" in ra, nếu không script dừng (trên VPS Postgres PROD cũng ở localhost, nên không miễn cho DB trên máy).
 *
 * Chạy lại: cập nhật bài cùng slug, NHƯNG bỏ qua bài admin đã sửa trên Web Admin và bài đang đăng mà bản blog sẽ thành nháp
 * (thêm `--overwrite` để ghi đè cả những bài đó).
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { claimProblemsMessage } from '../src/modules/articles/articles.service';
import {
  TET_2027_POSTS,
  focusKeywordOf,
  linkedPostSlugs,
  metaDescriptionOf,
  parsePostRefs,
  pickProductIds,
  planImport,
  unlinkProducts,
  type PostRef,
  type WpPost,
} from '../src/modules/articles/blog-import.core';
import { brokenImages, getPage, getPost, resolveOldPath } from './blog-source';

const prisma = new PrismaClient();

function target(): { label: string } {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return { label: `${u.hostname}:${u.port || '5432'}${u.pathname}` };
  } catch {
    return { label: '(không đọc được DATABASE_URL)' };
  }
}

/** Danh sách do người chạy đưa vào; `null` = không có --posts/--file, dùng 5 bài Tết. */
function customList(): PostRef[] | null {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const posts = arg('posts');
  const file = arg('file');
  // "--posts" viết rời (thiếu dấu "=") mà bỏ qua thì script lặng lẽ chạy 5 bài Tết ở chế độ được đăng.
  if (process.argv.some((a) => a === '--posts' || a === '--file')) throw new Error('viết liền dấu "=": --posts=<danh sách> hoặc --file=<tệp>');
  if (posts === undefined && file === undefined) return null;
  return parsePostRefs([posts ?? '', file === undefined ? '' : readFileSync(file, 'utf8')].join('\n'));
}

async function main() {
  const apply = process.argv.includes('--apply');
  const overwrite = process.argv.includes('--overwrite');
  const db = target();
  console.log(`\n=== CHUYỂN BÀI BLOG SANG CẨM NANG ${apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'} ===`);
  console.log(`DB đích: ${db.label}\n`);
  const confirmed = process.argv.find((a) => a.startsWith('--confirm-db='))?.slice('--confirm-db='.length);
  if (apply && confirmed !== db.label) {
    console.error(`Kiểm lại đúng DB đích rồi chạy lại với --confirm-db=${db.label}`);
    process.exitCode = 2;
    return;
  }

  const custom = customList();
  const draftOnly = custom !== null;
  let failed = 0;
  const fetched: { post: WpPost; description: string | null; focusKeyword: string | null }[] = [];
  for (const ref of custom ?? TET_2027_POSTS) {
    try {
      const post = await getPost(ref);
      if (('slug' in ref && post.slug !== ref.slug) || post.status !== 'publish') throw new Error(`blog trả bài "${post.slug}" (${post.status}), cần đúng bài đang đăng`);
      if (fetched.some((f) => f.post.id === post.id)) continue;
      const page = await getPage(post.link);
      // Trang không đọc được thì không có mô tả Rank Math: đoạn trích chỉ đủ cho bản nháp mới, không được đè mô tả của bài đã chuyển.
      if (page.location) throw new Error(`blog đã chuyển hướng bài này sang ${page.location}, không nhập lại`);
      if (page.status !== 200 && !draftOnly) throw new Error(`trang bài trả ${page.status || 'lỗi mạng'}`);
      if (page.status !== 200) console.log(`• ${post.slug}: trang bài trả ${page.status || 'lỗi mạng'}, dùng đoạn trích làm mô tả`);
      fetched.push({ post, description: metaDescriptionOf(page.html), focusKeyword: focusKeywordOf(page.html) });
    } catch (err) {
      failed += 1;
      console.log(`• ${'slug' in ref ? ref.slug : ref.id}: THẤT BẠI — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const slugs = new Set([...fetched.map((f) => f.post.slug), ...fetched.flatMap((f) => linkedPostSlugs(f.post.content.rendered)), ...TET_2027_POSTS.map((p) => p.slug)]);
  const rows = await prisma.article.findMany({
    where: { slug: { in: [...slugs] } },
    select: { slug: true, status: true, updatedById: true, publishedAt: true },
  });
  const existing = new Map(rows.map((r) => [r.slug, r]));
  const focusBySlug = new Map(fetched.map((f) => [f.post.slug.toLowerCase(), f.focusKeyword]));
  const plan = planImport(fetched, existing, overwrite, { draftOnly, resolveOldPath });
  console.log(`Bài đọc được trên web sau lượt này (link giữa các bài chỉ trỏ tới những bài này): ${[...plan.live].join(', ') || '(chưa có)'}\n`);

  for (const { article: a0, status, skip } of plan.items) {
    try {
      const products = await prisma.product.findMany({ where: { slug: { in: a0.productSlugs } }, select: { id: true, slug: true } });
      const productIds = pickProductIds(a0.productSlugs, new Map(products.map((p) => [p.slug, p.id])));
      const missing = a0.productSlugs.filter((s) => !products.some((p) => p.slug === s));
      const a = { ...a0, bodyHtml: unlinkProducts(a0.bodyHtml, new Set(missing)) };

      console.log(`• ${a.slug} → ${status}`);
      console.log(`    Tiêu đề: ${a.title}`);
      console.log(`    Mô tả: ${a.description}`);
      console.log(`    Ảnh: ${a.coverImage ?? '(không có)'}`);
      console.log(`    Thân bài: ${a.bodyHtml.length} ký tự; link Cẩm nang: ${(a.bodyHtml.match(/href="\/cam-nang\//g) ?? []).length}; link sản phẩm: ${(a.bodyHtml.match(/href="\/san-pham\//g) ?? []).length}`);
      console.log(`    Sản phẩm: ${productIds.length} gắn kèm${missing.length ? `; không có trong DB (bỏ link trong bài): ${missing.join(', ')}` : ''}`);
      const images = [...a.bodyHtml.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
      const broken = await brokenImages([...(a.coverImage ? [a.coverImage] : []), ...images]);
      console.log(`    Ảnh trong bài: ${images.length}${a.droppedImages.length ? `; bỏ ${a.droppedImages.length} ảnh ở máy chủ khác: ${a.droppedImages.join(', ')}` : ''}${broken.length ? `; KHÔNG TẢI ĐƯỢC: ${broken.join(', ')}` : ''}`);
      if (a.problems.length) console.log(`    ${claimProblemsMessage(a.problems)}`);
      if (a.warn.length) console.log(`    Chữ cần ADMIN xác nhận trên Web Admin (nên lưu NHÁP): ${a.warn.join(', ')}`);
      if (skip) console.log(`    BỎ QUA: ${skip}${overwrite ? '' : ' (bài admin đã sửa thì thêm --overwrite để ghi đè)'}`);

      if (apply && !skip) {
        const prior = existing.get(a.slug);
        const data = {
          title: a.title,
          description: a.description,
          coverImage: a.coverImage,
          coverAlt: a.coverAlt,
          bodyHtml: a.bodyHtml,
          productIds,
          status,
          publishedAt: status === 'PUBLISHED' ? (prior?.publishedAt ?? a.publishedAt) : null,
          contentUpdatedAt: a.contentUpdatedAt,
          updatedById: null,
          ...(draftOnly ? { focusKeyword: focusBySlug.get(a.slug) ?? null } : {}),
        } as const;
        await prisma.article.upsert({ where: { slug: a.slug }, create: { slug: a.slug, ...data, createdById: null }, update: data });
        console.log('    ĐÃ GHI');
      }
    } catch (err) {
      failed += 1;
      console.log(`• ${a0.slug}: THẤT BẠI — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!apply) console.log('\nDRY-RUN: chưa ghi gì. Chạy lại với "-- --apply" để ghi.');
  else console.log('\nTrang web làm tươi sau tối đa 5 phút (bộ nhớ đệm).');
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
