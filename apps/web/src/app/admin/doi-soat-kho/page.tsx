'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { HelpButton } from '@/components/admin/help-button';
import { LoadError, Notice, chipClass } from '@/components/admin/ui';
import { getOpsAccess } from '@/lib/admin-client';
import { useAuth } from '@/lib/auth-context';
import { CATALOG_DIFF_TAB } from './catalog-diff-api';
import { CatalogDiffBoard } from './catalog-diff-board';
import { ReconcileBoard } from './reconcile-board';
import { RESTOCK_PLAN_TAB } from './restock-plan-api';
import { RestockPlanner } from './restock-planner';
import BackLink from '@/components/back-link';

type StockTab = 'reconcile' | 'plan' | 'catalog';

const TABS: { key: StockTab; label: string; title: string; intro: string; note?: string }[] = [
  {
    key: 'reconcile',
    label: 'Đối soát tồn',
    title: 'Đối soát tồn Pancake',
    intro: 'Biến thể hàng kho Tubu đang bán có tồn cửa hàng lệch Pancake, tồn âm, hoặc chưa gắn Pancake.',
    note: 'Tồn cửa hàng đúng ra = số Pancake lần đồng bộ gần nhất − số đang giữ chỗ cho đơn chưa đẩy. Trang chỉ đọc: sửa tồn ở Pancake rồi chờ lượt đồng bộ kế tiếp.',
  },
  {
    key: 'catalog',
    label: 'So với web',
    title: 'Đối soát Pancake và web',
    intro: 'Món lệch giá, lệch tồn, bán/ẩn khác nhau hoặc thiếu một bên giữa Pancake và web. Đọc trực tiếp từ Pancake, chỉ đọc, không sửa gì.',
  },
  {
    key: 'plan',
    label: 'Kế hoạch nhập hàng',
    title: 'Kế hoạch nhập hàng',
    intro: 'Số nên đặt nhà cung cấp cho từng biến thể hàng kho Tubu, từ tồn bán được, tốc độ bán 14 ngày và khách đang chờ báo hàng về.',
  },
];

function readTab(): StockTab {
  const tab = new URLSearchParams(window.location.search).get('tab');
  return tab === RESTOCK_PLAN_TAB ? 'plan' : tab === CATALOG_DIFF_TAB ? 'catalog' : 'reconcile';
}

/**
 * Trang kho, hai bảng chỉ đọc cùng quyền (ADMIN và nhân viên nhóm KHO):
 * - "Đối soát tồn Pancake" (`GET /admin/pancake-reconcile`): so tồn cửa hàng của từng biến thể với số Pancake lần đồng bộ gần nhất; chỉ ADMIN
 *   sửa sản phẩm ngay trên trang.
 * - "Kế hoạch nhập hàng" (`GET /admin/restock-planner`, `?tab=nhap-hang`): số nên đặt nhà cung cấp và file đặt hàng.
 */
export default function StockReconcilePage() {
  const { user, status, initialized } = useAuth();
  const role = user?.role;
  const accessQ = useQuery({ queryKey: ['admin-ops-access'], queryFn: getOpsAccess, enabled: status === 'authenticated' && role === 'STAFF' });
  // Đọc tab (và để bàn đối soát đọc `flag`/`q`) SAU khi mount: bấm Link từ menu thì Next chỉ đổi URL ở pha commit, lúc render đầu
  // `window.location` còn là trang cũ. Chưa biết tab thì chưa dựng bảng nào, nên bàn đối soát không ghi đè URL trước khi tab được đọc.
  const [tab, setTab] = useState<StockTab | null>(null);
  useEffect(() => setTab(readTab()), []);
  // Bộ lọc bàn đối soát đang có trên URL khi sang tab nhập hàng: quay lại thì trả đúng `flag`/`q` cũ.
  const reconcileSearch = useRef('');
  const selectTab = (next: StockTab) => {
    if (next === tab) return;
    const path = window.location.pathname;
    if (tab === 'reconcile') reconcileSearch.current = window.location.search;
    const search = next === 'plan' ? `?tab=${RESTOCK_PLAN_TAB}` : next === 'catalog' ? `?tab=${CATALOG_DIFF_TAB}` : reconcileSearch.current;
    window.history.replaceState(window.history.state, '', `${path}${search}`);
    setTab(next);
  };

  if (!initialized || status === 'loading') return <Center>Đang tải…</Center>;
  if (status !== 'authenticated')
    return (
      <Center>
        Cần đăng nhập tài khoản quản trị.{' '}
        <Link href="/dang-nhap" className="inline-flex min-h-[44px] items-center font-semibold text-forest-700 underline">
          Đăng nhập
        </Link>
      </Center>
    );
  if (role === 'STAFF' && accessQ.isLoading) return <Center>Đang tải…</Center>;
  if (role === 'STAFF' && accessQ.isError)
    return (
      <Center>
        <LoadError message="Không tải được quyền của bạn." onRetry={() => accessQ.refetch()} retrying={accessQ.isFetching} />
      </Center>
    );
  const isAdmin = role === 'ADMIN';
  const isKho = role === 'STAFF' && (accessQ.data?.staffPermissions ?? []).includes('KHO');
  if (!isAdmin && !isKho) return <Center>Chỉ quản trị viên và nhân viên kho xem được trang đối soát tồn.</Center>;

  if (tab === null) return <Center>Đang tải…</Center>;
  // Bảng Pancake ↔ web gọi Pancake thật và lộ giá nên API chỉ nhận ADMIN: nhân viên KHO không thấy tab và đường dẫn trực tiếp rơi về đối soát tồn.
  const tabs = isAdmin ? TABS : TABS.filter((t) => t.key !== 'catalog');
  const current = tabs.find((t) => t.key === tab) ?? tabs[0]!;
  const active = current.key;
  return (
    <main id="admin-main" className="mx-auto w-full max-w-2xl px-4 pb-6 pt-1 text-stone-900 md:max-w-5xl md:pt-4">
      <div className="flex flex-wrap items-center gap-x-2 md:gap-y-1">
        <h1 className="min-w-0 flex-1 break-words font-display text-base font-semibold md:flex-none md:text-xl">{current.title}</h1>
        {/* `key`: đổi bảng thì khung giải thích của bảng cũ đóng lại. */}
        <HelpButton key={active}>
          <p>{current.intro}</p>
          {current.note && <p>{current.note}</p>}
        </HelpButton>
        <div className="md:order-1 md:ml-auto">
          <BackLink href="/admin" showOnPhone>
            ← Trang quản trị
          </BackLink>
        </div>
        <div className="flex w-full gap-1.5 overflow-x-auto md:w-auto [&>button]:shrink-0" role="group" aria-label="Chọn bảng kho" data-stock-tabs>
          {tabs.map((t) => (
            <button key={t.key} type="button" aria-pressed={active === t.key} onClick={() => selectTab(t.key)} className={chipClass(active === t.key)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'catalog' && !isAdmin && (
        <div className="mt-2">
          <Notice tone="warning" role="status">
            Bạn chưa có quyền mở So với web. Chỉ quản trị viên mở được.
          </Notice>
        </div>
      )}
      <div className="mt-1 md:mt-3">{active === 'plan' ? <RestockPlanner /> : active === 'catalog' ? <CatalogDiffBoard /> : <ReconcileBoard canEdit={isAdmin} />}</div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
