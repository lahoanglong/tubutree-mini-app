/**
 * Nhập các bài Cẩm nang sức khoẻ (tệp markdown `0*.md` do T4 soạn, chờ chủ duyệt) vào bảng `articles` ở trạng thái NHÁP (không có publishedAt, khách chưa thấy).
 *
 * Dùng:
 *   pnpm --filter @tubutree/api articles:import-health -- --dir=/tmp/waves/tubu/articles --dry-run   # xem việc sẽ làm, KHÔNG ghi DB
 *   pnpm --filter @tubutree/api articles:import-health -- --dir=/tmp/waves/tubu/articles --apply     # ghi vào DB LOCAL (localhost/127.0.0.1/::1), kèm --confirm-db=<user@host:port/db>
 *
 * Không có --apply thì luôn là dry-run. Theo slug: chạy lại cho kết quả giống nhau (bài giống hệt: "không đổi"). Bài ĐANG ĐĂNG không bao giờ bị đụng tới; bài chờ duyệt
 * hoặc bài admin đã sửa tay chỉ bị ghi đè khi có --overwrite. Gắn sản phẩm theo `san_pham_gan` (bỏ qua "KHÔNG GẮN"); id không có trong DB bị bỏ và in ra.
 * Phần đầu nội bộ của tệp (ghi_chu_*, owner_checklist) KHÔNG vào nội dung. Dừng (mã 2, không đụng DB) nếu thân bài còn "CẦN DUYỆT", có chữ cấm
 * (dịu nhẹ, kháng khuẩn, diệt khuẩn, tốt nhất, an toàn cho bé, ung thư), có câu bị bộ chặn tuyên bố của Cẩm nang, hoặc tệp thiếu trường bắt buộc.
 *
 * DATABASE_URL thiếu hoặc hỏng thì dừng (mã 2), kể cả dry-run. DATABASE_URL không phải máy này (hay có ?host=, ?hostaddr=) thì từ chối, kể cả dry-run, trừ khi có
 * --allow-remote (CHỈ coordinator dùng khi chủ đã duyệt). MỌI --apply, cả DB local (cổng local có thể là đường hầm tới PROD), phải kèm
 * --confirm-db=<user@host:port/db> đúng như dòng "DB đích" in ra. Prisma dùng đúng URL đã kiểm.
 *
 * Bản ghi cùng slug đã có mà nội dung khác thì mặc định BỎ QUA (không rõ do script này tạo); --overwrite mới ghi đè bài nháp/chờ duyệt. Bài đang đăng không bao giờ bị ghi.
 * Ghi bằng updateMany có điều kiện (slug + trạng thái + updatedAt đã đọc): bị sửa đồng thời thì bỏ qua. Sản phẩm gắn phải có, đang hoạt động và đã duyệt; thiếu thì --apply
 * dừng (mã 2) trừ khi có --allow-missing-products (khi đó bỏ id lỗi). Dry-run in mô tả, nguồn, id sản phẩm; bài cập nhật in từng trường cũ -> mới.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient, type ArticleStatus } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import {
  HealthImportError,
  describeImport,
  parseHealthArticle,
  planHealthImport,
  productProblems,
  type ParsedHealthArticle,
  type ProductInfo,
} from '../src/modules/articles/health-import.core';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

/** Mẫu tên tệp kiểu "0*.md": chỉ hỗ trợ dấu "*". */
function patternRe(pattern: string): RegExp {
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
}

