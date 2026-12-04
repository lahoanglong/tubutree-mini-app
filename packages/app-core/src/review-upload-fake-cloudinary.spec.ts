import { describe, expect, it, vi } from 'vitest';
import { uploadCloudinaryVideo, videoUploadCopy, VideoUploadError } from './cloudinary-video';
import { parseSignedReviewUpload } from './review-upload-sign';

/**
 * Cloudinary giả theo đúng luật của máy chủ khi bật `reviews.upload_signed_required`: video tải bằng preset không ký thì nằm ngoài vùng của khách
 * và bị từ chối lúc gửi đánh giá. Spec đếm số lượt tải KHÔNG ký lọt tới Cloudinary: phải bằng 0 trong mọi tình huống xin chữ ký lỗi.
 */
function fakeCloudinary() {
  const uploads: { signed: boolean; publicId: string | null }[] = [];
  const fetchImpl = vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
    const body = init!.body as FormData;
    const signed = body.get('signature') !== null;
    uploads.push({ signed, publicId: (body.get('public_id') as string | null) ?? null });
    return { ok: true, json: async () => ({ secure_url: `https://res.cloudinary.com/demo/video/upload/${signed ? 'reviews-video/tag/o1/abc' : 'preset-zone/x'}.mp4`, duration: 5 }) } as unknown as Response;
  });
  return { uploads, fetchImpl };
}
const CFG = { cloudName: 'demo', uploadPreset: 'unsigned' };
const file = () => new Blob([new Uint8Array(1024)], { type: 'video/mp4' });
const SIGNED = { enabled: true, cloudName: 'demo', apiKey: '1', timestamp: 1700000000, publicId: 'reviews-video/tag/o1/abc', signature: 'sig', resourceType: 'video', overwrite: 'false', allowedFormats: 'mp4' };

describe('tải video đánh giá với Cloudinary giả (chữ ký bắt buộc)', () => {
  it('có chữ ký: một lượt tải có ký, vào vùng của khách', async () => {
    const { uploads, fetchImpl } = fakeCloudinary();
    await uploadCloudinaryVideo(file(), CFG, { fetchImpl, sign: async (k) => parseSignedReviewUpload(SIGNED, k) });
    expect(uploads).toEqual([{ signed: true, publicId: 'reviews-video/tag/o1/abc' }]);
  });

  it.each([
    ['429', { status: 429 }, videoUploadCopy.signLimited],
    ['400', { status: 400 }, videoUploadCopy.signFailed],
    ['500', { response: { status: 500 } }, videoUploadCopy.signFailed],
    ['mạng', new Error('offline'), videoUploadCopy.signFailed],
  ])('xin chữ ký lỗi %s: 0 lượt tải không ký lọt tới Cloudinary, khách được báo thử lại', async (_n, err, copy) => {
    const { uploads, fetchImpl } = fakeCloudinary();
    const e = await uploadCloudinaryVideo(file(), CFG, { fetchImpl, sign: async () => Promise.reject(err) }).catch((x) => x);
    expect(e).toBeInstanceOf(VideoUploadError);
    expect((e as Error).message).toBe(copy);
    expect(uploads).toHaveLength(0);
  });

  it('thử lại sau khi hết giới hạn: lượt kế tiếp có chữ ký thì tải bình thường', async () => {
    const { uploads, fetchImpl } = fakeCloudinary();
    let n = 0;
    const sign = async (k: 'image' | 'video') => {
      if (n++ === 0) throw { status: 429 };
      return parseSignedReviewUpload(SIGNED, k);
    };
    await expect(uploadCloudinaryVideo(file(), CFG, { fetchImpl, sign })).rejects.toBeInstanceOf(VideoUploadError);
    await uploadCloudinaryVideo(file(), CFG, { fetchImpl, sign });
    expect(uploads.map((u) => u.signed)).toEqual([true]);
  });
});
