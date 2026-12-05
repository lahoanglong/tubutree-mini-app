import { createHash } from 'node:crypto';
import { cloudinarySignature, isOwnedReviewUpload, ownerTag, readReviewUploadConfig, signReviewUpload, type ReviewUploadConfig } from './review-upload';

const CFG: ReviewUploadConfig = { cloudName: 'tubutree', apiKey: '123456789012345', apiSecret: 'api-secret', secret: 'owner-secret-0123456789-abcdefghij-XYZ' };
const NOW = new Date('2026-12-04T05:00:00.000Z');
const ctx = (userId: string, orderId?: string) => ({ userId, orderId, cloudName: CFG.cloudName, secret: CFG.secret });
const urlOf = (publicId: string, o: { kind?: 'image' | 'video'; cloud?: string; pre?: string; ext?: string } = {}) =>
  `https://res.cloudinary.com/${o.cloud ?? 'tubutree'}/${o.kind ?? 'image'}/upload/${o.pre ?? ''}${publicId}${o.ext ?? '.jpg'}`;

describe('readReviewUploadConfig', () => {
  const full = { CLOUDINARY_CLOUD_NAME: 'tubutree', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', REVIEW_UPLOAD_SECRET: 'r'.repeat(32) };
  it('đủ bốn biến mới có cấu hình; thiếu hoặc trống một biến thì null (tính năng tắt êm, luồng cũ giữ nguyên)', () => {
    expect(readReviewUploadConfig(full)).toEqual({ cloudName: 'tubutree', apiKey: 'k', apiSecret: 's', secret: 'r'.repeat(32) });
    for (const k of Object.keys(full)) {
      expect(readReviewUploadConfig({ ...full, [k]: undefined })).toBeNull();
      expect(readReviewUploadConfig({ ...full, [k]: '  ' })).toBeNull();
    }
  });
  it('W401: REVIEW_UPLOAD_SECRET rỗng (PROD hiện để rỗng) thì tắt êm (null), không ném lỗi', () => {
    expect(readReviewUploadConfig({ ...full, REVIEW_UPLOAD_SECRET: '' })).toBeNull();
    expect(readReviewUploadConfig({ ...full, REVIEW_UPLOAD_SECRET: '   ' })).toBeNull();
    const { REVIEW_UPLOAD_SECRET: _omit, ...without } = full;
    expect(readReviewUploadConfig(without)).toBeNull();
  });
  it('khoá băm REVIEW_UPLOAD_SECRET ngắn hơn 32 ký tự thì tắt êm (null); đúng 32 thì dùng được', () => {
    expect(readReviewUploadConfig({ ...full, REVIEW_UPLOAD_SECRET: 'r'.repeat(31) })).toBeNull();
    expect(readReviewUploadConfig({ ...full, REVIEW_UPLOAD_SECRET: 'r'.repeat(32) })?.secret).toBe('r'.repeat(32));
  });
});

describe('cloudinarySignature', () => {
  it('khớp vector mẫu của tài liệu Cloudinary (Signing requests): tham số xếp theo chữ cái, nối &, cộng api_secret, sha1', () => {
    expect(cloudinarySignature({ timestamp: 1315060510, public_id: 'sample_image', eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop' }, 'abcd')).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
    expect(cloudinarySignature({ timestamp: 1315060510, public_id: 'sample_image' }, 'abcd')).toBe(createHash('sha1').update('public_id=sample_image&timestamp=1315060510abcd').digest('hex'));
  });
});

describe('ownerTag / signReviewUpload', () => {
  it('nhãn ổn định, 16 ký tự url-safe, khác nhau theo người và theo khoá, không chứa userId thô', () => {
    const t = ownerTag('user-1', 'k');
    expect(t).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(ownerTag('user-1', 'k')).toBe(t);
    expect(ownerTag('user-2', 'k')).not.toBe(t);
    expect(ownerTag('user-1', 'k2')).not.toBe(t);
    expect(t).not.toContain('user-1');
  });

  it('cấp chữ ký cho đúng public_id (ảnh: reviews/, video: reviews-video/), không lộ userId, có ngẫu nhiên mỗi lượt', () => {
    const s = signReviewUpload(CFG, { userId: 'u1', orderId: 'ord1', kind: 'image' }, NOW, () => 'AbCdEfGhIjKl');
    expect(s).toMatchObject({ cloudName: 'tubutree', apiKey: CFG.apiKey, timestamp: Math.floor(NOW.getTime() / 1000), resourceType: 'image' });
    expect(s.publicId).toBe(`reviews/${ownerTag('u1', CFG.secret)}/ord1/AbCdEfGhIjKl`);
    // Ký cả overwrite=false và allowed_formats: client phải gửi đúng các giá trị này.
    expect(s).toMatchObject({ overwrite: 'false', allowedFormats: 'jpg,jpeg,png,webp,heic' });
    expect(s.signature).toBe(cloudinarySignature({ public_id: s.publicId, timestamp: s.timestamp, overwrite: 'false', allowed_formats: s.allowedFormats }, CFG.apiSecret));
    expect(JSON.stringify(s)).not.toContain('u1');
    expect(JSON.stringify(s)).not.toContain(CFG.apiSecret);
    expect(JSON.stringify(s)).not.toContain(CFG.secret);
    const v = signReviewUpload(CFG, { userId: 'u1', kind: 'video' }, NOW, () => 'AbCdEfGhIjKl');
    expect(v.publicId).toBe(`reviews-video/${ownerTag('u1', CFG.secret)}/noorder/AbCdEfGhIjKl`);
    expect(signReviewUpload(CFG, { userId: 'u1', kind: 'image' }).publicId).not.toBe(signReviewUpload(CFG, { userId: 'u1', kind: 'image' }).publicId);
  });

  it('orderId lạ (ký tự cấm) bị đổi thành noorder, không chèn được `/` vào public_id', () => {
    const s = signReviewUpload(CFG, { userId: 'u1', orderId: '../x/y', kind: 'image' }, NOW, () => 'AbCdEfGhIjKl');
    expect(s.publicId.split('/')).toHaveLength(4);
    expect(s.publicId).toContain('/noorder/');
  });
});

describe('isOwnedReviewUpload', () => {
  const signed = (userId: string, orderId: string | undefined, kind: 'image' | 'video' = 'image') => signReviewUpload(CFG, { userId, orderId, kind }, NOW, () => 'AbCdEfGhIjKl').publicId;

  it('ảnh do chính user ký cho đúng đơn: nhận (có hoặc không có phiên bản; đuôi jpg/jpeg/png/webp/heic, không phân biệt hoa thường)', () => {
    const id = signed('u1', 'ord1');
    expect(isOwnedReviewUpload(urlOf(id), 'image', ctx('u1', 'ord1'))).toBe(true);
    expect(isOwnedReviewUpload(urlOf(id, { pre: 'v1700000000/' }), 'image', ctx('u1', 'ord1'))).toBe(true);
    for (const ext of ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.JPG']) expect(isOwnedReviewUpload(urlOf(id, { ext }), 'image', ctx('u1', 'ord1'))).toBe(true);
  });

  it('KHÔNG nhận bất kỳ đoạn biến đổi nào (l_/u_ overlay-underlay, fl_layer_apply, cỡ ảnh): chúng cho phép hiện ảnh bất kỳ dưới nhãn của khách (W198 review)', () => {
    const id = signed('u1', 'ord1');
    const other = signed('u2', 'ord1');
    for (const pre of [
      'l_products:victim,w_1.0,h_1.0,fl_relative,c_scale/fl_layer_apply/v1/',
      `u_${other.replace(/\//g, ':')},w_1.0,fl_relative,c_scale/fl_layer_apply/v1/`,
      'l_fetch:aHR0cHM6Ly9ldmlsLmV4YW1wbGUvYS5qcGc=/fl_layer_apply/',
      'c_fill,w_400,q_auto/v1700000000/',
      'c_fill,w_400/',
    ]) {
      expect(isOwnedReviewUpload(urlOf(id, { pre }), 'image', ctx('u1', 'ord1'))).toBe(false);
    }
  });

  it('đuôi tệp: bắt buộc và phải thuộc danh sách (svg/pdf/html/không đuôi bị từ chối; video chỉ mp4/mov/webm)', () => {
    const id = signed('u1', 'ord1');
    for (const ext of ['', '.svg', '.pdf', '.html', '.gif', '.mp4']) expect(isOwnedReviewUpload(urlOf(id, { ext }), 'image', ctx('u1', 'ord1'))).toBe(false);
    const vid = signed('u1', 'ord1', 'video');
    for (const ext of ['.mp4', '.mov', '.webm']) expect(isOwnedReviewUpload(urlOf(vid, { kind: 'video', ext }), 'video', ctx('u1', 'ord1'))).toBe(true);
    for (const ext of ['', '.jpg', '.avi']) expect(isOwnedReviewUpload(urlOf(vid, { kind: 'video', ext }), 'video', ctx('u1', 'ord1'))).toBe(false);
  });

  it('cổng khác (res.cloudinary.com:444) bị từ chối', () => {
    expect(isOwnedReviewUpload(urlOf(signed('u1', 'ord1')).replace('res.cloudinary.com', 'res.cloudinary.com:444'), 'image', ctx('u1', 'ord1'))).toBe(false);
  });

  it('ảnh của user khác, đơn khác, hoặc nhãn bịa: từ chối', () => {
    expect(isOwnedReviewUpload(urlOf(signed('u2', 'ord1')), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(signed('u1', 'ord2')), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf('reviews/AAAAAAAAAAAAAAAA/ord1/AbCdEfGhIjKl'), 'image', ctx('u1', 'ord1'))).toBe(false);
  });

  it('ký chưa chọn đơn (noorder) dùng được cho mọi đơn của chính user, nhưng không phải của người khác', () => {
    expect(isOwnedReviewUpload(urlOf(signed('u1', undefined)), 'image', ctx('u1', 'ord9'))).toBe(true);
    expect(isOwnedReviewUpload(urlOf(signed('u1', undefined)), 'image', ctx('u1'))).toBe(true);
    expect(isOwnedReviewUpload(urlOf(signed('u2', undefined)), 'image', ctx('u1', 'ord9'))).toBe(false);
  });

  it('khi review chưa có đơn đích (orderId rỗng) thì public_id gắn đơn cụ thể không được dùng', () => {
    expect(isOwnedReviewUpload(urlOf(signed('u1', 'ord1')), 'image', ctx('u1'))).toBe(false);
  });

  it('cloud khác, host khác, http, user:pass, query, hash: từ chối', () => {
    const id = signed('u1', 'ord1');
    expect(isOwnedReviewUpload(urlOf(id, { cloud: 'other' }), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(id).replace('res.cloudinary.com', 'evil.com'), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(id).replace('https', 'http'), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(id).replace('https://', 'https://a:b@'), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(`${urlOf(id)}?x=1`, 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(`${urlOf(id)}#x`, 'image', ctx('u1', 'ord1'))).toBe(false);
  });

  it('loại tài nguyên phải khớp: ảnh ký không dùng làm video và ngược lại; ảnh ký ở thư mục video bị từ chối', () => {
    const img = signed('u1', 'ord1', 'image');
    const vid = signed('u1', 'ord1', 'video');
    expect(isOwnedReviewUpload(urlOf(img, { kind: 'video' }), 'video', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(vid, { kind: 'video', ext: '.mp4' }), 'video', ctx('u1', 'ord1'))).toBe(true);
    expect(isOwnedReviewUpload(urlOf(vid, { kind: 'video', ext: '.mp4' }), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(vid), 'image', ctx('u1', 'ord1'))).toBe(false);
  });

  it('đường dẫn lắt léo: thư mục thừa/thiếu, `..`, biến đổi chứa `/`, phiên bản ở giữa, id ngẫu nhiên quá ngắn: từ chối', () => {
    const id = signed('u1', 'ord1');
    expect(isOwnedReviewUpload(urlOf(`a b/${id}`), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(`x/${id}`), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(`reviews/${id}`), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(`${id}/extra`), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(id, { pre: '../' }), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(id, { pre: 'v1/c_fill/' }), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(id, { pre: 'v1/v2/' }), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(`reviews/${ownerTag('u1', CFG.secret)}/ord1/ab`), 'image', ctx('u1', 'ord1'))).toBe(false);
    expect(isOwnedReviewUpload(urlOf(id).replace('/upload/', '/private/'), 'image', ctx('u1', 'ord1'))).toBe(false);
  });

  it('giá trị không phải chuỗi URL, data:, rỗng, quá dài: từ chối', () => {
    for (const v of [undefined, null, 5, '', 'data:image/png;base64,AAAA', 'not a url', `https://res.cloudinary.com/${'a'.repeat(1_100)}`]) {
      expect(isOwnedReviewUpload(v, 'image', ctx('u1', 'ord1'))).toBe(false);
    }
  });
});
