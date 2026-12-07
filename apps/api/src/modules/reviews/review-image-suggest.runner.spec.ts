import { pickImagesToClassify, REVIEW_SUGGEST_BATCH_MAX, runReviewImageSuggest, type SuggestCandidateReview } from './review-image-suggest.runner';

const SHOP = 'https://down-vn.img.susercontent.com/file/';
const review = (over: Partial<SuggestCandidateReview> = {}): SuggestCandidateReview => ({
  id: 'r1',
  source: 'SHOPEE',
  productName: 'Sữa hạt',
  variantLabel: null,
  images: [`${SHOP}a`, `${SHOP}b`],
  imageVersions: [`${SHOP}a`, `${SHOP}b`],
  assessedKeys: [],
  ...over,
});

describe('pickImagesToClassify', () => {
  it('chỉ ảnh sàn có khoá khớp imageVersions, bỏ ảnh đã chấm', () => {
    const picks = pickImagesToClassify([review({ assessedKeys: [`${SHOP}a`] })], 10);
    expect(picks.map((p) => p.imageKey)).toEqual([`${SHOP}b`]);
  });
  it('bỏ đánh giá APP, ảnh data:, host lạ, Cloudinary', () => {
    const picks = pickImagesToClassify(
      [
        review({ id: 'app', source: 'APP' }),
        review({ id: 'd', images: ['data:image/png;base64,AAAA'], imageVersions: ['abc1234567'] }),
        review({ id: 'e', images: ['https://evil.com/a.jpg'], imageVersions: ['https://evil.com/a.jpg'] }),
        review({ id: 'c', images: ['https://res.cloudinary.com/x/a.jpg'], imageVersions: ['https://res.cloudinary.com/x/a.jpg'] }),
      ],
      10,
    );
    expect(picks).toEqual([]);
  });
  it('khoá ảnh lấy từ imageVersions cùng vị trí; lệch độ dài thì bỏ ảnh thiếu', () => {
    const picks = pickImagesToClassify([review({ images: [`${SHOP}a`, `${SHOP}b`], imageVersions: [`${SHOP}a`] })], 10);
    expect(picks.map((p) => p.imageKey)).toEqual([`${SHOP}a`]);
  });
  it('cùng một URL (trong một đánh giá hay nhiều đánh giá) chỉ chấm một lần', () => {
    const dup = review({ images: [`${SHOP}a`, `${SHOP}a`], imageVersions: [`${SHOP}a`, `${SHOP}a`] });
    const other = review({ id: 'r2', images: [`${SHOP}a`], imageVersions: [`${SHOP}a`] });
    expect(pickImagesToClassify([dup, other], 10)).toHaveLength(1);
  });
  it('trần lô, kẹp ở REVIEW_SUGGEST_BATCH_MAX', () => {
    expect(pickImagesToClassify([review()], 1)).toHaveLength(1);
    const many = Array.from({ length: 300 }, (_, i) => review({ id: `r${i}`, images: [`${SHOP}${i}`], imageVersions: [`${SHOP}${i}`] }));
    expect(pickImagesToClassify(many, 10_000)).toHaveLength(REVIEW_SUGGEST_BATCH_MAX);
    expect(pickImagesToClassify(many, 0)).toHaveLength(0);
  });
});

describe('runReviewImageSuggest', () => {
  const classify = (r: unknown) => jest.fn(async () => r as never);

  it('chạy khô (không có record): chấm, đếm, KHÔNG ghi', async () => {
    const c = classify({ ok: true, verdict: 'SUITABLE', reason: 'ok' });
    const out = await runReviewImageSuggest({ reviews: [review()], limit: 5, classify: c });
    expect(c).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ considered: 2, classified: 2, skipped: 0, written: 0 });
    expect(out.results[0]).toMatchObject({ reviewId: 'r1', verdict: 'SUITABLE' });
  });
  it('AI lỗi: không ghi và đếm bỏ qua theo lý do', async () => {
    const record = jest.fn();
    const out = await runReviewImageSuggest({ reviews: [review()], limit: 5, classify: classify({ ok: false, skip: 'ai' }), record });
    expect(record).not.toHaveBeenCalled();
    expect(out).toMatchObject({ classified: 0, skipped: 2, skipReasons: { ai: 2 } });
  });
  it('có record: ghi từng kết luận; ghi lỗi không làm hỏng lô', async () => {
    const record = jest.fn().mockResolvedValueOnce('written').mockRejectedValueOnce(new Error('x'));
    const out = await runReviewImageSuggest({ reviews: [review()], limit: 5, classify: classify({ ok: true, verdict: 'NEEDS_REVIEW', reason: '' }), record });
    expect(record).toHaveBeenCalledTimes(2);
    expect(out.written).toBe(1);
    expect(out.recordErrors).toBe(1);
  });
  it('hết trần ngày hoặc chưa có khoá AI: dừng cả lô, không chấm tiếp', async () => {
    for (const skip of ['daily_cap', 'not_configured'] as const) {
      const c = classify({ ok: false, skip });
      const out = await runReviewImageSuggest({ reviews: [review()], limit: 5, classify: c });
      expect(c).toHaveBeenCalledTimes(1);
      expect(out.stoppedBy).toBe(skip);
    }
  });
  it('kết quả không mang URL ảnh', async () => {
    const out = await runReviewImageSuggest({ reviews: [review()], limit: 5, classify: classify({ ok: true, verdict: 'SUITABLE', reason: 'ok' }) });
    expect(JSON.stringify(out)).not.toMatch(/susercontent|https?:/);
  });
});
