// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { DesktopLines, MobileItems, NO_LINE_FIX, type CheckoutLineView } from './checkout-lines';

const line: CheckoutLineView = { id: 'i1', productName: 'Cà chua đỏ 1kg', variationName: 'Cà chua đỏ 1kg', quantity: 1, unitPrice: 36000, total: 36000, thumbnail: null };
let mounted: Rendered | null = null;
afterEach(() => mounted?.unmount());
const times = (text: string) => text.split('Cà chua đỏ 1kg').length - 1;

describe('dòng hàng ở thanh toán: phân loại trùng tên món', () => {
  it('máy tính: tên món chỉ in một lần', () => {
    mounted = render(<DesktopLines items={[line]} shipments={null} fix={NO_LINE_FIX} />);
    expect(times(mounted.container.textContent!)).toBe(1);
  });

  it('điện thoại: tên món chỉ in một lần', () => {
    mounted = render(<MobileItems items={[line]} shipments={null} splitNote={null} fix={NO_LINE_FIX} />);
    expect(times(mounted.container.textContent!)).toBe(1);
  });
});
