import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Các tệp đã chuyển sang safeErrorText (P-T-302c): lỗi Prisma mang giá trị cột (SĐT, địa chỉ) trong message, nên không được ghép
 * `err.message` thô vào log. Test này giữ cho chỗ mới thêm không quay lại cách cũ.
 */
const FILES = ['modules/checkout/checkout.service.ts', 'modules/flash-sale/flash-sale.service.ts', 'modules/integrations/mss/mss-order-event.fallback.ts'];
const RAW = /\$\{(?:err|original|e) instanceof Error \? (?:err|original|e)\.message|\$\{\((?:err|original|e) as Error\)\.message/;
/** Tệp còn nhiều chỗ chưa đổi (nhóm affiliate thuộc việc riêng): chỉ giữ cho chỗ đã đổi, mẫu hẹp. */
const NARROW: Array<[string, RegExp]> = [['modules/affiliate/affiliate.service.ts', /\$\{original instanceof Error \? original\.message/]];

describe('log lỗi dùng safeErrorText, không ghép message thô', () => {
  it.each(FILES)('%s', (f) => {
    const text = readFileSync(join(__dirname, '..', f), 'utf8');
    expect(text.split('\n').filter((l) => RAW.test(l))).toEqual([]);
    expect(text).toContain('safeErrorText');
  });
});

describe('chỗ đã đổi ở tệp chưa đổi hết', () => {
  it.each(NARROW)('%s', (f, re) => {
    const text = readFileSync(join(__dirname, '..', f), 'utf8');
    expect(text.split('\n').filter((l) => re.test(l))).toEqual([]);
    expect(text).toContain('safeErrorText(original)');
  });
});
