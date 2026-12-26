// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { ADMIN_SCREENS, TAB_KEYS, adminNavGroups, adminTabs, partnerTabForQuery, partnerTabsFor, staffTabs } from '@/app/admin/admin-tabs';
import { MerchantFulfilmentTab } from './merchant-fulfilment-tab';
import { MerchantProductsTab } from './merchant-products-tab';
import { PartnerTabs } from './partner-tabs';
import { StorefrontsTab } from './storefronts-tab';

let mounted: Rendered[] = [];
const mount = (ui: React.ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  return r.container;
};
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const ADMIN = adminTabs('off');
const KE_TOAN = staffTabs(['KE_TOAN']);
const inbox = (items: { key: string; count: number }[]) => ({ body: { generatedAt: '2026-12-26T00:00:00.000Z', items } });
const empty = { body: { data: [], meta: { page: 1, limit: 50, total: 0 } } };
const stub = (routes: Parameters<typeof mockFetch>[0]) => {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
  return api;
};
const tabs = (c: HTMLElement) => [...c.querySelectorAll('[role="tab"]')].map((t) => t.textContent);

describe('menu quản trị: bốn màn đối tác là một mục', () => {
  const partnerItems = (allowed: ReturnType<typeof staffTabs>, isAdmin: boolean) =>
    adminNavGroups(allowed, isAdmin)
      .flatMap((g) => g.items)
      .filter((i) => i.label === 'Đối tác' || ['merchantProducts', 'storefronts', 'merchantFulfilment', 'brands'].includes(i.k));

  it('chủ: một mục "Đối tác", mở vào Chờ duyệt', () => {
    expect(partnerItems(new Set(ADMIN), true).map((i) => [i.k, i.label])).toEqual([['merchantProducts', 'Đối tác']]);
  });

  it('kế toán: vẫn chỉ mở được Đơn và đối soát', () => {
    expect(partnerItems(KE_TOAN, false).map((i) => [i.k, i.label])).toEqual([['merchantFulfilment', 'Đối tác']]);
    expect(partnerTabsFor(KE_TOAN).map((t) => t.k)).toEqual(['merchantFulfilment']);
  });

  it('CSKH, KHO, MARKETING: không có mục này', () => {
    expect(partnerItems(staffTabs(['CSKH', 'KHO', 'MARKETING']), false)).toEqual([]);
  });

  it('bốn khoá cũ còn nguyên để link ?tab= và số lượt mở màn không đứt; tên màn không trùng nhau', () => {
    for (const k of ['merchantProducts', 'storefronts', 'merchantFulfilment', 'brands'] as const) {
      expect(TAB_KEYS.has(k), k).toBe(true);
      expect(ADMIN_SCREENS.find((s) => s.key === k)?.label, k).toMatch(/^Đối tác: /);
    }
  });

  it('gõ tên cũ ở ô tìm ra đúng tab; tab không được phép thì không trả về', () => {
    const all = partnerTabsFor(ADMIN);
    expect(partnerTabForQuery('Duyệt SP đối tác', all)).toBe('merchantProducts');
    expect(partnerTabForQuery('Đơn đối tác & đối soát', all)).toBe('merchantFulfilment');
    expect(partnerTabForQuery('gian hang', all)).toBe('storefronts');
    expect(partnerTabForQuery('Nhãn hàng', all)).toBe('brands');
    expect(partnerTabForQuery('đối tác', all)).toBe('merchantProducts');
    expect(partnerTabForQuery('ab', all)).toBeNull();
    expect(partnerTabForQuery('Nhãn hàng', partnerTabsFor(KE_TOAN))).toBeNull();
  });
});

