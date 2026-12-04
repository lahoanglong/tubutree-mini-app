import { isClassifierImageUrl, type ClassifierVerdict } from '../ai-advisor/review-image-classifier';
import type { ClassifyInput, ClassifyResult, ClassifySkip } from '../ai-advisor/review-image-classifier.service';

/** Trần ảnh mỗi lô, kẹp cứng dù người gọi xin nhiều hơn (mỗi ảnh là một lượt gọi model). */
export const REVIEW_SUGGEST_BATCH_MAX = 100;

export interface SuggestCandidateReview {
  id: string;
  source: string;
  productName: string;
  variantLabel: string | null;
  images: string[];
  /** Phần tử tương ứng của `images` (URL nguyên văn với ảnh http(s)). */
  imageVersions: string[];
  /** Khoá ảnh đã có dòng đánh giá (AI hoặc người): không chấm lại. */
  assessedKeys: string[];
}

export interface PickedImage {
  reviewId: string;
  imageKey: string;
  imageUrl: string;
  productName: string;
  variantLabel: string | null;
}

/** Chọn ảnh cần chấm: chỉ đánh giá từ sàn, URL CDN sàn, khoá khớp `imageVersions`, chưa có dòng đánh giá. Ảnh APP và data: không bao giờ vào đây. */
export function pickImagesToClassify(reviews: readonly SuggestCandidateReview[], limit: number): PickedImage[] {
  const cap = Math.max(0, Math.min(Math.floor(limit) || 0, REVIEW_SUGGEST_BATCH_MAX));
  const out: PickedImage[] = [];
  const seen = new Set<string>();
  for (const r of reviews) {
    if (r.source === 'APP') continue;
    const done = new Set(r.assessedKeys);
    for (let i = 0; i < r.images.length; i++) {
      if (out.length >= cap) return out;
      const url = r.images[i];
      const key = r.imageVersions[i];
      if (key === undefined || key !== url || !isClassifierImageUrl(url) || done.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push({ reviewId: r.id, imageKey: key, imageUrl: url, productName: r.productName, variantLabel: r.variantLabel });
    }
  }
  return out;
}

export interface SuggestResultRow {
  reviewId: string;
  imageIndex: number;
  verdict: ClassifierVerdict;
  reason: string;
}

export interface SuggestOutcome {
  considered: number;
  classified: number;
  skipped: number;
  skipReasons: Partial<Record<ClassifySkip, number>>;
  written: number;
  recordErrors: number;
  stoppedBy: 'daily_cap' | 'not_configured' | null;
  /** Không mang URL: chỉ id đánh giá, vị trí ảnh, kết luận, lý do. */
  results: SuggestResultRow[];
}

export interface SuggestDeps {
  reviews: readonly SuggestCandidateReview[];
  limit: number;
  classify: (input: ClassifyInput) => Promise<ClassifyResult>;
  /** Vắng = chạy khô, không ghi gì. */
  record?: (input: { reviewId: string; imageKey: string; verdict: ClassifierVerdict; reason: string }) => Promise<unknown>;
}

export async function runReviewImageSuggest(deps: SuggestDeps): Promise<SuggestOutcome> {
  const picks = pickImagesToClassify(deps.reviews, deps.limit);
  const out: SuggestOutcome = { considered: picks.length, classified: 0, skipped: 0, skipReasons: {}, written: 0, recordErrors: 0, stoppedBy: null, results: [] };
  for (const p of picks) {
    const r = await deps.classify({ imageUrl: p.imageUrl, productName: p.productName, variantLabel: p.variantLabel });
    if (!r.ok) {
      out.skipped += 1;
      out.skipReasons[r.skip] = (out.skipReasons[r.skip] ?? 0) + 1;
      if (r.skip === 'daily_cap' || r.skip === 'not_configured') {
        out.stoppedBy = r.skip;
        break;
      }
      continue;
    }
    out.classified += 1;
    const review = deps.reviews.find((x) => x.id === p.reviewId);
    out.results.push({ reviewId: p.reviewId, imageIndex: review ? review.images.indexOf(p.imageUrl) : -1, verdict: r.verdict, reason: r.reason });
    if (deps.record) {
      try {
        await deps.record({ reviewId: p.reviewId, imageKey: p.imageKey, verdict: r.verdict, reason: r.reason });
        out.written += 1;
      } catch {
        out.recordErrors += 1;
      }
    }
  }
  return out;
}
