// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@/lib/query-client';
import AdminPage from './page';

// Mỗi module tab ở đây được thay bằng bản giả ghi lại việc nó bị nạp: khoá import tĩnh sẽ nạp ngay khi page.tsx được nạp.
const loaded = vi.hoisted(() => [] as string[]);
const authRenders = vi.hoisted(() => ({ n: 0 }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => {
    authRenders.n++;
    return { user: { role: 'ADMIN' }, status: 'authenticated', initialized: true };
  },
}));
vi.mock('@/components/admin/dealer-claims-tab', () => {
  loaded.push('dealer-claims-tab');
  return { DealerClaimsTab: () => <div data-tab="DealerClaimsTab" /> };
});
vi.mock('@/components/admin/dealer-accounts-tab', () => {
  loaded.push('dealer-accounts-tab');
  return { DealerAccountsTab: () => <div data-tab="DealerAccountsTab" /> };
});
vi.mock('@/components/admin/dealer-price-history-tab', () => {
  loaded.push('dealer-price-history-tab');
  return { DealerPriceHistoryTab: () => <div data-tab="DealerPriceHistoryTab" /> };
});
vi.mock('@/components/admin/commission-rates-tab', () => {
  loaded.push('commission-rates-tab');
  return { CommissionRatesTab: () => <div data-tab="CommissionRatesTab" /> };
});
vi.mock('@/components/admin/product-categories-tab', () => {
  loaded.push('product-categories-tab');
  return { ProductCategoriesTab: () => <div data-tab="ProductCategoriesTab" /> };
});
vi.mock('@/components/admin/engagement-tab', () => {
  loaded.push('engagement-tab');
  return { EngagementTab: () => <div data-tab="EngagementTab" /> };
});
vi.mock('@/components/admin/external-orders-tab', () => {
  loaded.push('external-orders-tab');
  return { ExternalOrdersTab: () => <div data-tab="ExternalOrdersTab" /> };
});
vi.mock('@/components/admin/external-claims-tab', () => {
  loaded.push('external-claims-tab');
  return { ExternalClaimsTab: () => <div data-tab="ExternalClaimsTab" /> };
});
vi.mock('@/components/admin/support-chat-tab', () => {
  loaded.push('support-chat-tab');
  return { SupportChatTab: () => <div data-tab="SupportChatTab" /> };
});
vi.mock('@/components/admin/payout-admin-tab', () => {
  loaded.push('payout-admin-tab');
  return { PayoutAdminTab: () => <div data-tab="PayoutAdminTab" /> };
});
vi.mock('@/components/admin/customer-refunds-tab', () => {
  loaded.push('customer-refunds-tab');
  return { CustomerRefundsTab: () => <div data-tab="CustomerRefundsTab" /> };
});
vi.mock('@/components/admin/cashback-tab', () => {
  loaded.push('cashback-tab');
  return { CashbackTab: () => <div data-tab="CashbackTab" /> };
});
vi.mock('@/components/admin/pos-credits-tab', () => {
  loaded.push('pos-credits-tab');
  return { PosCreditsTab: () => <div data-tab="PosCreditsTab" /> };
});
vi.mock('@/components/admin/reviews-tab', () => {
  loaded.push('reviews-tab');
  return { ReviewsTab: () => <div data-tab="ReviewsTab" /> };
});
vi.mock('@/components/admin/subscriptions-tab', () => {
  loaded.push('subscriptions-tab');
  return { SubscriptionsTab: () => <div data-tab="SubscriptionsTab" /> };
});
vi.mock('@/components/admin/ops-health-tab', () => {
  loaded.push('ops-health-tab');
  return { OpsHealthTab: () => <div data-tab="OpsHealthTab" /> };
});
vi.mock('@/components/admin/attendance-tab', () => {
  loaded.push('attendance-tab');
  return { AttendanceTab: () => <div data-tab="AttendanceTab" /> };
});
vi.mock('@/components/admin/staff-roster-tab', () => {
  loaded.push('staff-roster-tab');
  return { StaffRosterTab: () => <div data-tab="StaffRosterTab" /> };
});
vi.mock('@/components/admin/shift-approval-tab', () => {
  loaded.push('shift-approval-tab');
  return { ShiftApprovalTab: () => <div data-tab="ShiftApprovalTab" /> };
});
vi.mock('@/components/admin/payroll-admin-tab', () => {
  loaded.push('payroll-admin-tab');
  return { PayrollAdminTab: () => <div data-tab="PayrollAdminTab" /> };
});
vi.mock('@/components/admin/storefronts-tab', () => {
  loaded.push('storefronts-tab');
  return { StorefrontsTab: () => <div data-tab="StorefrontsTab" /> };
});
vi.mock('@/components/admin/merchant-products-tab', () => {
  loaded.push('merchant-products-tab');
  return { MerchantProductsTab: () => <div data-tab="MerchantProductsTab" /> };
});
vi.mock('@/components/admin/merchant-fulfilment-tab', () => {
  loaded.push('merchant-fulfilment-tab');
  return { MerchantFulfilmentTab: () => <div data-tab="MerchantFulfilmentTab" /> };
});
vi.mock('@/components/admin/campaigns-tab', () => {
  loaded.push('campaigns-tab');
  return { CampaignsTab: () => <div data-tab="CampaignsTab" /> };
});
vi.mock('@/components/admin/bundles-tab', () => {
  loaded.push('bundles-tab');
  return { BundlesTab: () => <div data-tab="BundlesTab" /> };
});
vi.mock('@/components/admin/merch-shelves/merch-shelves-tab', () => {
  loaded.push('merch-shelves-tab');
  return { MerchShelvesTab: () => <div data-tab="MerchShelvesTab" /> };
});
vi.mock('@/components/admin/notification-templates-tab', () => {
  loaded.push('notification-templates-tab');
  return { NotificationTemplatesTab: () => <div data-tab="NotificationTemplatesTab" /> };
});
vi.mock('@/components/admin/reports-tab', () => {
  loaded.push('reports-tab');
  return { ReportsTab: () => <div data-tab="ReportsTab" /> };
});
vi.mock('@/components/admin/waste-tab', () => {
  loaded.push('waste-tab');
  return { WasteTab: () => <div data-tab="WasteTab" /> };
});
vi.mock('@/components/admin/community-moderation-tab', () => {
  loaded.push('community-moderation-tab');
  return { CommunityModerationTab: () => <div data-tab="CommunityModerationTab" /> };
});
vi.mock('./analytics-tab', () => {
  loaded.push('analytics-tab');
  return { AnalyticsTab: () => <div data-tab="AnalyticsTab" /> };
});
vi.mock('@/components/admin/launch-watch-tab', () => {
  loaded.push('launch-watch-tab');
  return { LaunchWatchTab: () => <div data-tab="LaunchWatchTab" /> };
});

