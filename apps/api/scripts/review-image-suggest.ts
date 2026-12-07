/**
 * Chấm thử ảnh đánh giá từ sàn bằng AI vision, CHẠY KHÔ: chỉ đọc DB, gọi model, in kết luận. KHÔNG ghi bảng review_image_assessments hay bảng nào.
 * Gọi model tốn tiền (một lượt mỗi ảnh): cần ANTHROPIC_API_KEY, chủ phải đồng ý chạy.
 *
 *   pnpm --filter @tubutree/api reviews:suggest-images -- --limit 10 --force   (--force: xác nhận chủ đã đồng ý trả phí model)
 *
 * Trần: lô (mặc định 10, tối đa 100) và trần ngày (200 lượt, đếm bằng tệp ~/.tubutree/review-image-suggest-ledger.json).
 * Chỉ ảnh CDN sàn của đánh giá nguồn sàn; ảnh APP, data: và host lạ bị bỏ. In không kèm URL ảnh.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { AnthropicClient } from '../src/modules/ai-advisor/anthropic.client';
import { CLASSIFIER_DAILY_CAP, ReviewImageClassifierService } from '../src/modules/ai-advisor/review-image-classifier.service';
import { fileDailyCounter } from '../src/modules/reviews/review-image-suggest.ledger';
import { runReviewImageSuggest, type SuggestCandidateReview } from '../src/modules/reviews/review-image-suggest.runner';

const LEDGER = join(homedir(), '.tubutree', 'review-image-suggest-ledger.json');

function limitArg(): number {
  const i = process.argv.indexOf('--limit');
  const n = i >= 0 ? Number(process.argv[i + 1]) : 10;
  return Number.isInteger(n) && n > 0 ? n : 10;
}

async function main() {
  if (process.argv.includes('--apply')) {
    console.error('Chưa hỗ trợ --apply: wave này chỉ chạy khô. Ghi kết luận cần lệnh của chủ.');
    process.exit(2);
  }
  if (!process.argv.includes('--force')) {
    console.error('Chạy khô vẫn gọi model và tốn tiền, trong khi cờ reviews.ai_image_suggest_enabled mặc định TẮT. Thêm --force sau khi chủ đồng ý.');
    process.exit(2);
  }
  // Cổng DB chung: chỉ DB local trừ khi có --allow-remote (coordinator, chủ đã duyệt); script CHỈ ĐỌC nên apply: false. Prisma mở đúng URL đã kiểm, không tự đọc .env.
  const target = guardDbTarget(process.env.DATABASE_URL, { apply: false, allowRemote: process.argv.includes('--allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  const classifier = new ReviewImageClassifierService(new AnthropicClient({ get: (k: string) => process.env[k] } as never));
  classifier.dailyCounter = fileDailyCounter(LEDGER, CLASSIFIER_DAILY_CAP);
  try {
    console.log(`DB đích: ${target.label}`);
    console.log(formatFingerprint(await dbFingerprint(prisma, 'reviews'), 'reviews'));
    const limit = limitArg();
    const rows = await prisma.review.findMany({
      where: { source: { not: 'APP' }, isVisible: true, NOT: { images: { isEmpty: true } } },
      select: { id: true, source: true, images: true, imageVersions: true, variantLabel: true, product: { select: { name: true } }, imageAssessments: { select: { imageKey: true } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const reviews: SuggestCandidateReview[] = rows.map((r) => ({
      id: r.id,
      source: r.source,
      productName: r.product.name,
      variantLabel: r.variantLabel,
      images: r.images,
      imageVersions: r.imageVersions,
      assessedKeys: r.imageAssessments.map((a) => a.imageKey),
    }));
    const out = await runReviewImageSuggest({ reviews, limit, classify: (i) => classifier.classify(i) });
    console.log(`CHẠY KHÔ (không ghi): xét ${out.considered}, chấm ${out.classified}, bỏ qua ${out.skipped}${out.stoppedBy ? ` (dừng vì ${out.stoppedBy})` : ''}`);
    if (out.skipped > 0) console.log('Bỏ qua theo lý do:', JSON.stringify(out.skipReasons));
    for (const r of out.results) console.log(`${r.verdict.padEnd(12)} đánh giá ${r.reviewId} ảnh #${r.imageIndex + 1}: ${r.reason}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  // Lỗi của cổng DB nói rõ lý do (không chứa bí mật); lỗi khác chỉ in tên để không lộ dữ liệu.
  console.error(e instanceof DbTargetError ? e.message : `Lỗi: ${e instanceof Error ? e.name : 'unknown'}`);
  process.exit(exitCodeFor(e));
});
