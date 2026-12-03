import { describe, expect, it } from 'vitest';
import { askProductHref, communityReturnTo } from './pdp-qa';
import { safeReturnPath } from './return-to';

describe('communityReturnTo', () => {
  it('có món: giữ hoi và hoiTen đúng như đường dẫn "Đặt câu hỏi" và đi qua safeReturnPath', () => {
    const back = communityReturnTo('nuoc-rua-chen', 'Nước rửa chén Bồ kết');
    expect(back).toBe(askProductHref('nuoc-rua-chen', 'Nước rửa chén Bồ kết'));
    expect(safeReturnPath(back)).toBe(back);
  });

  it('không có món (rỗng, khoảng trắng, null): /cong-dong như cũ', () => {
    for (const slug of [undefined, null, '', '   ']) expect(communityReturnTo(slug, 'Tên')).toBe('/cong-dong');
  });

  it('thiếu tên: chỉ giữ hoi', () => {
    expect(communityReturnTo('nuoc-rua-chen', null)).toBe('/cong-dong?hoi=nuoc-rua-chen');
    expect(communityReturnTo('nuoc-rua-chen', '  ')).toBe('/cong-dong?hoi=nuoc-rua-chen');
  });

  it('tên quá dài (mã hoá quá 512 ký tự): bớt tên, giữ món; món cũng quá dài thì về /cong-dong', () => {
    const longName = 'Nước rửa chén Bồ kết hữu cơ '.repeat(8);
    expect(safeReturnPath(askProductHref('nuoc-rua-chen', longName.trim().slice(0, 160)))).toBeNull();
    expect(communityReturnTo('nuoc-rua-chen', longName)).toBe('/cong-dong?hoi=nuoc-rua-chen');
    expect(communityReturnTo('ê'.repeat(200), 'x')).toBe('/cong-dong');
  });

  it('ký tự đặc biệt trong tên được mã hoá, không làm vỡ tham số', () => {
    const back = communityReturnTo('a-b', 'Xà phòng & nước? #1');
    const url = new URL(back, 'https://x.test');
    expect(url.pathname).toBe('/cong-dong');
    expect(url.searchParams.get('hoiTen')).toBe('Xà phòng & nước? #1');
  });
});
