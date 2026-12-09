import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * UX-01: khách chưa đăng nhập chỉ thấy một giá bán lẻ, không giá gạch và không "-x%". Mọi chỗ trên web vẽ gạch ngang phải đi qua useShowStrikePrice,
 * hoặc nằm trong danh sách dưới đây kèm lý do (không phải giá khách, hoặc chữ gạch có nghĩa khác). Thêm chỗ gạch mới mà quên cổng thì spec này đỏ.
 */
const SRC = __dirname;
const GATE = 'use-show-strike-price';

const NOT_CUSTOMER_PRICE: Record<string, string> = {
  'app/merchant/settlement-tab.tsx': 'màn gian hàng đối tác: số tiền đơn đã huỷ',
  'app/quet-ma/claim-history.tsx': 'lịch sử mã giảm giá: mã hết hạn gạch tên mã, không phải giá',
  'components/admin/dealer-price-history-tab.tsx': 'màn nhân viên',
  'components/admin/merchant-fulfilment-tab.tsx': 'màn nhân viên',
  'app/admin/pricing-preview-card.tsx': 'màn ADMIN xem trước: hiện giá gạch của khách đã đăng nhập để so, không phải giá khách chưa đăng nhập thấy',
  'components/admin/merchant-products-tab.tsx': 'màn nhân viên',
  'components/admin/support-chat/conversation-detail.tsx': 'màn nhân viên',
  'components/dealer/price-tab.tsx': 'màn đại lý đã đăng nhập, bảng giá sỉ riêng của họ',
};

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'node_modules') continue;
      files(p, out);
    } else if (/\.tsx$/.test(name) && !/\.spec\.tsx$/.test(name)) out.push(p);
  }
  return out;
}

describe('giá gạch chỉ cho người đã đăng nhập (UX-01)', () => {
  const withStrike = files(SRC)
    .filter((p) => /line-through/.test(readFileSync(p, 'utf8')))
    .map((p) => ({ rel: relative(SRC, p).split(sep).join('/'), text: readFileSync(p, 'utf8') }));

  it('có chỗ gạch để kiểm (spec không rỗng)', () => {
    expect(withStrike.length).toBeGreaterThan(5);
  });
  it('mọi tệp có gạch ngang hoặc đi qua cổng, hoặc nằm trong danh sách có lý do', () => {
    const open = withStrike.filter((f) => !f.text.includes(GATE) && !(f.rel in NOT_CUSTOMER_PRICE)).map((f) => f.rel);
    expect(open).toEqual([]);
  });
  it('danh sách miễn không giữ tệp đã mất chỗ gạch hoặc đã có cổng', () => {
    const stale = Object.keys(NOT_CUSTOMER_PRICE).filter((k) => !withStrike.some((f) => f.rel === k) || withStrike.find((f) => f.rel === k)!.text.includes(GATE));
    expect(stale).toEqual([]);
  });
});
