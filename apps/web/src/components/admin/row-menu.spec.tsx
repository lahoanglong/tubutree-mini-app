// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { adminTabs, partnerTabsFor } from '@/app/admin/admin-tabs';
import { MerchantFulfilmentTab } from './merchant-fulfilment-tab';
import { MerchantProductsTab } from './merchant-products-tab';
import { PartnerTabs } from './partner-tabs';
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

describe('RowMenu: khung menu nằm trong màn', () => {
  const placeAt = async (left: number, right: number) => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(390);
    const c = mount(
      <RowMenu label="Việc khác">
        <button type="button">Gỡ</button>
      </RowMenu>,
    );
    vi.spyOn(c.querySelector('details')!, 'getBoundingClientRect').mockReturnValue({ left, right, top: 100, bottom: 144 } as DOMRect);
    await openMenu(c);
    const box = c.querySelector<HTMLElement>('details > div')!;
    vi.restoreAllMocks();
    return [box.style.left, box.style.right];
  };

  it('nút sát trái thì menu mở sang phải; nút sát phải thì mở sang trái', async () => {
    expect(await placeAt(29, 73)).toEqual(['29px', '']);
    expect(await placeAt(317, 361)).toEqual(['', '29px']);
  });

  it('đang chạy việc trong menu thì nút "⋯" mờ đi', () => {
    const c = mount(
      <RowMenu label="Việc khác" busy>
        <button type="button">Gỡ</button>
      </RowMenu>,
    );
    for (const cls of ['aria-busy:opacity-60', 'sm:min-w-9', '[&::-webkit-details-marker]:hidden']) expect([...c.querySelector('summary')!.classList]).toContain(cls);
  });
});

describe('Đơn và đối soát: việc trên phiếu và ngăn chi tiết', () => {
  const overview = (stores: unknown[]) => ({ body: { slaConfig: { confirmHours: 24, shipHours: 48, deliverDays: 7 }, defaultCommissionPct: 0.15, stores, overdue: [] } });
  const slips = (data: unknown[]) => ({ body: { data, meta: { page: 1, limit: 20, total: data.length } } });
  const store = { storefrontId: 'sf1', title: 'Mật ong Linh', type: 'CTV', isPartner: true, owner: { fullName: 'Linh', phone: '0900000009' }, activeOrders: 3, overdueOrders: 0, settleableLines: 2, settleableAmount: 185000, consignmentLines: 0, commissionPct: null, consignmentFeePct: 0.02, consignmentFeeFixed: 0 };

  it('kế toán, phiếu đối tác nộp Tubu: "Huỷ phiếu" là việc duy nhất nên nằm thẳng trên dòng, không giấu trong "⋯"', async () => {
    stub({
      '/admin/merchant-fulfilment/overview': overview([]),
      '/admin/merchant-fulfilment/payouts': slips([{ id: 'po1', storefrontId: 'sf1', amount: -103500, status: 'PENDING', direction: 'TO_TUBU', bankInfo: null, createdAt: '2026-12-01T00:00:00.000Z', lines: [], storefront: { id: 'sf1', title: 'Mật ong Linh' } }]),
    });
    const c = mount(<MerchantFulfilmentTab />);
    await flush();
    const cancel = byText(c, 'button', 'Huỷ phiếu')!;
    expect(cancel.closest('details')).toBeNull();
    expect(c.querySelector('summary[aria-label]')).toBeNull();
  });

  it('ngăn "Phí của…" có nút Đóng', async () => {
    stub({ '/admin/merchant-fulfilment/overview': overview([store]), '/admin/merchant-fulfilment/payouts': slips([]) });
    const c = mount(<MerchantFulfilmentTab isAdmin />);
    await flush();
    click(byText(c, 'button', 'Sửa phí')!);
    expect(c.textContent).toContain('Phí của Mật ong Linh');
    expect(c.textContent).toContain('Đơn đã đặt giữ mức cũ, kể cả khi chưa vào phiếu.');
    expect(c.textContent).toContain('chia cho các món giao hộ trong đơn');
    click(c.querySelector('button[aria-label="Đóng"]')!);
    expect(c.textContent).not.toContain('Phí của Mật ong Linh');
  });

  it('"Làm mới" xoá lời lỗi cũ', async () => {
    stub({
      '/admin/ops/inbox': { body: { generatedAt: '2026-12-26T00:00:00.000Z', items: [] } },
      '/admin/merchant-fulfilment/overview': overview([store]),
      '/admin/merchant-fulfilment/payouts': (init) => (init?.method === 'POST' ? { status: 500, body: { message: 'Lỗi mẫu' } } : slips([])),
    });
    const Host = () => {
      const [n, setN] = useState(0);
      return (
        <>
          <PartnerTabs tabs={partnerTabsFor(adminTabs('off'))} active="merchantFulfilment" onSelect={vi.fn()} onRefresh={() => setN((x) => x + 1)} inboxEnabled />
          <MerchantFulfilmentTab isAdmin refreshes={n} />
        </>
      );
    };
    const c = mount(<Host />);
    await flush();
    click(byText(c, 'button', 'Lập phiếu')!);
    await flush();
    const alerts = () => c.querySelectorAll('[role="alert"]').length;
    expect(alerts()).toBe(1);
    click(c.querySelector('button[aria-label="Làm mới"]')!);
    await flush();
    expect(alerts()).toBe(0);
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
