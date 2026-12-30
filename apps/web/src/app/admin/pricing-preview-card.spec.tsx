// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { PricingPreviewCard } from './pricing-preview-card';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});
const type = (el: Element, v: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};

const PREVIEW = {
  productId: 'prod_0001',
  name: 'Nước rửa chén 500ml',
  variations: [
    { variationId: 'var_0001', sku: 'RC500', name: '500ml', stock: 10, guest: { price: 68000, strike: null }, loggedIn: { price: 68000, strike: null }, flash: { price: 49000, endAt: '2026-12-09T05:00:00.000Z', left: 17 } },
    { variationId: 'var_0002', sku: 'RC38', name: '3,8L', stock: 0, guest: { price: 350000, strike: 385000 }, loggedIn: { price: 350000, strike: 385000 }, flash: null },
  ],
  tiers: [{ minQty: 2, discountPct: 5 }],
  member: { state: 'eligible', variationId: 'var_0001', price: 61000, retailPrice: 68000, voucherCode: 'TV10' },
};
const CHANGES = [{ id: 'h1', key: 'pricing.member_price_enabled', oldValue: 'false', newValue: 'true', changedBy: 'Quản trị A', changedAt: '2026-12-08T10:00:00.000Z' }];
const stub = (preview: { status?: number; body: unknown } = { body: PREVIEW }) => {
  const m = mockFetch({ '/admin/pricing-preview/changes': { body: CHANGES }, '/admin/pricing-preview/prod_0001': preview });
  vi.stubGlobal('fetch', m.fn);
  return m;
};
const mount = () => {
  const r = render(<PricingPreviewCard />);
  mounted.push(r);
  return r;
};
const run = async (r: Rendered, product: string, user?: string) => {
  await act(async () => {
    type(r.container.querySelector('input[name="productId"]')!, product);
    if (user) type(r.container.querySelector('input[name="userId"]')!, user);
  });
  await act(async () => {
    click(byText(r.container, 'button', 'Xem giá')!);
  });
  await flush(10);
};

describe('PricingPreviewCard', () => {
  it('nói rõ chỉ xem; nút tắt khi chưa nhập mã sản phẩm; nhật ký đổi luật giá hiện người đổi, lúc nào, giá trị cũ và mới', async () => {
    stub();
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toContain('Chỉ xem');
    expect((byText(r.container, 'button', 'Xem giá') as HTMLButtonElement).disabled).toBe(true);
    const log = r.container.textContent!;
    expect(log).toContain('pricing.member_price_enabled');
    expect(log).toContain('Quản trị A');
    expect(log).toContain('false');
    expect(log).toContain('true');
    expect(log).toContain('17:00 08/12/2026');
  });

  it('xem giá: từng biến thể có giá chưa đăng nhập và đã đăng nhập (cùng giá gạch), Giờ vàng; bậc số lượng; không chọn khách thì không có dòng thành viên', async () => {
    const m = stub({ body: { ...PREVIEW, member: null } });
    const r = mount();
    await run(r, 'prod_0001');
    expect(m.calls.some((c) => c.url.endsWith('/admin/pricing-preview/prod_0001'))).toBe(true);
    const rows = Array.from(r.container.querySelectorAll('[data-testid="preview-rows"] tr')).map((tr) => tr.textContent!);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('RC500');
    expect(rows[0]).toContain('68.000');
    expect(rows[0]).toContain('49.000');
    expect(rows[0]).toContain('còn 17');
    expect(rows[1]).toContain('350.000');
    expect(rows[1]).toContain('385.000');
    const guestCell = r.container.querySelectorAll('[data-testid="preview-rows"] tr')[1]!.querySelectorAll('td')[1]!;
    expect(guestCell.querySelector('.line-through')?.textContent).toBe('385.000đ');
    expect(r.container.textContent).toContain('Mua từ 2 giảm 5%');
    expect(r.container.querySelector('[data-testid="preview-member"]')).toBeNull();
  });

  it('chọn khách: gửi userId, hiện giá thành viên và mã; trạng thái cờ tắt và không đủ điều kiện nói bằng chữ', async () => {
    const m = stub();
    const r = mount();
    await run(r, 'prod_0001', 'user_0001');
    expect(m.calls.some((c) => c.url.includes('/admin/pricing-preview/prod_0001?userId=user_0001'))).toBe(true);
    const member = r.container.querySelector('[data-testid="preview-member"]')!.textContent!;
    expect(member).toContain('61.000');
    expect(member).toContain('TV10');
    mounted.forEach((x) => x.unmount());
    mounted = [];
    stub({ body: { ...PREVIEW, member: { state: 'flag_off' } } });
    const r2 = mount();
    await run(r2, 'prod_0001', 'user_0001');
    expect(r2.container.querySelector('[data-testid="preview-member"]')!.textContent).toContain('Cờ giá thành viên đang tắt');
    mounted.forEach((x) => x.unmount());
    mounted = [];
    stub({ body: { ...PREVIEW, member: { state: 'not_eligible' } } });
    const r3 = mount();
    await run(r3, 'prod_0001', 'user_0001');
    expect(r3.container.querySelector('[data-testid="preview-member"]')!.textContent).toContain('chưa đủ điều kiện');
  });

  it('không tìm thấy sản phẩm: hiện câu lỗi của máy chủ, không bảng', async () => {
    stub({ status: 404, body: { message: 'Không tìm thấy sản phẩm' } });
    const r = mount();
    await run(r, 'prod_0001');
    expect(r.container.querySelector('[role="alert"]')?.textContent).toContain('Không tìm thấy sản phẩm');
    expect(r.container.querySelector('[data-testid="preview-rows"]')).toBeNull();
  });
});
