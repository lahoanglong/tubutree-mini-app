'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import {
  BadgeDollarSign,
  Bell,
  Gift,
  Heart,
  MapPin,
  Package,
  Settings,
  Sprout,
  User,
  UserRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { wheelEntryOn } from '@tubutree/app-core/commerce/wheel-entry';
import { CASHBACK_ENABLED } from '@tubutree/app-core/features';
import { useWheelEntry } from '@/components/event-wheel/wheel-entry';
import { RouteSlot } from '@/components/route-slot';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthPhase, useAuthRestoring } from '@/lib/auth-phase';
import { isWebRouteReady } from '@/lib/route-map';
import { useShellPathname } from '@/lib/shell-pathname';
import { usePublicConfig } from '@/lib/use-public-config';

interface ShellItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

const GROUPS: { group: string; items: ShellItem[] }[] = [
  {
    group: 'Mua sắm',
    items: [
      { to: '/tai-khoan', label: 'Tổng quan', icon: User },
      { to: '/tai-khoan/don-hang', label: 'Đơn hàng', icon: Package },
      { to: '/tai-khoan/yeu-thich', label: 'Yêu thích', icon: Heart },
      { to: '/tai-khoan/dia-chi', label: 'Sổ địa chỉ', icon: MapPin },
    ],
  },
  {
    group: 'Điểm & Ví',
    items: [
      { to: '/tai-khoan/diem-xanh', label: 'Điểm Xanh và hạng', icon: Sprout },
      { to: '/tai-khoan/vi-tubu', label: 'Ví Tubu', icon: Wallet },
    ],
  },
  {
    group: 'Tài khoản',
    items: [
      { to: '/tai-khoan/ho-so', label: 'Sửa hồ sơ', icon: UserRound },
      { to: '/tai-khoan/thong-bao', label: 'Thông báo', icon: Bell },
      { to: '/hoan-tien', label: 'Hoàn tiền sàn ngoài', icon: BadgeDollarSign },
      { to: '/tai-khoan/cai-dat', label: 'Cài đặt', icon: Settings },
    ],
  },
];

/** Mục đang mở: khớp đúng đường dẫn, hoặc đường dẫn con của mục (đơn hàng → chi tiết đơn); "Tổng quan" chỉ khớp đúng. */
function isActive(pathname: string, to: string): boolean {
  if (pathname === to) return true;
  if (to === '/tai-khoan') return false;
  return pathname.startsWith(`${to}/`);
}

/**
 * Khung khu tài khoản cho máy tính bảng và máy tính (từ md): cột menu 200px (240px từ lg) bên trái, nội dung bên phải, để đổi từ Ví sang Điểm, Địa chỉ… không phải
 * về Tài khoản rồi chọn lại. Dưới md khung không làm gì (children nguyên như cũ, điện thoại giống Mini App). Chỉ hiện menu khi đã
 * đăng nhập (khách thấy màn yêu cầu đăng nhập, không có gì để chuyển mục).
 *
 * Mỗi trang con tự vẽ <main> riêng (khung PAGE_WIDE/PAGE_NARROW nên tự căn giữa và có lề): trong khung này lề đó bỏ đi để nội dung
 * thẳng lề với cột, và liên kết "← Tài khoản" của từng trang (BackLink, có data-back-link) ẩn vì đã có menu.
 */
