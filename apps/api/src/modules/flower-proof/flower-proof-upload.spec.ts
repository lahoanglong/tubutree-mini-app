import { isOwnedFlowerProofUpload, signFlowerProofUpload } from './flower-proof-upload';
import { cloudinarySignature, ownerTag } from '../reviews/review-upload';
import { packingCodeSegment } from '../staff/packing/packing-upload';

const CFG = { cloudName: 'demo', apiKey: 'key123', apiSecret: 'sekret', secret: 's'.repeat(40) };
const urlFor = (owner: string, code: string, file = 'abcd1234EFGH.jpg', ver = 'v1700000000/') =>
  `https://res.cloudinary.com/demo/image/upload/${ver}flower-proof/${ownerTag(owner, CFG.secret)}/${packingCodeSegment(code)}/${file}`;
const ctx = { ownerId: 'u1', code: 'TT2612180001', cloudName: 'demo', secret: CFG.secret };

describe('flower-proof-upload', () => {
  it('ký đúng chuẩn Cloudinary, public_id không lộ id chủ gian hàng và không lộ khoá bí mật', () => {
    const s = signFlowerProofUpload(CFG, { ownerId: 'u1', code: 'TT26.12/18' }, new Date('2026-12-18T00:00:00Z'), () => 'RANDOM1234');
    expect(s.publicId).toBe(`flower-proof/${ownerTag('u1', CFG.secret)}/TT26_12_18/RANDOM1234`);
    expect(s.publicId).not.toContain('u1/');
    expect(s.signature).toBe(cloudinarySignature({ public_id: s.publicId, timestamp: s.timestamp, overwrite: 'false', allowed_formats: 'jpg,jpeg,png,webp,heic' }, CFG.apiSecret));
    expect(JSON.stringify(s)).not.toContain('sekret');
  });

  it('nhận URL do chính chủ tải cho chính đơn (có hoặc không có phiên bản)', () => {
    expect(isOwnedFlowerProofUpload(urlFor('u1', ctx.code), ctx)).toBe(true);
    expect(isOwnedFlowerProofUpload(urlFor('u1', ctx.code, 'abcd1234EFGH.webp', ''), ctx)).toBe(true);
  });

  it.each([
    ['chủ khác', urlFor('u2', ctx.code)],
    ['đơn khác', urlFor('u1', 'TT9999999999')],
    ['thư mục đóng gói', urlFor('u1', ctx.code).replace('/flower-proof/', '/packing/')],
    ['cloud khác', urlFor('u1', ctx.code).replace('/demo/', '/evil/')],
    ['host lạ', urlFor('u1', ctx.code).replace('res.cloudinary.com', 'evil.com')],
    ['http', urlFor('u1', ctx.code).replace('https', 'http')],
    ['có query', `${urlFor('u1', ctx.code)}?x=1`],
    ['đoạn biến đổi', urlFor('u1', ctx.code).replace('/upload/', '/upload/l_text:evil/')],
    ['đuôi svg', urlFor('u1', ctx.code, 'abcd1234EFGH.svg')],
    ['video', urlFor('u1', ctx.code).replace('/image/', '/video/')],
    ['tên quá ngắn', urlFor('u1', ctx.code, 'ab.jpg')],
    ['không phải chuỗi', 42],
    ['rỗng', ''],
  ])('từ chối: %s', (_n, v) => {
    expect(isOwnedFlowerProofUpload(v, ctx)).toBe(false);
  });
});
