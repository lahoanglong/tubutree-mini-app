/**
 * Chuyển 5 bài Tết từ blog WordPress (blog.tubutree.com) sang Cẩm nang của web (bảng `articles`).
 *
 * Dùng:
 *   pnpm --filter @tubutree/api blog:import-articles             # DRY-RUN: tải bài, in kết quả, KHÔNG ghi DB
 *   pnpm --filter @tubutree/api blog:import-articles -- --apply  # GHI: tạo hoặc cập nhật theo slug
 *
 * Script chỉ GET công khai từ blog (REST `wp/v2/posts/<id>` + trang bài để đọc mô tả Rank Math). Giữ slug, tiêu đề, mô tả, ảnh đại diện;
 * link giữa 5 bài thành `/cam-nang/<slug>`, link sản phẩm thành `/san-pham/<slug>`; đoạn "Mua chính hãng" cuối bài thành khối sản phẩm gắn kèm.
 * Bài còn câu bị bộ chặn tuyên bố bắt thì lưu NHÁP để admin sửa.
 *
 * Chạy với DATABASE_URL nào thì ghi vào DB đó: in DB đích trước khi chạy. Chạy lại an toàn (cập nhật bài cùng slug).
 */
import { PrismaClient } from '@prisma/client';
import { claimProblemsMessage } from '../src/modules/articles/articles.service';
import { TET_2027_POSTS, metaDescriptionOf, pickProductIds, toArticle, type WpPost } from '../src/modules/articles/blog-import.core';

const BLOG = 'https://blog.tubutree.com';
const prisma = new PrismaClient();

function target(): string {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  } catch {
    return '(không đọc được DATABASE_URL)';
  }
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { 'user-agent': 'tubutree-cam-nang-import' }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res;
}

async function main() {
  const apply = process.argv.includes('--apply');
  console.log(`\n=== CHUYỂN BÀI BLOG SANG CẨM NANG ${apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'} ===`);
  console.log(`DB đích: ${target()}\n`);

  const migrated = new Set(TET_2027_POSTS.map((p) => p.slug));
  let failed = 0;
  for (const { id, slug } of TET_2027_POSTS) {
    try {
      const post = (await (await get(`${BLOG}/wp-json/wp/v2/posts/${id}?_embed=wp:featuredmedia`)).json()) as WpPost;
      if (post.slug !== slug || post.status !== 'publish') throw new Error(`bài ${id} là "${post.slug}" (${post.status}), cần "${slug}" đã đăng`);
      const description = metaDescriptionOf(await (await get(post.link)).text());
      const a = toArticle(post, description, migrated);
      const products = await prisma.product.findMany({ where: { slug: { in: a.productSlugs } }, select: { id: true, slug: true } });
      const productIds = pickProductIds(a.productSlugs, new Map(products.map((p) => [p.slug, p.id])));
      const missing = a.productSlugs.filter((s) => !products.some((p) => p.slug === s));
      const status = a.problems.length === 0 && a.bodyHtml !== '' ? 'PUBLISHED' : 'DRAFT';

      console.log(`• ${a.slug} → ${status}`);
      console.log(`    Tiêu đề: ${a.title}`);
      console.log(`    Mô tả (${description ? 'Rank Math' : 'đoạn trích'}): ${a.description}`);
      console.log(`    Ảnh: ${a.coverImage ?? '(không có)'}`);
      console.log(`    Thân bài: ${a.bodyHtml.length} ký tự; link Cẩm nang: ${(a.bodyHtml.match(/href="\/cam-nang\//g) ?? []).length}`);
      console.log(`    Sản phẩm: ${productIds.length} gắn kèm${missing.length ? `; không có trong DB: ${missing.join(', ')}` : ''}`);
      if (a.problems.length) console.log(`    ${claimProblemsMessage(a.problems)}`);

      if (apply) {
        const data = {
          title: a.title,
          description: a.description,
          coverImage: a.coverImage,
          coverAlt: a.coverAlt,
          bodyHtml: a.bodyHtml,
          productIds,
          status,
          publishedAt: status === 'PUBLISHED' ? a.publishedAt : null,
          contentUpdatedAt: a.contentUpdatedAt,
          updatedById: null,
        } as const;
        await prisma.article.upsert({ where: { slug: a.slug }, create: { slug: a.slug, ...data, createdById: null }, update: data });
        console.log('    ĐÃ GHI');
      }
    } catch (err) {
      failed += 1;
      console.log(`• ${slug}: THẤT BẠI — ${err instanceof Error ? err.message : String(err)}`);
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
