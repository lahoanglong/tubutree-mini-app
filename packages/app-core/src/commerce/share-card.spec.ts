import { describe, expect, it } from 'vitest';
import { eventShareCard, productShareCard, sharePriceLine, shareThumbnailUrl } from './share-card';
import { SHARE_DESCRIPTION_MAX, SHARE_TITLE_MAX } from './share-offer';

const OFFER = { amount: 30_000, minOrder: 199_000 };

describe('sharePriceLine', () => {
  it('giá thường', () => expect(sharePriceLine(129_000, null)).toBe('129.000đ'));
  it('có giá gạch cao hơn: nêu % giảm và giá cũ', () =>
    expect(sharePriceLine(129_000, 160_000)).toBe('129.000đ (giảm 19%, giá cũ 160.000đ)'));
  it('giá gạch bằng hoặc thấp hơn giá bán: bỏ phần giảm', () => {
    expect(sharePriceLine(129_000, 129_000)).toBe('129.000đ');
    expect(sharePriceLine(129_000, 100_000)).toBe('129.000đ');
  });
  it('giảm dưới 1% vẫn khớp huy hiệu trang: giảm 1%, không bao giờ 0%', () => expect(sharePriceLine(99_999, 100_000)).toBe('99.999đ (giảm 1%, giá cũ 100.000đ)'));
  it('giảm gần 100% bị kẹp 99% như huy hiệu trang', () => expect(sharePriceLine(1_000, 300_000)).toBe('1.000đ (giảm 99%, giá cũ 300.000đ)'));
  it.each([0, -5, NaN, Infinity, null, undefined])('giá %p không hợp lệ: rỗng, không in 0đ', (p) =>
    expect(sharePriceLine(p as number, 100_000)).toBe(''),
  );
});

describe('productShareCard', () => {
  it('mô tả: giá trước, ưu đãi khách mới, rồi mô tả sản phẩm', () => {
    const c = productShareCard({ name: 'Túi vải', price: 129_000, compareAt: 160_000, description: 'Bền, giặt được', offer: OFFER });
    expect(c.title).toBe('Túi vải');
    expect(c.description.startsWith('129.000đ (giảm 19%, giá cũ 160.000đ). ')).toBe(true);
    expect(c.description).toContain('30.000đ');
    expect(c.description.endsWith('Bền, giặt được')).toBe(true);
  });
  it('không có giá: chỉ ưu đãi và mô tả', () => {
    const c = productShareCard({ name: 'A', price: 0, description: 'mô tả' });
    expect(c.description.startsWith('0')).toBe(false);
    expect(c.description).toContain('mô tả');
  });
  it('mô tả dài bị cắt, giá và ưu đãi còn nguyên, tổng không vượt giới hạn zmp-sdk', () => {
    const c = productShareCard({ name: 'A', price: 50_000, description: 'x'.repeat(2000), offer: OFFER });
    expect(c.description.length).toBeLessThanOrEqual(SHARE_DESCRIPTION_MAX);
    expect(c.description.startsWith('50.000đ. ')).toBe(true);
    expect(c.description).toContain('30.000đ');
  });
  it('tên dài bị cắt ở 100 ký tự, khoảng trắng thừa được gộp', () => {
    expect(productShareCard({ name: 'a'.repeat(300) }).title.length).toBeLessThanOrEqual(SHARE_TITLE_MAX);
    expect(productShareCard({ name: '  Túi   vải \n xanh ' }).title).toBe('Túi vải xanh');
  });
});

describe('eventShareCard', () => {
  it('ưu đãi khách mới đứng đầu mô tả', () => {
    const c = eventShareCard('Vòng Quay Giáng Sinh', 'Quay nhận quà cùng mình nhé!', { newCustomer: { welcomeVoucher: OFFER } });
    expect(c.title).toBe('Vòng Quay Giáng Sinh');
    expect(c.description).toContain('30.000đ');
    expect(c.description.endsWith('Quay nhận quà cùng mình nhé!')).toBe(true);
  });
  it('chưa có số ưu đãi: câu không số, không đoán con số', () => {
    expect(eventShareCard('T', 'x', null).description).not.toMatch(/\d/);
  });
});

describe('shareThumbnailUrl', () => {
  it('giữ URL http(s), bỏ khoảng trắng', () => expect(shareThumbnailUrl(' https://cdn.x/a.jpg ')).toBe('https://cdn.x/a.jpg'));
  it('khoảng trắng trong đường dẫn được mã hoá', () => expect(shareThumbnailUrl('https://cdn.x/a b.jpg')).toBe('https://cdn.x/a%20b.jpg'));
  it('//cdn thành https', () => expect(shareThumbnailUrl('//cdn.x/a.jpg')).toBe('https://cdn.x/a.jpg'));
  it.each(['', '   ', null, undefined, '/uploads/a.jpg', 'data:image/png;base64,AA', 'javascript:alert(1)', 'not a url'])(
    '%p: null để dùng ảnh mặc định',
    (v) => expect(shareThumbnailUrl(v as string)).toBeNull(),
  );
});
