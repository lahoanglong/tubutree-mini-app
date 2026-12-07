/**
 * Nhập các bài Cẩm nang sức khoẻ (tệp markdown `0*.md` do T4 soạn, chờ chủ duyệt) vào bảng `articles` ở trạng thái NHÁP (không có publishedAt, khách chưa thấy).
 *
 * Dùng:
 *   pnpm --filter @tubutree/api articles:import-health -- --dir=/tmp/waves/tubu/articles --dry-run   # xem việc sẽ làm, KHÔNG ghi DB
 *   pnpm --filter @tubutree/api articles:import-health -- --dir=/tmp/waves/tubu/articles --apply     # ghi vào DB LOCAL (localhost/127.0.0.1/::1)
 *
 * Không có --apply thì luôn là dry-run. Theo slug: chạy lại cho kết quả giống nhau (bài giống hệt: "không đổi"). Bài ĐANG ĐĂNG không bao giờ bị đụng tới; bài chờ duyệt
 * hoặc bài admin đã sửa tay chỉ bị ghi đè khi có --overwrite. Gắn sản phẩm theo `san_pham_gan` (bỏ qua "KHÔNG GẮN"); id không có trong DB bị bỏ và in ra.
 * Phần đầu nội bộ của tệp (ghi_chu_*, owner_checklist) KHÔNG vào nội dung. Dừng (mã 2, không đụng DB) nếu thân bài còn "CẦN DUYỆT", có chữ cấm
 * (dịu nhẹ, kháng khuẩn, diệt khuẩn, tốt nhất, an toàn cho bé, ung thư), có câu bị bộ chặn tuyên bố của Cẩm nang, hoặc tệp thiếu trường bắt buộc.
 *
 * DATABASE_URL không phải máy này thì từ chối, kể cả dry-run, trừ khi có --allow-remote (CHỈ coordinator dùng khi chủ đã duyệt); khi đó --apply còn phải kèm
 * --confirm-db=<host:port/db> đúng như dòng "DB đích" in ra.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { HealthImportError, isLocalDatabaseUrl, parseHealthArticle, planHealthImport, type ParsedHealthArticle } from '../src/modules/articles/health-import.core';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

function dbLabel(): string {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  } catch {
    return '(không đọc được DATABASE_URL)';
  }
}

/** Mẫu tên tệp kiểu "0*.md": chỉ hỗ trợ dấu "*". */
function patternRe(pattern: string): RegExp {
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
}

async function main(): Promise<number> {
  const dir = arg('dir');
  const pattern = arg('pattern') ?? '0*.md';
  const apply = flag('apply') && !flag('dry-run');
  const overwrite = flag('overwrite');
  const allowRemote = flag('allow-remote');
  if (!dir) {
    console.error('Thiếu --dir=<thư mục chứa các tệp .md>.');
    return 2;
  }
  const label = dbLabel();
  console.log(`\n=== NHẬP BÀI CẨM NANG SỨC KHOẺ ${apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'} ===`);
  console.log(`DB đích: ${label}`);
  console.log(`Thư mục: ${dir} (mẫu ${pattern})\n`);

  if (!isLocalDatabaseUrl(process.env.DATABASE_URL) && !allowRemote) {
    console.error('DATABASE_URL không phải máy này (localhost/127.0.0.1/::1): từ chối. Cờ --allow-remote chỉ dành cho coordinator khi chủ đã duyệt.');
    return 2;
  }
  if (apply && allowRemote && !isLocalDatabaseUrl(process.env.DATABASE_URL) && arg('confirm-db') !== label) {
    console.error(`DB từ xa: kiểm lại đúng DB đích rồi chạy lại với --confirm-db=${label}`);
    return 2;
  }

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

  const prisma = new PrismaClient();
  try {
    const existing = new Map(
      (
        await prisma.article.findMany({
          where: { slug: { in: articles.map((a) => a.slug) } },
          select: { slug: true, status: true, updatedById: true, title: true, description: true, bodyHtml: true, productIds: true, sources: true },
        })
      ).map((r) => [r.slug, r]),
    );
    const wantedIds = [...new Set(articles.flatMap((a) => a.productIds))];
    const found = new Set((await prisma.product.findMany({ where: { id: { in: wantedIds } }, select: { id: true } })).map((p) => p.id));

    const counts = { create: 0, update: 0, unchanged: 0, skip: 0 };
    for (const parsed of articles) {
      const missing = parsed.productIds.filter((id) => !found.has(id));
      const a: ParsedHealthArticle = { ...parsed, productIds: parsed.productIds.filter((id) => found.has(id)) };
      const action = planHealthImport(a, existing.get(a.slug), overwrite);
      counts[action.kind] += 1;
      const word = { create: 'TẠO MỚI (nháp)', update: 'CẬP NHẬT (nháp)', unchanged: 'không đổi', skip: 'BỎ QUA' }[action.kind];
      console.log(`• ${a.slug} → ${word}${action.kind === 'skip' ? `: ${action.reason}` : ''}`);
      console.log(`    Tệp: ${a.file}; tiêu đề: ${a.title}`);
      console.log(`    Thân bài: ${a.bodyHtml.length} ký tự; nguồn: ${a.sources.length}; sản phẩm gắn: ${a.productIds.length}${missing.length ? `; id KHÔNG có trong DB (bỏ): ${missing.join(', ')}` : ''}`);
      if (!apply || action.kind === 'unchanged' || action.kind === 'skip') continue;
      const data = {
        title: a.title,
        description: a.description,
        bodyHtml: a.bodyHtml,
        sources: a.sources.map((s) => ({ label: s.label, url: s.url })),
        productIds: a.productIds,
        status: 'DRAFT' as const,
        publishedAt: null,
      };
      if (action.kind === 'create') await prisma.article.create({ data: { slug: a.slug, ...data, createdById: null, updatedById: null } });
      else await prisma.article.update({ where: { slug: a.slug }, data: { ...data, contentUpdatedAt: new Date() } });
      console.log('    ĐÃ GHI');
    }
    console.log(`\nTổng: tạo ${counts.create}, cập nhật ${counts.update}, không đổi ${counts.unchanged}, bỏ qua ${counts.skip}.`);
    console.log(apply ? 'Mọi bài ở trạng thái NHÁP: khách chưa thấy. Đăng ở /admin/cam-nang sau khi chủ duyệt.' : 'DRY-RUN: chưa ghi gì. Thêm --apply để ghi.');
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
