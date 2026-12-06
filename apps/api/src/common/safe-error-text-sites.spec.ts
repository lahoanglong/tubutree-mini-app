import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Các tệp đã chuyển sang safeErrorText (P-T-302c): lỗi Prisma mang giá trị cột (SĐT, địa chỉ) trong message, nên không được ghép
 * `err.message` thô vào log. Test này giữ cho chỗ mới thêm không quay lại cách cũ.
 */
const FILES = ['modules/checkout/checkout.service.ts', 'modules/flash-sale/flash-sale.service.ts', 'modules/integrations/mss/mss-order-event.fallback.ts'];
const RAW = /\$\{(?:err|original|e) instanceof Error \? (?:err|original|e)\.message/;

describe('log lỗi dùng safeErrorText, không ghép message thô', () => {
  it.each(FILES)('%s', (f) => {
    const text = readFileSync(join(__dirname, '..', f), 'utf8');
    expect(text.split('\n').filter((l) => RAW.test(l))).toEqual([]);
    expect(text).toContain('safeErrorText');
  });
});