describe('hàng tab Đối tác', () => {
  it('chủ: đủ bốn tab đúng thứ tự, số việc chờ nằm trên tab, số 0 thì ẩn', async () => {
    stub({ '/admin/ops/inbox': inbox([{ key: 'merchantProducts', count: 3 }, { key: 'consignmentPending', count: 1 }, { key: 'storefrontsPending', count: 0 }, { key: 'merchantOverdue', count: 2 }]) });
    const onSelect = vi.fn();
    const c = mount(<PartnerTabs tabs={partnerTabsFor(ADMIN)} active="storefronts" onSelect={onSelect} inboxEnabled />);
    await flush();
    expect(tabs(c)).toEqual(['Chờ duyệt4', 'Gian hàng', 'Đơn và đối soát2', 'Nhãn hàng']);
    expect(c.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe('Gian hàng');
    expect(c.querySelector('h2')!.className).toBe('sr-only');
    click([...c.querySelectorAll('[role="tab"]')].at(-1)!);
    expect(onSelect).toHaveBeenCalledWith('brands');
  });

  it('chỉ có một tab thì không vẽ hàng tab, tiêu đề hiện ra', async () => {
    stub({ '/admin/ops/inbox': inbox([]) });
    const c = mount(<PartnerTabs tabs={partnerTabsFor(KE_TOAN)} active="merchantFulfilment" onSelect={vi.fn()} inboxEnabled />);
    await flush();
    expect(tabs(c)).toEqual([]);
    expect(c.querySelector('h2')!.textContent).toBe('Đơn và đối soát');
    expect(c.querySelector('h2')!.className).not.toContain('sr-only');
  });

  it('"Làm mới" tải lại dữ liệu của tab đang mở', async () => {
    const api = stub({ '/admin/ops/inbox': inbox([]), '/admin/storefronts?': empty });
    const c = mount(
      <>
        <PartnerTabs tabs={partnerTabsFor(ADMIN)} active="storefronts" onSelect={vi.fn()} inboxEnabled />
        <StorefrontsTab />
      </>,
    );
    await flush();
    const reads = () => api.calls.filter((x) => x.url.includes('/admin/storefronts?')).length;
    expect(reads()).toBe(1);
    click(c.querySelector('button[aria-label="Làm mới"]')!);
    await flush();
    expect(reads()).toBe(2);
  });
});

describe('khối trống ẩn, lỗi tải phải báo', () => {
  it('Chờ duyệt: chưa có liên kết mã nào thì ẩn cả khối liên kết', async () => {
    stub({ '/admin/merchant-products/pending': empty, '/admin/merchant-products/linked': empty });
    const c = mount(<MerchantProductsTab />);
    await flush();
    expect(c.textContent).toContain('Không có sản phẩm đối tác nào đang chờ duyệt.');
    expect(c.querySelector('section')).toBeNull();
  });

  it('Chờ duyệt: không đọc được số chờ xác nhận ký gửi thì báo lỗi, không hiện (0)', async () => {
    stub({ '/admin/merchant-products/pending': empty, 'consignment=PENDING': { status: 500, body: { message: 'x' } }, '/admin/merchant-products/linked': empty });
    const c = mount(<MerchantProductsTab />);
    await flush();
    expect(c.querySelector('section')).not.toBeNull();
    expect(c.querySelector('section [role="alert"]')!.textContent).toContain('Không đếm được hàng chờ xác nhận ký gửi.');
    expect([...c.querySelectorAll('section button')].map((b) => b.textContent)).toContain('Chờ xác nhận');
  });

  it('Đơn và đối soát: chưa có gian hàng thì ẩn khối gian hàng; không đọc được thì báo lỗi', async () => {
    const overview = { slaConfig: { confirmHours: 24, shipHours: 48, deliverDays: 7 }, stores: [], overdue: [] };
    stub({ '/admin/merchant-fulfilment/overview': { body: overview }, '/admin/merchant-fulfilment/payouts': empty });
    const ok = mount(<MerchantFulfilmentTab isAdmin />);
    await flush();
    expect(ok.textContent).not.toContain('Gian hàng đối tác');
    expect(ok.textContent).not.toContain('Chưa có gian hàng nào');
    expect(ok.textContent).toContain('Phiếu đối soát');
    stub({ '/admin/merchant-fulfilment/overview': { status: 500, body: { message: 'x' } }, '/admin/merchant-fulfilment/payouts': empty });
    const bad = mount(<MerchantFulfilmentTab isAdmin />);
    await flush();
    expect(bad.querySelector('[role="alert"]')!.textContent).toContain('Không tải được tổng quan đơn đối tác.');
  });

  it('Gian hàng: chip không hiện số 0; tìm và loại nằm sau nút kính lúp ở màn hẹp, mở ra được', async () => {
    stub({ '/admin/ops/inbox': inbox([{ key: 'storefrontsPending', count: 0 }]), '/admin/storefronts?': { body: { data: [], meta: { page: 1, limit: 50, total: 0 }, changedAfterApproval: 0 } } });
    const c = mount(<StorefrontsTab />);
    await flush();
    expect(c.textContent).not.toContain('(0)');
    const toggle = c.querySelector<HTMLButtonElement>('button[aria-label="Tìm và lọc"]')!;
    const form = c.querySelector('form')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(form.className.split(' ')).toContain('hidden');
    expect(form.className.split(' ')).toContain('lg:flex');
    click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(form.className.split(' ')).not.toContain('hidden');
  });
});
