// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, confirmDialog, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import { fold } from '@/components/admin/admin-nav';
import { ADMIN_SCREENS, TAB_KEYS, adminNavGroups, adminTabs, fallbackTab, navItemOf, searchTarget, staffTabs, tabsOf, type Tab } from '../admin-tabs';
import { DealerAccountsTab } from '@/components/admin/dealer-accounts-tab';
import { DealerTabs } from './dealer-tabs';
import { DealersTab } from './dealers-tab';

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
const DEALER_KEYS: Tab[] = ['dealers', 'dealerAccounts', 'dealerClaims', 'dealerPrices'];
const inbox = (items: { key: string; count: number }[]) => ({ body: { generatedAt: '2026-12-26T00:00:00.000Z', items } });
const QUEUES = [{ key: 'dealerApplications', count: 3 }, { key: 'dealerClaims', count: 2 }, { key: 'dealerClaimsToPay', count: 4 }, { key: 'dealerCreditReported', count: 0 }];
const stub = (routes: Parameters<typeof mockFetch>[0]) => {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
  return api;
};
const tabs = (c: HTMLElement) => [...c.querySelectorAll('[role="tab"]')].map((t) => t.textContent);

describe('menu quản trị: bốn màn đại lý là một mục', () => {
  const dealerItems = (allowed: ReadonlySet<Tab>, isAdmin: boolean) =>
    adminNavGroups(allowed, isAdmin)
      .flatMap((g) => g.items)
      .filter((i) => i.label.toLowerCase().includes('đại lý') || DEALER_KEYS.includes(i.k as Tab));

  it('chủ: một mục "Đại lý", mở vào Hồ sơ', () => {
    expect(dealerItems(ADMIN, true).map((i) => [i.k, i.label])).toEqual([['dealers', 'Đại lý']]);
  });

  it('kế toán: một mục "Đại lý" mở vào Công nợ, có thêm tab Thưởng; không có Hồ sơ và Lịch sử giá', () => {
    expect(dealerItems(KE_TOAN, false).map((i) => [i.k, i.label])).toEqual([['dealerAccounts', 'Đại lý']]);
    expect(tabsOf('dealerAccounts', KE_TOAN)).toEqual(['dealerAccounts', 'dealerClaims']);
    expect(navItemOf('dealerClaims', KE_TOAN)).toBe('dealerAccounts');
  });

  it('CSKH, KHO, MARKETING: không có mục này', () => {
    expect(dealerItems(staffTabs(['CSKH', 'KHO', 'MARKETING']), false)).toEqual([]);
  });

  it('bốn khoá cũ còn nguyên cho link ?tab= và số lượt mở màn; tên màn không trùng nhau', () => {
    for (const k of DEALER_KEYS) {
      expect(TAB_KEYS.has(k), k).toBe(true);
      expect(navItemOf(k, ADMIN), k).toBe('dealers');
    }
    const labels = DEALER_KEYS.map((k) => ADMIN_SCREENS.find((s) => s.key === k)?.label);
    expect(new Set(labels).size).toBe(4);
  });

  it('gõ tên mục cũ ở ô tìm: menu ra mục Đại lý và mở đúng tab', () => {
    const tabForQuery = (k: Tab, query: string, allowed: ReadonlySet<Tab> = ADMIN) => searchTarget(k, query, allowed).tab;
    const item = dealerItems(ADMIN, true)[0]!;
    const found: [string, Tab][] = [
      ['Đại lý', 'dealers'],
      ['bậc đại lý', 'dealers'],
      ['Đại lý & công nợ', 'dealerAccounts'],
      ['cong no', 'dealerAccounts'],
      ['Thưởng đại lý', 'dealerClaims'],
      ['Lịch sử giá đại lý', 'dealerPrices'],
    ];
    for (const [query, tab] of found) {
      expect(fold(`${item.label} ${item.keywords ?? ''}`), query).toContain(fold(query));
      expect(tabForQuery('dealers', query), query).toBe(tab);
    }
    expect(tabForQuery('dealers', 'nợ')).toBe('dealerAccounts');
    expect(tabForQuery('dealers', 'no')).toBe('dealers');
    expect(tabForQuery('dealerAccounts', 'Thưởng đại lý')).toBe('dealerClaims');
    expect(tabForQuery('dealerAccounts', 'Lịch sử giá đại lý', KE_TOAN), 'không trả tab kế toán không mở được').toBe('dealerAccounts');
  });

  it('mở link của tab không có quyền: kế toán nhận link Hồ sơ thì vào Công nợ, nhóm khác về Hôm nay', () => {
    expect(fallbackTab('dealers', KE_TOAN)).toBe('dealerAccounts');
    expect(fallbackTab('dealerPrices', KE_TOAN)).toBe('dealerAccounts');
    expect(fallbackTab('dealers', staffTabs(['CSKH']))).toBe('inbox');
  });
});

