// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { MerchantFulfilmentTab } from './merchant-fulfilment-tab';
import { MerchantProductsTab } from './merchant-products-tab';
import { ROW_MENU_ITEM, RowMenu } from './row-menu';

let mounted: Rendered[] = [];
const mount = (ui: React.ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  return r.container;
};
const stub = (routes: Parameters<typeof mockFetch>[0]) => {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
};
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const openMenu = async (c: HTMLElement) => {
  const menu = c.querySelector('details')!;
  await act(async () => {
    menu.open = true;
    menu.dispatchEvent(new Event('toggle'));
  });
  return menu;
};
/** Nút nằm thẳng trên dòng: nút không ở trong "⋯", cộng một nút "⋯". */
const rowButtons = (row: Element) => [...row.querySelectorAll('button')].filter((b) => !b.closest('details')).length + row.querySelectorAll('summary[aria-label]').length;

describe('RowMenu', () => {
  const ui = (onPick = vi.fn()) => (
    <RowMenu label="Việc khác với Dừa Bến Tre">
      <button type="button" className={ROW_MENU_ITEM} onClick={onPick}>
        Gỡ
      </button>
    </RowMenu>
  );

  it('có tên cho trình đọc màn hình; chọn một việc thì chạy việc đó, đóng menu, trả tiêu điểm về "⋯"', async () => {
    const onPick = vi.fn();
    const c = mount(ui(onPick));
    document.body.append(c);
    const menu = await openMenu(c);
    expect(menu.querySelector('summary')!.getAttribute('aria-label')).toBe('Việc khác với Dừa Bến Tre');
    click(byText(c, 'button', 'Gỡ')!);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(menu.querySelector('summary'));
  });

  it('Escape, bấm ra ngoài và cuộn trang đều đóng menu', async () => {
    const c = mount(ui());
    for (const close of [
      () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })),
      () => window.dispatchEvent(new Event('scroll')),
    ]) {
      const menu = await openMenu(c);
      await act(async () => {
        close();
      });
      expect(menu.open).toBe(false);
      await act(async () => {
        menu.dispatchEvent(new Event('toggle'));
      });
    }
  });
});

describe('mỗi dòng nhiều nhất hai nút, thông tin nhận ra dòng vẫn còn', () => {
  it('Đơn và đối soát: gian hàng còn đủ chủ, đơn, tiền, phí; việc hiếm nằm trong "⋯"', async () => {
    const store = { storefrontId: 'sf1', title: 'Mật ong Linh', type: 'CTV', isPartner: true, owner: { fullName: 'Linh', phone: '0900000009' }, activeOrders: 3, overdueOrders: 1, settleableLines: 2, settleableAmount: 185000, consignmentLines: 1, commissionPct: null, consignmentFeePct: 0.02, consignmentFeeFixed: 0 };
    stub({
      '/admin/merchant-fulfilment/overview': { body: { slaConfig: { confirmHours: 24, shipHours: 48, deliverDays: 7 }, defaultCommissionPct: 0.15, stores: [store], overdue: [] } },
      '/admin/merchant-fulfilment/payouts': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
    });
    const c = mount(<MerchantFulfilmentTab isAdmin />);
    await flush();
    const row = c.querySelector('tbody tr')!;
    for (const info of ['Mật ong Linh', 'Linh · 0900000009', '2 khoản · 185.000', 'trong đó 1 khoản Tubu giao hộ', 'Sàn 15% (mặc định) · Giao hộ 2%']) expect(row.textContent).toContain(info);
    expect(rowButtons(row)).toBe(2);
    expect([...row.querySelectorAll('details button')].map((b) => b.textContent)).toEqual(['Xem khoản', 'Sửa phí', 'Tắt đối tác']);
  });

  it('Chờ duyệt: dòng còn đủ gian hàng, thương hiệu, danh mục, giá, tồn, cách giao, đường dẫn', async () => {
    const p = { id: 'p1', name: 'Tinh dầu sả', slug: 'tinh-dau-sa', brand: 'Sả Quê', category: 'Hương thơm', basePrice: 120000, salePrice: 99000, thumbnail: null, description: '', storefront: { title: 'Vườn Mai', subdomain: null }, variations: [{ stock: 12 }], updatedAt: '2026-12-01T00:00:00.000Z' };
    stub({
      '/admin/merchant-products/pending': { body: { data: [p], meta: { page: 1, limit: 20, total: 1 } } },
      '/admin/merchant-products/linked': { body: { data: [], meta: { page: 1, limit: 50, total: 0 } } },
    });
    const c = mount(<MerchantProductsTab />);
    await flush();
    for (const info of ['Tinh dầu sả', 'Vườn Mai', 'Sả Quê', 'Hương thơm', '/tinh-dau-sa', '99.000', '120.000', 'Tồn 12 sp', 'Gian hàng tự giao']) expect(c.textContent).toContain(info);
    expect([...c.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Duyệt xuất bản', 'Từ chối']);
  });
});