vi.mock('./_tabs/dealers-tab', () => {
  loaded.push('dealers-tab');
  return { DealersTab: () => <div data-tab="DealersTab" /> };
});
vi.mock('./_tabs/dashboard-tab', () => {
  loaded.push('dashboard-tab');
  return { DashboardTab: () => <div data-tab="DashboardTab" /> };
});
vi.mock('./_tabs/orders-tab', () => {
  loaded.push('orders-tab');
  return { OrdersTab: () => <div data-tab="OrdersTab" /> };
});
vi.mock('./_tabs/returns-tab', () => {
  loaded.push('returns-tab');
  return { ReturnsTab: () => <div data-tab="ReturnsTab" /> };
});
vi.mock('./_tabs/users-tab', () => {
  loaded.push('users-tab');
  return { UsersTab: () => <div data-tab="UsersTab" /> };
});
vi.mock('./_tabs/config-tab', () => {
  loaded.push('config-tab');
  return { ConfigTab: () => <div data-tab="ConfigTab" /> };
});
vi.mock('./_tabs/coupons-tab', () => {
  loaded.push('coupons-tab');
  return { CouponsTab: () => <div data-tab="CouponsTab" /> };
});
vi.mock('./_tabs/brands-tab', () => {
  loaded.push('brands-tab');
  return { BrandsTab: () => <div data-tab="BrandsTab" /> };
});
vi.mock('./_tabs/flash-sales-tab', () => {
  loaded.push('flash-sales-tab');
  return { FlashSalesTab: () => <div data-tab="FlashSalesTab" /> };
});
vi.mock('./_tabs/faq-tab', () => {
  loaded.push('faq-tab');
  return { FaqTab: () => <div data-tab="FaqTab" /> };
});
vi.mock('./_tabs/quick-reply-tab', () => {
  loaded.push('quick-reply-tab');
  return { QuickReplyTab: () => <div data-tab="QuickReplyTab" /> };
});
vi.mock('./_tabs/content-kit-tab', () => {
  loaded.push('content-kit-tab');
  return { ContentKitTab: () => <div data-tab="ContentKitTab" /> };
});
vi.mock('./_tabs/academy-tab', () => {
  loaded.push('academy-tab');
  return { AcademyTab: () => <div data-tab="AcademyTab" /> };
});

