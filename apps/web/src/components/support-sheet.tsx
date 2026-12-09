'use client';

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, ChevronRight, MessageSquare, PackageSearch, RotateCcw, type LucideIcon } from 'lucide-react';
import { supportContactQuery } from '@tubutree/app-core/queries/config';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Icon } from '@/components/mini';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { formatPhoneDisplay } from '@/lib/phone-display';
import { platformBridge } from '@/lib/platform-bridge';
import { loginHref } from '@/lib/return-to';
import { usePublicConfig } from '@/lib/use-public-config';

/** Khớp mặc định của API: lỗi đọc cấu hình thì khách vẫn còn đường liên hệ. */
const DEFAULT_SUPPORT = { hotline: '0984 606 774', email: 'tubutree@gmail.com' };
const ROW = 'tubu-press flex min-h-14 w-full items-center gap-3 rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 text-left';

function Body({ icon, title, hint }: { icon: LucideIcon; title: string; hint: string }) {
  return (
    <>
      <span aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-[var(--color-bg-subtle)] text-[color:var(--color-text-brand)]">
        <Icon icon={icon} size="md" tone="current" />
      </span>
      <span className="min-w-0 flex-1">
        <span data-support-title="" className="block truncate text-sm font-semibold text-[color:var(--color-text-primary)]">
          {title}
        </span>
        <span className="block truncate text-xs text-[color:var(--color-text-secondary)]">{hint}</span>
      </span>
      <Icon icon={ChevronRight} size="sm" tone="muted" />
    </>
  );
}

function RowLink({ id, href, ...body }: { id: string; href: string; icon: LucideIcon; title: string; hint: string }): ReactNode {
  return (
    <Link href={href} data-support={id} className={ROW}>
      <Body {...body} />
    </Link>
  );
}

/**
 * Nội dung bottom sheet Hỗ trợ (kiểu Be/Grab): 4 mục rõ ràng, mỗi mục một việc: Hỏi đơn hàng, Đổi trả hàng, Hỏi cách dùng, Chat Zalo OA. Quy tắc kênh chat như SupportContact:
 * chat bật và đã đăng nhập → vào chat kèm mã đơn; chưa đăng nhập → mời đăng nhập rồi vào chat; chat tắt → Zalo OA kèm mã đơn làm ngữ cảnh. Mục Chat Zalo OA ẩn khi không có OA.
 * Dòng nhỏ cuối giữ đường gọi trực tiếp (hotline, email) để không mất kênh nào.
 */
export function SupportSheetBody({ orderCode }: { orderCode?: string }) {
  const chatOn = usePublicConfig().chat?.enabled === true;
  const phase = useAuthPhase();
  const supportQ = useQuery({ ...supportContactQuery(coreHttp), staleTime: 10 * 60_000 });
  const support = supportQ.isError ? DEFAULT_SUPPORT : supportQ.data;
  const hasOA = platformBridge.oa.available;
  const openingRef = useRef(false);
  const [, setBusy] = useState(false);
  const context = orderCode ? fillCopy('support.orderContext', { code: orderCode }) : undefined;

  const openOa = async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    setBusy(true);
    try {
      await platformBridge.oa.openChat(context);
    } finally {
      openingRef.current = false;
      setBusy(false);
    }
  };

  const chatPath = orderCode ? `/ho-tro/chat?order=${encodeURIComponent(orderCode)}` : '/ho-tro/chat';
  const orderBody = { icon: PackageSearch, title: 'Hỏi đơn hàng', hint: orderCode ? `Đơn ${orderCode}: giao đến đâu, đổi địa chỉ` : 'Đơn đang ở đâu, đổi địa chỉ' };
  const hotline = support?.hotline ?? null;
  const email = support?.email ?? null;

  return (
    <div className="flex flex-col gap-2" data-testid="support-sheet">
      {chatOn ? (
        <RowLink id="order" href={phase === 'authenticated' ? chatPath : loginHref(chatPath)} {...orderBody} />
      ) : hasOA ? (
        <button type="button" data-support="order" className={ROW} onClick={() => void openOa()}>
          <Body {...orderBody} />
        </button>
      ) : (
        <RowLink id="order" href="/tai-khoan/don-hang" {...orderBody} />
      )}
      <RowLink id="returns" href="/chinh-sach/doi-tra" icon={RotateCcw} title="Đổi trả hàng" hint="Hàng lỗi, giao sai, muốn đổi" />
      <RowLink id="howto" href="/cam-nang" icon={BookOpen} title="Hỏi cách dùng" hint="Hướng dẫn dùng sản phẩm" />
      {hasOA && (
        <button type="button" data-support="oa" className={ROW} onClick={() => void openOa()}>
          <Body icon={MessageSquare} title="Chat Zalo OA" hint="Nhắn trực tiếp cho Tubu Tree" />
        </button>
      )}
      {(hotline || email) && (
        <p className="m-0 flex flex-wrap items-center justify-center gap-x-3 pt-1 text-xs text-[color:var(--color-text-secondary)]">
          {hotline && (
            <a className="inline-flex min-h-11 items-center font-semibold underline" style={{ fontVariantNumeric: 'tabular-nums' }} href={`tel:${hotline.replace(/[^\d+]/g, '')}`}>
              {fillCopy('support.hotline', { phone: formatPhoneDisplay(hotline) })}
            </a>
          )}
          {email && (
            <a
              className="inline-flex min-h-11 items-center underline"
              href={orderCode ? `mailto:${email}?subject=${encodeURIComponent(fillCopy('support.orderContext', { code: orderCode }))}` : `mailto:${email}`}
            >
              {email}
            </a>
          )}
        </p>
      )}
    </div>
  );
}
