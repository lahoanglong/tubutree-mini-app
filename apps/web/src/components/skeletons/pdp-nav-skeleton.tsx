'use client';

import { useEffect, useState, type ComponentType } from 'react';
import { ChevronLeft } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { PAGE_WIDE } from '@/lib/page-frame';
import { PDP_NAV_EVENT } from './pdp-nav-event';

/** Khung xương trang chi tiết tải ở chunk riêng ngay sau khi hydrate (không tính vào JS tải lần đầu của mọi trang); tới lúc khách bấm sản phẩm thì thường đã về. */
let loaded: ComponentType | null = null;
let loading: Promise<void> | null = null;
export function loadSkeleton(): Promise<void> {
  loading ??= import('./route-skeleton').then((m) => {
    loaded = m.ProductDetailSkeleton;
  });
  return loading;
}

const PDP_PATH = /^\/san-pham\/[^/]+\/?$/;
// Chỉ là lưới an toàn khi điều hướng hỏng hẳn: mạng chậm thì giữ khung tới khi đường dẫn đổi.
const MAX_WAIT_MS = 20000;

function pdpPathOf(href: string): string | null {
  try {
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin || !PDP_PATH.test(url.pathname) || url.pathname === window.location.pathname) return null;
    return url.pathname;
  } catch {
    return null;
  }
}

/**
 * Khung chờ trang chi tiết sản phẩm ngay lúc bấm vào đường dẫn sản phẩm. Làm bằng `loading.tsx` thì trang không tồn tại trả 200
 * thay vì 404 (Next gửi mã trạng thái cùng khung chờ), nên khung chờ nằm phía trình duyệt: mã trạng thái của máy chủ không đổi.
 */
export function PdpNavSkeleton() {
  const pathname = usePathname();
  const [target, setTarget] = useState<string | null>(null);
  const [Skeleton, setSkeleton] = useState<ComponentType | null>(() => loaded);
  useEffect(() => {
    if (Skeleton) return;
    let alive = true;
    void loadSkeleton().then(() => {
      if (alive) setSkeleton(() => loaded);
    });
    return () => {
      alive = false;
    };
  }, [Skeleton]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const el = e.target instanceof Element ? e.target : null;
      const a = el?.closest('a');
      if (!a || el?.closest('button') || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const path = pdpPathOf(a.href);
      if (path) setTarget(path);
    };
    const onAnnounce = (e: Event) => {
      const path = pdpPathOf(String((e as CustomEvent).detail));
      if (path) setTarget(path);
    };
    document.addEventListener('click', onClick);
    window.addEventListener(PDP_NAV_EVENT, onAnnounce);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener(PDP_NAV_EVENT, onAnnounce);
    };
  }, []);

  useEffect(() => setTarget(null), [pathname]);

  useEffect(() => {
    if (target === null) return;
    const t = setTimeout(() => setTarget(null), MAX_WAIT_MS);
    return () => clearTimeout(t);
  }, [target]);

  if (target === null || target === pathname || !Skeleton) return null;
  return (
    <div data-testid="pdp-nav-skeleton" className="fixed inset-x-0 bottom-0 top-[var(--header-h)] z-50 overflow-hidden bg-[var(--color-bg-canvas)]">
      <button
        type="button"
        aria-label="Quay lại"
        onClick={() => {
          // Next chưa đẩy mục lịch sử mới (back() lùi quá một trang, khách vào từ link Zalo rời site) và không có cách huỷ điều hướng
          // đang chờ: router.replace về chính trang này bị xếp sau, rồi trang SP về vẫn hiện dưới URL cũ. Tải lại trang hiện tại là cách duy nhất ở lại.
          setTarget(null);
          window.location.reload();
        }}
        className="absolute left-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow md:hidden"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden="true" />
      </button>
      <div data-page-bleed className={`${PAGE_WIDE} pb-6 pt-2 max-md:px-0 max-md:py-0`}>
        <Skeleton />
      </div>
    </div>
  );
}