describe('hàng tab Đại lý', () => {
  it('chủ: bốn tab đúng thứ tự, số chờ nằm trên tab, số 0 thì ẩn', async () => {
    stub({ '/admin/ops/inbox': inbox(QUEUES) });
    const onSelect = vi.fn();
    const c = mount(<DealerTabs active="dealerClaims" allowed={ADMIN} onSelect={onSelect} inboxEnabled />);
    await flush();
    expect(tabs(c)).toEqual(['Hồ sơ3', 'Công nợ', 'Thưởng6', 'Lịch sử giá']);
    expect(c.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe('Thưởng6');
    click([...c.querySelectorAll('[role="tab"]')].at(-1)!);
    expect(onSelect).toHaveBeenCalledWith('dealerPrices');
  });

  it('kế toán: chỉ Công nợ và Thưởng; ở mục khác thì không vẽ gì', async () => {
    stub({ '/admin/ops/inbox': inbox([]) });
    expect(tabs(mount(<DealerTabs active="dealerAccounts" allowed={KE_TOAN} onSelect={vi.fn()} inboxEnabled />))).toEqual(['Công nợ', 'Thưởng']);
    expect(mount(<DealerTabs active="orders" allowed={KE_TOAN} onSelect={vi.fn()} inboxEnabled />).textContent).toBe('');
    await flush();
  });
});

const TIERS = { tiers: [{ id: 'DEALER_2', name: 'Đại lý Cấp 2', minOrderVolume: 30_000_000, discountPct: 30, creditLimit: 5_000_000, paymentTerms: 'NET 15', dealerCount: 2 }], maxDiscountPct: 45, dealersWithoutTier: 0 };
const empty = { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } };

describe('Bậc đại lý nằm trong nút "Thêm" của tab Hồ sơ', () => {
  const open = async (item: string) => {
    stub({
      '/admin/ops/inbox': inbox([]),
      '/admin/dealer-applications': empty,
      '/admin/dealer-tiers/manage': { body: TIERS },
      '/admin/dealer-tiers/history': { body: [] },
      '/admin/dealer-tiers': { body: TIERS.tiers },
    });
    const c = mount(<DealersTab />);
    await flush();
    expect(document.querySelector('[data-dealer-tiers]')).toBeNull();
    click(c.querySelector('button[aria-label="Thêm"]')!);
    await flush();
    click([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === item)!);
    await flush();
    return document.querySelector<HTMLElement>('[data-drawer-backdrop] [role="dialog"]')!;
  };

  it('"Bậc đại lý" mở ngăn có danh sách bậc và nút Sửa', async () => {
    const drawer = await open('Bậc đại lý');
    expect(drawer.querySelector('h2')!.textContent).toBe('Bậc đại lý');
    expect(drawer.querySelector('[data-dealer-tier]')!.textContent).toContain('Đại lý Cấp 2');
    expect(drawer.querySelector('form')).toBeNull();
    click(byText(drawer, 'button', 'Sửa'));
    expect(drawer.querySelector('form')).not.toBeNull();
  });

  it('"Thêm bậc" mở thẳng biểu mẫu; đang gõ mà đóng thì hỏi trước, không mất chữ', async () => {
    const drawer = await open('Thêm bậc');
    const name = drawer.querySelector<HTMLInputElement>('form input[aria-label="Tên bậc"]')!;
    typeInto(name, 'Đại lý Mới');
    click(drawer.querySelector('button[aria-label="Đóng"]')!);
    await flush();
    expect(confirmDialog()).not.toBeNull();
    expect(document.querySelector('[data-dealer-tiers]')).not.toBeNull();
    expect(name.value).toBe('Đại lý Mới');
  });

  it('đang lưu bậc thì không đóng được và không hỏi "sẽ mất": lệnh đã gửi đi rồi', async () => {
    const drawer = await open('Thêm bậc');
    const answered = globalThis.fetch;
    const posts: string[] = [];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return answered(url, init);
      posts.push(url);
      return new Promise(() => {});
    });
    const values = { 'Mã bậc': 'DEALER_9', 'Tên bậc': 'Đại lý Cấp 9', 'Doanh số tối thiểu (đ)': '90000000', 'Chiết khấu (%)': '20', 'Hạn mức công nợ (đ)': '5000000', 'Điều kiện thanh toán': 'NET 15' };
    for (const [label, value] of Object.entries(values)) typeInto(drawer.querySelector(`input[aria-label="${label}"]`), value);
    click(byText(drawer, 'button', 'Lưu bậc'));
    await flush();
    expect(posts).toHaveLength(1);
    expect(byText(drawer, 'button', 'Đang lưu…')).not.toBeNull();
    click(drawer.querySelector('button[aria-label="Đóng"]')!);
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(document.querySelector('[data-dealer-tiers]')).not.toBeNull();
  });

  it('chưa gõ gì thì đóng ngay', async () => {
    const drawer = await open('Thêm bậc');
    click(drawer.querySelector('button[aria-label="Đóng"]')!);
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(document.querySelector('[data-dealer-tiers]')).toBeNull();
  });

  it('tab Công nợ không còn khối bậc đại lý', async () => {
    stub({
      '/admin/dealers/accounts': { body: { ...empty.body, month: '2026-12', summary: { totalDebt: 0, debtors: 0 } } },
      '/admin/dealer-credit-reports': { body: [] },
      '/admin/dealer-tiers/manage': { body: TIERS },
    });
    const c = mount(<DealerAccountsTab />);
    await flush();
    expect(c.querySelector('[data-dealer-tiers]')).toBeNull();
    expect(c.querySelector('select[aria-label="Lọc đại lý theo bậc"]')).not.toBeNull();
  });
});

describe('Hồ sơ: một nút mở đủ giấy tờ', () => {
  it('chưa bấm thì không tải ảnh; bấm một lần tải đủ các ảnh hồ sơ có', async () => {
    const app = { id: 'a1', businessName: 'Cửa hàng Mẫu', ownerName: 'Chủ Mẫu', phone: '0900000001', address: 'Đường Mẫu', taxCode: null, hasCccdFront: true, hasCccdBack: true, hasStoreFront: false, applicantAffiliateRevoked: false, status: 'PENDING', createdAt: '2026-12-26T00:00:00.000Z' };
    const api = stub({
      '/admin/ops/inbox': inbox([]),
      '/images/': { body: {} },
      '/admin/dealer-applications': { body: { data: [app], meta: { page: 1, limit: 100, total: 1 } } },
      '/admin/dealer-tiers': { body: TIERS.tiers },
    });
    const images = () => api.calls.map((x) => x.url).filter((u) => u.includes('/images/')).map((u) => u.split('/').at(-1));
    const c = mount(<DealersTab />);
    await flush();
    expect(images()).toEqual([]);
    const papers = byText(c, 'button', 'Xem giấy tờ')!;
    expect(papers.className).toContain('min-h-[44px]');
    click(papers);
    await flush();
    expect(images()).toEqual(['cccdFront', 'cccdBack']);
    expect(c.textContent).toContain('CCCD trước');
    expect(c.textContent).toContain('CCCD sau');
    click(byText(c, 'button', 'Ẩn giấy tờ'));
    expect(c.textContent).not.toContain('CCCD sau');
  });
});
