import { BadRequestException } from '@nestjs/common';
import { cleanShopReply, HELPFUL_DAILY_CAP, REVIEW_HELPFUL_ENABLED_KEY, REVIEW_SHOP_REPLY_ENABLED_KEY, SHOP_REPLY_MAX } from './review-feedback';

describe('cleanShopReply', () => {
  it('bỏ thẻ HTML, cắt khoảng trắng đầu cuối, gộp dòng trống thừa; giữ chữ thuần', () => {
    expect(cleanShopReply('  <b>Cảm ơn</b> bạn nhé <script>alert(1)</script>!  ')).toBe('Cảm ơn bạn nhé alert(1)!');
    expect(cleanShopReply('Dòng 1\r\n\r\n\r\n\r\nDòng 2')).toBe('Dòng 1\n\nDòng 2');
  });
  it('thẻ lồng không còn sót thẻ sau một lượt gỡ; liên kết rút gọn bị từ chối', () => {
    expect(cleanShopReply('<<a>script>alert(1)<</a>/script>')).not.toMatch(/<\/?script>/);
    expect(() => cleanShopReply('xem bit.ly/abc')).toThrow('Chưa hỗ trợ đường dẫn');
    expect(() => cleanShopReply('vào tinyurl.com/x')).toThrow('Chưa hỗ trợ đường dẫn');
  });
  it('rỗng, chỉ dấu cách, chỉ thẻ, không phải chuỗi: từ chối', () => {
    for (const v of ['', '   ', '<p></p>', '\n\t', undefined, null, 5]) expect(() => cleanShopReply(v)).toThrow(BadRequestException);
  });
  it('đúng 1.000 ký tự nhận, 1.001 từ chối với câu nói rõ giới hạn', () => {
    expect(cleanShopReply('a'.repeat(SHOP_REPLY_MAX))).toHaveLength(SHOP_REPLY_MAX);
    expect(() => cleanShopReply('a'.repeat(SHOP_REPLY_MAX + 1))).toThrow('Tối đa 1.000 ký tự.');
  });
  it('đường dẫn ngoài (http, www, tên miền trần) bị từ chối với câu hướng dẫn; chữ có dấu chấm thường vẫn nhận', () => {
    for (const v of ['xem https://x.vn', 'vào www.abc.com', 'mua tại shop.vn ạ', 'liên hệ abc.com/vn', 'HTTP://EVIL.IO']) {
      expect(() => cleanShopReply(v)).toThrow('Chưa hỗ trợ đường dẫn trong phản hồi.');
    }
    expect(cleanShopReply('Cảm ơn bạn. Chúc bạn dùng vui 5.0 sao nhé.')).toContain('5.0 sao');
  });
  it('khoá cờ và trần ngày', () => {
    expect(REVIEW_HELPFUL_ENABLED_KEY).toBe('reviews.helpful_enabled');
    expect(REVIEW_SHOP_REPLY_ENABLED_KEY).toBe('reviews.shop_reply_enabled');
    expect(HELPFUL_DAILY_CAP).toBe(300);
  });
});