describe('admin/page — tab tải lười (F5)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } }));
    window.history.replaceState(null, '', '/admin');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('mở trang vào tab mặc định không nạp module của tab khác', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <QueryClientProvider client={createQueryClient()}>
          <AdminPage />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(host.querySelector('nav[aria-label="Mục quản trị"]')).not.toBeNull();
    expect(loaded).toEqual([]);
    await act(async () => root.unmount());
    host.remove();
  });

  it('page.tsx chỉ là khung: mọi tab dựng trong trang đều khai bằng next/dynamic, không còn tab viết thẳng trong tệp', () => {
    const src = readFileSync(resolve(__dirname, 'page.tsx'), 'utf8');
    const lazy = new Set([...src.matchAll(/^const (\w+) = (?:dynamic|lazyTab)\(/gm)].map((m) => m[1]!));
    const rendered = [...src.matchAll(/\{active === '\w+'[^<]*?<(\w+)/g)].map((m) => m[1]!);
    expect(rendered.length).toBeGreaterThan(50);
    // Trang mặc định, dải báo MSS (không import, không gọi API) và hai khối tài khoản đứng quanh danh sách người dùng là phần của khung.
    const shell = new Set(['OpsInboxTab', 'OrdersMssBanner', 'AccountDeletionPanel', 'AccountMergePanel']);
    expect(rendered.filter((c) => !lazy.has(c) && !shell.has(c))).toEqual([]);
    expect([...src.matchAll(/^(?:export default )?function (\w+)/gm)].map((m) => m[1])).toEqual(['AdminPage']);
    expect(src).not.toMatch(/^const [A-Z]\w*Tab = (?!lazyTab\()/m);
    expect(src.split('\n').length).toBeLessThan(600);
  });

  it('tab trong _tabs đi qua đúng 4 khối group-*, mỗi tab nằm trong đúng một khối (mỗi chunk lười thêm byte vào mọi trang)', () => {
    const src = readFileSync(resolve(__dirname, 'page.tsx'), 'utf8');
    const groups = ['group-ops', 'group-accounts', 'group-promo', 'group-content'];
    const imported = [...src.matchAll(/import\('\.\/_tabs\/([\w-]+)'\)/g)].map((m) => m[1]!);
    expect(imported.length).toBe(13);
    expect([...new Set(imported)].sort()).toEqual([...groups].sort());
    const tabs = readdirSync(resolve(__dirname, '_tabs')).filter((f) => f.endsWith('-tab.tsx')).map((f) => f.replace(/\.tsx$/, ''));
    const owners = tabs.map((t) => groups.filter((g) => readFileSync(resolve(__dirname, '_tabs', `${g}.ts`), 'utf8').includes(`from './${t}'`)));
    expect(Object.fromEntries(tabs.map((t, i) => [t, owners[i]!.length]))).toEqual(Object.fromEntries(tabs.map((t) => [t, 1])));
  });

  it('rê chuột hoặc focus vào một mục menu thì tải trước mã của đúng tab đó, chưa đổi tab', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <QueryClientProvider client={createQueryClient()}>
          <AdminPage />
        </QueryClientProvider>,
      );
    });
    const item = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('nav[aria-label="Mục quản trị"] button')].find((b) => b.textContent?.trim() === label)!;
    // Mã giảm giá nằm trong nhóm mặc định gập: mở nhóm rồi mới có mục để rê.
    act(() => host.querySelector<HTMLButtonElement>('nav[aria-label="Mục quản trị"] [role="group"][aria-label="Khuyến mãi và điểm"] button[aria-expanded="false"]')!.click());
    // Mỗi bản giả chỉ ghi tên một lần cho cả tệp: ca đứng trước không được mở hai tab này, nếu không ca này đỏ vì lý do khác.
    loaded.length = 0;
    // `import()` của cả khối có thể quá 50 ms khi máy CI bận: chờ đủ số tab, rồi thêm 50 ms để tab nạp thừa cũng kịp lộ ra.
    const settle = async (count: number) => {
      for (let i = 0; i < 80 && loaded.length < count; i++) await new Promise((r) => setTimeout(r, 50));
      await new Promise((r) => setTimeout(r, 50));
    };
    await act(async () => {
      item('Mã giảm giá').dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
      await settle(3);
    });
    // Tải trước theo khối: rê vào Mã giảm giá thì nạp cả khối Khuyến mãi, không nạp khối khác.
    expect([...loaded].sort()).toEqual(['brands-tab', 'coupons-tab', 'flash-sales-tab']);
    await act(async () => {
      item('Đơn hàng').focus();
      await settle(6);
    });
    expect([...loaded].sort()).toEqual(['brands-tab', 'coupons-tab', 'dashboard-tab', 'flash-sales-tab', 'orders-tab', 'returns-tab']);
    expect(host.querySelector('[data-tab]')).toBeNull();
    expect(window.location.search).toBe('');
    await act(async () => root.unmount());
    host.remove();
  });

  it('F12 — lượt poll hộp việc không dựng lại AdminPage (observer poll là component lá)', async () => {
    let inboxCalls = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('/admin/ops/inbox')) inboxCalls++;
      return new Response(JSON.stringify({ generatedAt: '2026-11-04T00:00:00.000Z', items: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <QueryClientProvider client={createQueryClient()}>
          <AdminPage />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    const rendersBefore = authRenders.n;
    const callsBefore = inboxCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(inboxCalls).toBeGreaterThan(callsBefore);
    expect(authRenders.n).toBe(rendersBefore);
    vi.useRealTimers();
    await act(async () => root.unmount());
    host.remove();
  });
});