export function AccountShell({ children }: { children: ReactNode }) {
  const phase = useAuthPhase();
  const pathname = useShellPathname();
  const authed = phase === 'authenticated';
  // Mục cuối cột: chờ API riêng nên về sau, đứng cuối thì không đẩy mục nào. Chỉ hỏi ở trang Tổng quan, trang con dùng câu trả lời đã có.
  const cfg = usePublicConfig(undefined, { enabled: authed });
  const wheel = useWheelEntry('account', { on: authed && wheelEntryOn(cfg), fetch: pathname === '/tai-khoan' });
  // Chỉ khi ĐANG KHÔI PHỤC một phiên có sẵn (cờ tubu_web_session) mới dựng khung hai cột với menu khung xương, để phiên về thì nội dung không
  // dịch ngang 264px. Phase 'loading' một mình không đủ: SSR và lần render đầu ai cũng 'loading', khách vãng lai sẽ thấy khung rồi nhảy.
  const restoring = useAuthRestoring();
  // 'unavailable' (cờ còn, mất mạng lúc khôi phục) giữ nguyên khung xương: bỏ khung ở đây sẽ là cú nhảy ngang thứ hai. Phiên hết hạn thật
  // thì cờ bị xoá → khách → khung gỡ đúng một lần.
  const waiting = restoring || phase === 'unavailable';
  const framed = authed || waiting;

  const settled = phase === 'authenticated' || phase === 'guest';
  useEffect(() => {
    // Biết kết quả rồi (đã đăng nhập hoặc là khách): gỡ dấu của script khởi động, từ đây khung do state quyết định.
    if (settled) document.documentElement.removeAttribute('data-restoring');
  }, [settled]);

  // Lần dựng đầu (SSR và hydrate) state luôn là "chưa biết": bố cục khung do thuộc tính data-restoring trên <html> (script ở <head> đặt
  // từ cờ phiên) quyết định bằng CSS, nên HTML server giống nhau cho mọi người và không lệch hydrate; sau mount state React thay thế.
  // Tailwind chỉ nhận lớp viết nguyên văn (không ghép chuỗi), nên các lớp "boot" ghi đủ từng cái.
  const frameCls = 'md:grid md:grid-cols-[12.5rem_minmax(0,1fr)] md:items-start md:gap-6 md:px-6 md:pt-6 lg:grid-cols-[240px_minmax(0,1fr)]';
  const bootFrameCls =
    '[html[data-restoring]_&]:md:grid [html[data-restoring]_&]:md:grid-cols-[12.5rem_minmax(0,1fr)] [html[data-restoring]_&]:md:items-start [html[data-restoring]_&]:md:gap-6 [html[data-restoring]_&]:md:px-6 [html[data-restoring]_&]:md:pt-6 [html[data-restoring]_&]:lg:grid-cols-[240px_minmax(0,1fr)]';
  const innerFrameCls = 'min-w-0 md:[&_main]:mx-0 md:[&_main]:px-0 md:[&_main.max-w-frame]:max-w-none md:[&_[data-back-link]]:hidden';
  const bootInnerCls =
    'min-w-0 [html[data-restoring]_&]:md:[&_main]:mx-0 [html[data-restoring]_&]:md:[&_main]:px-0 [html[data-restoring]_&]:md:[&_main.max-w-frame]:max-w-none [html[data-restoring]_&]:md:[&_[data-back-link]]:hidden';

  // Cây DOM giữ nguyên khi phiên đổi từ đang kiểm tra sang đã đăng nhập (chỉ lớp và menu thay đổi): trang con không bị dựng lại.
  return (
    <div className={`mx-auto w-full max-w-frame ${framed ? frameCls : bootFrameCls}`}>
      {!authed && (
        <div
          aria-hidden="true"
          data-testid="account-shell-nav-skeleton"
          className={waiting ? 'hidden md:block' : 'hidden [html[data-restoring]_&]:md:block'}
        >
          {[0, 1, 2].map((g) => (
            <div key={g} className="mb-4 space-y-2">
              <Skeleton width={90} height={12} />
              {[0, 1, 2, 3].map((r) => (
                <Skeleton key={r} height={36} />
              ))}
            </div>
          ))}
        </div>
      )}
      {authed && (
        <nav
          aria-label="Menu tài khoản"
          data-testid="account-shell-nav"
          className="hidden md:sticky md:top-[calc(var(--header-h)+16px)] md:block md:max-h-[calc(100vh-var(--header-h)-32px)] md:self-start md:overflow-y-auto"
        >
          {GROUPS.map((g) => {
            const items = g.items.filter((i) => isWebRouteReady(i.to) && (CASHBACK_ENABLED || i.to !== '/hoan-tien'));
            if (items.length === 0) return null;
            return (
              <div key={g.group} className="mb-4">
                <h2 className="mb-1 px-3 text-caption font-semibold uppercase tracking-wide text-[color:var(--color-text-secondary)]">
                  {g.group}
                </h2>
                <ul>
                  {items.map((i) => {
                    const active = isActive(pathname, i.to);
                    return (
                      <li key={i.to}>
                        <Link
                          href={i.to}
                          aria-current={active ? 'page' : undefined}
                          className={`flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm transition hover:bg-[var(--color-action-secondary-bg)] ${
                            active ? 'bg-[var(--color-action-secondary-bg)] font-semibold text-[color:var(--color-action-secondary-fg)]' : 'text-[color:var(--color-text-primary)]'
                          }`}
                        >
                          <i.icon
                            className="h-4 w-4 flex-none text-[color:var(--color-text-brand)]"
                            aria-hidden="true"
                          />
                          {i.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          {wheel && (
            <Link
              href={wheel.to}
              className="flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm text-[color:var(--color-text-primary)] transition hover:bg-[var(--color-action-secondary-bg)]"
            >
              <Gift className="h-4 w-4 flex-none text-[color:var(--color-text-brand)]" aria-hidden="true" />
              {wheel.label}
            </Link>
          )}
        </nav>
      )}
      <div className={framed ? innerFrameCls : bootInnerCls}>
        <RouteSlot>{children}</RouteSlot>
      </div>
    </div>
  );
}
