import { describe, expect, it, vi } from 'vitest';
import { parseSignedReviewUpload, signedUploadEndpoint, signedUploadFields, trySign, type SignedReviewUpload } from './review-upload-sign';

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
  it('không có signer, signer ném lỗi hoặc trả null: null; signer trả chữ ký: giữ nguyên', async () => {
    const s = parseSignedReviewUpload(OK, 'image')!;
    await expect(trySign(undefined, 'image')).resolves.toBeNull();
    await expect(trySign(vi.fn().mockRejectedValue(new Error('net')), 'image')).resolves.toBeNull();
    await expect(trySign(vi.fn().mockResolvedValue(null), 'image')).resolves.toBeNull();
    await expect(trySign(vi.fn().mockResolvedValue(s), 'image')).resolves.toBe(s);
  });
});
