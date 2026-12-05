import { describe, expect, it, vi } from 'vitest';
import { ReviewUploadSignError, parseSignedReviewUpload, signerWhenEnabled, signedUploadEndpoint, signedUploadFields, trySign, type SignedReviewUpload } from './review-upload-sign';

const OK = { enabled: true, cloudName: 'tubutree', apiKey: '123', timestamp: 1700000000, publicId: 'reviews/tag/o1/abc', signature: 'deadbeef', resourceType: 'image', overwrite: 'false', allowedFormats: 'jpg,png' };

describe('parseSignedReviewUpload', () => {
  it('phản hồi đúng kiểu và đúng loại: nhận', () => {
    expect(parseSignedReviewUpload(OK, 'image')).toEqual({ cloudName: 'tubutree', apiKey: '123', timestamp: 1700000000, publicId: 'reviews/tag/o1/abc', signature: 'deadbeef', resourceType: 'image', overwrite: 'false', allowedFormats: 'jpg,png' });
  });
  it('enabled:false, sai loại, thiếu/sai kiểu trường, rác: null (tải kiểu cũ)', () => {
    for (const v of [{ enabled: false }, null, undefined, 'x', 5, { ...OK, resourceType: 'video' }, { ...OK, enabled: 'true' }, { ...OK, signature: '' }, { ...OK, timestamp: '1' }, { ...OK, apiKey: undefined }, { ...OK, overwrite: undefined }, { ...OK, allowedFormats: '' }]) {
      expect(parseSignedReviewUpload(v, 'image')).toBeNull();
    }
  });
  it('không chuyển api secret nào vào kết quả', () => {
    expect(JSON.stringify(parseSignedReviewUpload({ ...OK, apiSecret: 'S3CR3T' }, 'image'))).not.toContain('S3CR3T');
  });
});

describe('signedUploadFields / signedUploadEndpoint', () => {
  const s = parseSignedReviewUpload(OK, 'image') as SignedReviewUpload;
  it('trường biểu mẫu thay upload_preset và có đủ api_key, timestamp, public_id, signature', () => {
    expect(signedUploadFields(s)).toEqual({ api_key: '123', timestamp: '1700000000', public_id: 'reviews/tag/o1/abc', signature: 'deadbeef', overwrite: 'false', allowed_formats: 'jpg,png' });
    expect(signedUploadFields(s)).not.toHaveProperty('upload_preset');
  });
  it('địa chỉ tải theo cloud và loại tài nguyên', () => {
    expect(signedUploadEndpoint(s)).toBe('https://api.cloudinary.com/v1_1/tubutree/image/upload');
    expect(signedUploadEndpoint({ ...s, resourceType: 'video' })).toBe('https://api.cloudinary.com/v1_1/tubutree/video/upload');
  });
});

describe('trySign', () => {
  it('không có signer, signer trả null, hoặc API cũ chưa có đường dẫn (404/405): null; signer trả chữ ký: giữ nguyên', async () => {
    const s = parseSignedReviewUpload(OK, 'image')!;
    await expect(trySign(undefined, 'image')).resolves.toBeNull();
    await expect(trySign(vi.fn().mockRejectedValue({ status: 404 }), 'image')).resolves.toBeNull();
    await expect(trySign(vi.fn().mockRejectedValue({ response: { status: 405 } }), 'image')).resolves.toBeNull();
    await expect(trySign(vi.fn().mockResolvedValue(null), 'image')).resolves.toBeNull();
    await expect(trySign(vi.fn().mockResolvedValue(s), 'image')).resolves.toBe(s);
  });

  it('lỗi khác (mạng, 400, 429, 5xx) ném ReviewUploadSignError, 429 đánh dấu limited, không im lặng quay về tải kiểu cũ', async () => {
    for (const [err, limited] of [[new Error('net'), false], [{ status: 400 }, false], [{ response: { status: 500 } }, false], [{ status: 429 }, true], [{ response: { status: 429 } }, true]] as const) {
      const e = await trySign(vi.fn().mockRejectedValue(err), 'video').catch((x) => x);
      expect(e).toBeInstanceOf(ReviewUploadSignError);
      expect((e as ReviewUploadSignError).limited).toBe(limited);
    }
  });
});

describe('signerWhenEnabled (cờ tắt thì không gọi API ký)', () => {
  const signer = vi.fn(async () => null);
  it('cấu hình báo false: không có signer, nên không gọi API và tải bằng preset', async () => {
    expect(signerWhenEnabled(false, signer)).toBeUndefined();
    expect(await trySign(signerWhenEnabled(false, signer), 'video')).toBeNull();
    expect(signer).not.toHaveBeenCalled();
  });
  it('true hoặc thiếu (API cũ, cấu hình chưa tải): giữ signer như trước', () => {
    expect(signerWhenEnabled(true, signer)).toBe(signer);
    expect(signerWhenEnabled(undefined, signer)).toBe(signer);
  });
  it('không có signer thì vẫn không có', () => {
    expect(signerWhenEnabled(true, undefined)).toBeUndefined();
  });
});
