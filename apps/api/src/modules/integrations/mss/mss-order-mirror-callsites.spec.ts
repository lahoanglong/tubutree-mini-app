import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MODULES = join(__dirname, '../..');
const read = (rel: string) => readFileSync(join(MODULES, rel), 'utf8');

/** Bản sao đơn sang MSS chỉ được ghi SAU commit: không có dòng gọi nào nằm trong closure `tx` của đơn. */
describe('mss mirror callsites (ngoài transaction)', () => {
  it('checkout: touchMany nằm sau khối transaction đặt đơn, trước vòng đẩy Pancake', () => {
    const src = read('checkout/checkout.service.ts');
    const at = src.indexOf('this.mssMirror?.touchMany');
    expect(at).toBeGreaterThan(src.indexOf('ORDER_PLACE_TRANSACTION_OPTIONS'));
    expect(at).toBeLessThan(src.indexOf('Đẩy Pancake + thông báo (ngoài transaction chính)'));
    expect(src.match(/mssMirror\?\./g)).toHaveLength(1);
  });

  it('checkout: mssMirror là tham số CUỐI của constructor (spec dựng tay truyền theo vị trí, chèn giữa làm lệch đối số)', () => {
    expect(read('checkout/checkout.service.ts')).toMatch(/mssMirror\?: MssOrderMirrorRecorder,\n {2}\) \{\}/);
  });

  it('order-status: không dòng mssMirror nào dùng tx', () => {
    const lines = read('orders/order-status.service.ts').split('\n').filter((l) => l.includes('mssMirror?.'));
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l).not.toMatch(/\btx\b/);
  });
});