async function main(): Promise<number> {
  const dir = arg('dir');
  const pattern = arg('pattern') ?? '0*.md';
  const apply = flag('apply') && !flag('dry-run');
  const overwrite = flag('overwrite');
  const allowMissingProducts = flag('allow-missing-products');
  if (!dir) {
    console.error('Thiếu --dir=<thư mục chứa các tệp .md>.');
    return 2;
  }
  console.log(`\n=== NHẬP BÀI CẨM NANG SỨC KHOẺ ${apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'} ===`);
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, allowRemote: flag('allow-remote'), confirmDb: arg('confirm-db') });
  console.log(`DB đích: ${target.label}`);
  console.log(`Thư mục: ${dir} (mẫu ${pattern})\n`);

  const re = patternRe(pattern);
  const files = readdirSync(dir)
    .filter((f) => re.test(f))
    .sort();
  if (files.length === 0) {
    console.error('Không có tệp nào khớp.');
    return 2;
  }

  const articles: ParsedHealthArticle[] = [];
  let bad = 0;
  for (const f of files) {
    try {
      articles.push(parseHealthArticle(readFileSync(join(dir, f), 'utf8'), f));
    } catch (e) {
      bad += 1;
      if (e instanceof HealthImportError) console.error(`✗ ${f}\n${e.problems.map((p) => `    - ${p}`).join('\n')}`);
      else console.error(`✗ ${f}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const dupSlugs = articles.map((a) => a.slug).filter((s, i, all) => all.indexOf(s) !== i);
  if (dupSlugs.length) {
    bad += 1;
    console.error(`✗ slug trùng giữa các tệp: ${[...new Set(dupSlugs)].join(', ')}`);
  }
  if (bad > 0) {
    console.error(`\nDỪNG: ${bad} lỗi ở tệp; chưa đụng tới DB.`);
    return 2;
  }

  const prisma = new PrismaClient(guardedPrismaOptions(target));
  let stopped = false;
  const counts = { create: 0, update: 0, unchanged: 0, skip: 0, written: 0, raced: 0, failed: 0 };
  try {
    console.log(formatFingerprint(await dbFingerprint(prisma, 'articles'), 'articles'));
    console.log('');
    const existing = new Map(
      (
        await prisma.article.findMany({
          where: { slug: { in: articles.map((a) => a.slug) } },
          select: { slug: true, status: true, updatedAt: true, updatedById: true, title: true, description: true, bodyHtml: true, productIds: true, sources: true },
        })
      ).map((r) => [r.slug, r]),
    );
    const wantedIds = [...new Set(articles.flatMap((a) => a.productIds))];
    const found = new Map<string, ProductInfo>(
      (await prisma.product.findMany({ where: { id: { in: wantedIds } }, select: { id: true, isActive: true, approvalStatus: true } })).map((p) => [p.id, p]),
    );
    const productIssues = productProblems(wantedIds, found);
    const usable = (id: string) => productProblems([id], found).length === 0;

    const plan = articles.map((parsed) => {
      const a: ParsedHealthArticle = { ...parsed, productIds: parsed.productIds.filter(usable) };
      const old = existing.get(a.slug);
      return { a, old, action: planHealthImport(a, old, overwrite) };
    });

    for (const { a, old, action } of plan) {
      counts[action.kind] += 1;
      const word = { create: 'TẠO MỚI (nháp)', update: 'CẬP NHẬT (nháp)', unchanged: 'không đổi', skip: 'BỎ QUA' }[action.kind];
      console.log(`• ${a.slug} → ${word}${action.kind === 'skip' ? `: ${action.reason}` : ''}`);
      console.log(`    Tệp: ${a.file}; tiêu đề: ${a.title}`);
      console.log(`    Thân bài: ${a.bodyHtml.length} ký tự; nguồn: ${a.sources.length}; sản phẩm gắn: ${a.productIds.length}`);
      if (action.kind === 'create' || action.kind === 'update') for (const l of describeImport(a, action.kind === 'create' ? undefined : old)) console.log(`    ${l}`);
      for (const w of a.warnings) console.log(`    CẢNH BÁO: ${w}`);
    }
    if (productIssues.length) {
      console.log(`\nSản phẩm gắn có vấn đề (${productIssues.length}):`);
      for (const p of productIssues) console.log(`  - ${p}`);
      if (apply && !allowMissingProducts) {
        console.error('\nDỪNG: --apply từ chối khi sản phẩm gắn thiếu hoặc không hoạt động/đã duyệt. Sửa tệp, hoặc thêm --allow-missing-products để bỏ các id lỗi.');
        stopped = true;
        return 2;
      }
    }

    if (apply) {
      for (const { a, old, action } of plan) {
        if (action.kind !== 'create' && action.kind !== 'update') continue;
        const data = {
          title: a.title,
          description: a.description,
          bodyHtml: a.bodyHtml,
          sources: a.sources.map((s) => ({ label: s.label, url: s.url })),
          productIds: a.productIds,
          status: 'DRAFT' as const,
          publishedAt: null,
        };
        try {
          if (action.kind === 'create') {
            await prisma.article.create({ data: { slug: a.slug, ...data, createdById: null, updatedById: null } });
            counts.written += 1;
            console.log(`  ${a.slug}: ĐÃ GHI (tạo)`);
          } else {
            const r = await prisma.article.updateMany({ where: { slug: a.slug, status: old!.status as ArticleStatus, updatedAt: old!.updatedAt }, data: { ...data, contentUpdatedAt: new Date() } });
            if (r.count === 0) {
              counts.raced += 1;
              console.log(`  ${a.slug}: bỏ qua: bị sửa đồng thời`);
            } else {
              counts.written += 1;
              console.log(`  ${a.slug}: ĐÃ GHI (cập nhật)`);
            }
          }
        } catch (e) {
          if ((e as { code?: string }).code === 'P2002') {
            counts.raced += 1;
            console.log(`  ${a.slug}: bỏ qua: bị tạo đồng thời`);
          } else {
            counts.failed += 1;
            console.error(`  ${a.slug}: LỖI ${e instanceof Error ? e.message.split('\n').slice(-1)[0] : String(e)}`);
          }
        }
      }
    }
    return counts.failed > 0 ? 1 : 0;
  } finally {
    console.log(`\nTổng: tạo ${counts.create}, cập nhật ${counts.update}, không đổi ${counts.unchanged}, bỏ qua ${counts.skip}.`);
    if (apply && !stopped) console.log(`Đã ghi ${counts.written}, bỏ qua do đồng thời ${counts.raced}, lỗi ${counts.failed}.`);
    if (stopped) console.log('DỪNG, chưa ghi gì.');
    else console.log(apply ? 'Mọi bài ở trạng thái NHÁP: khách chưa thấy. Đăng ở /admin/cam-nang sau khi chủ duyệt.' : 'DRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=<DB đích> để ghi.');
    await prisma.$disconnect();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    if (err instanceof DbTargetError) console.error(err.message);
    else console.error(err);
    process.exitCode = exitCodeFor(err);
  });
