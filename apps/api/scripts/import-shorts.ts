/**
 * Nhập tệp gốc YouTube Shorts vào kho video của Cẩm nang (bảng `short_videos`, tệp ở Cloudflare R2).
 *
 * Dùng (cần ffmpeg và ffprobe trên máy chạy):
 *   pnpm --filter @tubutree/api clips:import -- --dir <thư mục> [--titles <csv youtubeId,title>] [--dry-run] [--limit N]
 *
 * Mỗi tệp .mp4/.mov/.webm trong thư mục (không đệ quy): ffprobe, bỏ nếu dài hơn 90 giây; nén H.264 720×1280 tối đa, ảnh bìa JPG ở giây 1;
 * tải mp4 + jpg lên R2; tạo `ShortVideo` ở trạng thái NHÁP kèm gợi ý sản phẩm theo tiêu đề. Chưa video nào hiện công khai: ADMIN duyệt và đăng ở /admin/cam-nang.
 * Mã YouTube lấy từ tên tệp nếu tên chứa một mã có trong CSV; trùng mã hoặc trùng dung lượng + thời lượng của tệp nén thì bỏ qua (chạy lại an toàn).
 * Tệp hỏng ghi một dòng LỖI rồi chạy tiếp. Cuối đợt in `đã nhập / bỏ qua / lỗi` và ghi `import-shorts-<thời điểm>.log` vào thư mục đầu vào.
 *
 * Biến môi trường (đặt ở shell): DATABASE_URL, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, VIDEO_PUBLIC_BASE (và R2_ENDPOINT chỉ khi thử với MinIO).
 * `--dry-run` chỉ cần DATABASE_URL (để so trùng và gợi ý sản phẩm), không nén, không tải lên, không ghi DB.
 *
 * Chạy với DATABASE_URL nào thì ghi vào DB đó: in DB và kho đích trước khi chạy. DB không nằm trên máy này (VPS, PROD) thì phải thêm
 * `--confirm-db=<host:port/db>` đúng như dòng "DB đích" in ra, nếu không script dừng.
 */
import { appendFileSync, readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { isLocalDbHost } from '../src/modules/articles/blog-import.core';
import { PUBLIC_PRODUCT_WHERE } from '../src/modules/catalog/public-product';
import { newClipId } from '../src/modules/clips/clip-id';
import { isImportable, logStamp, parseImportArgs, parseTitlesCsv, runImport, summaryLine, type ImportPorts } from '../src/modules/clips/import/import-core';
import { encode, probeSource } from '../src/modules/clips/import/ffmpeg-ports';
import { VideoStorage } from '../src/modules/clips/video-storage.service';

function dbTarget(): { label: string; local: boolean } {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return { label: `${u.hostname}:${u.port || '5432'}${u.pathname}`, local: isLocalDbHost(u.hostname) };
  } catch {
    return { label: '(không đọc được DATABASE_URL)', local: false };
  }
}

async function main(): Promise<void> {
  const args = parseImportArgs(process.argv.slice(2));
  const dir = resolve(args.dir);
  const db = dbTarget();
  const storage = new VideoStorage(new ConfigService(process.env) as never);

  console.log(`\n=== NHẬP SHORTS VÀO CẨM NANG ${args.dryRun ? '(DRY-RUN: không nén, không tải lên, không ghi DB)' : '(sẽ tải lên R2 và ghi DB)'} ===`);
  console.log(`Thư mục: ${dir}`);
  console.log(`DB đích: ${db.label}`);
  if (!args.dryRun && storage.isConfigured()) console.log(`Kho video: ${process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`} / ${process.env.R2_BUCKET ?? ''} → ${process.env.VIDEO_PUBLIC_BASE ?? ''}`);
  console.log('');

  if (!args.dryRun) {
    if (!storage.isConfigured()) {
      console.error('Chưa cấu hình kho video: cần R2_ACCOUNT_ID (hoặc R2_ENDPOINT), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, VIDEO_PUBLIC_BASE.');
      process.exitCode = 2;
      return;
    }
    if (!db.local && args.confirmDb !== db.label) {
      console.error(`DB đích không nằm trên máy này. Kiểm lại đúng DB rồi chạy lại với --confirm-db=${db.label}`);
      process.exitCode = 2;
      return;
    }
  }

  const files = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && isImportable(e.name))
    .map((e) => join(dir, e.name))
    .sort((a, b) => a.localeCompare(b));
  const picked = args.limit ? files.slice(0, args.limit) : files;
  const titles = args.titles ? parseTitlesCsv(readFileSync(resolve(args.titles), 'utf8')) : new Map<string, string>();
  console.log(`${picked.length} tệp video${args.limit && files.length > picked.length ? ` (lấy ${picked.length} trên ${files.length}, theo --limit)` : ''}; ${titles.size} tiêu đề trong CSV\n`);

  const logPath = join(dir, `import-shorts-${logStamp(new Date())}.log`);
  let logWritable = true;
  const log = (line: string) => {
    console.log(line);
    if (!logWritable) return;
    try {
      appendFileSync(logPath, `${line}\n`);
    } catch {
      logWritable = false;
      console.warn(`Không ghi được nhật ký vào ${logPath}`);
    }
  };

  const prisma = new PrismaClient();
  try {
    const products = await prisma.product.findMany({ where: PUBLIC_PRODUCT_WHERE, select: { id: true, name: true, brand: true } });
    const ports: ImportPorts = {
      probeSource,
      encode,
      youtubeIdExists: async (youtubeId) => (await prisma.shortVideo.findUnique({ where: { youtubeId }, select: { id: true } })) !== null,
      signatureExists: async (bytes, durationSec) => (await prisma.shortVideo.findFirst({ where: { bytes, durationSec }, select: { id: true } })) !== null,
      upload: (key, body, contentType) => storage.putObject(key, body, contentType),
      createRecord: async (record) => {
        await prisma.shortVideo.create({ data: { ...record, status: 'DRAFT' } });
      },
      publicUrl: (key) => storage.publicUrl(key),
      newId: newClipId,
      now: () => new Date(),
      log,
    };
    const summary = await runImport(picked, { dryRun: args.dryRun, titles, products }, ports);
    log(`\n${summaryLine(summary, args.dryRun)}`);
    if (logWritable) console.log(`Nhật ký: ${logPath}`);
    if (summary.failed > 0) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
