'use client';

// Nguồn: apps/miniapp/src/components/back-button.tsx (nút quay lại tròn nổi, ẩn ở 5 trang gốc)
import { useEffect, useLayoutEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useOptionalPathname, useOptionalRouter } from '@/lib/optional-nav';
import { backWouldLoop, climbOnNextReplace, historyDepth, previousPath, trackHistoryDepth } from '@/lib/nav-depth';
import { isWebRouteReady } from '@/lib/route-map';
import { isWebRootPath, showsWebBottomNav } from '@/lib/web-nav';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Trang cha hợp lý trong web: bỏ dần đoạn cuối của đường dẫn tới route đã có, không thì trang chủ. */
function parentOf(pathname: string | null): string {
  const parts = (pathname ?? '').split('/').filter(Boolean);
  while (parts.length > 1) {
    parts.pop();
    const candidate = `/${parts.join('/')}`;
    if (isWebRouteReady(candidate)) return candidate;
  }
  return '/';
}

// Nhiều bản BackButton có thể cùng gắn; chỉ gỡ lớp khỏi body khi bản cuối biến mất.
let showing = 0;

export interface BackButtonProps {
  /** Trang đích khi chưa có lịch sử trong web (mở thẳng link chia sẻ); bỏ trống thì lấy trang cha PageHeader khai báo, rồi suy từ đường dẫn. */
  fallbackHref?: string;
  /** Lớp thêm cho nút; PageHeader/BackLink của web dùng `md:hidden` để nút nổi chỉ có ở điện thoại. */
  className?: string;
}

/** Nút lùi NỔI cho trang con: top-left, tròn 44px. Gắn `with-back-btn` lên <body> khi hiện để CSS đệm đỉnh `.page`. */
export default function BackButton({ fallbackHref, className }: BackButtonProps) {
  const router = useOptionalRouter();
  const pathname = useOptionalPathname();
  // Trang khám phá có thanh đáy (`/vuon-xanh`, `/cong-dong`, `/doi-rac`) mở thẳng (độ sâu 0): thanh đáy đã lo việc về tab gốc, nút lùi chỉ trùng việc.
  // Độ sâu chỉ đọc được ở trình duyệt nên HTML máy chủ vẫn có nút; ẩn sau khi gắn (trước lần vẽ đầu, `useLayoutEffect`).
  const [rootEntry, setRootEntry] = useState(false);
  useIsoLayoutEffect(() => {
    setRootEntry(showsWebBottomNav(pathname) && historyDepth() === 0);
  }, [pathname]);
  const show = !isWebRootPath(pathname) && !rootEntry;

  // `no-back-btn`: PageHeader bỏ 48px chừa cho nút (globals.css).
  useIsoLayoutEffect(() => {
    if (!rootEntry) return;
    document.body.classList.add('no-back-btn');
    return () => document.body.classList.remove('no-back-btn');
  }, [rootEntry]);

  useEffect(() => {
    trackHistoryDepth();
  }, []);

  useEffect(() => {
    if (!show) return;
    showing += 1;
    document.body.classList.add('with-back-btn');
    return () => {
      showing -= 1;
      if (showing === 0) document.body.classList.remove('with-back-btn');
    };
  }, [show]);

  // Nút lùi nổi đè lên nội dung khi cuộn; cuộn xuống thì nền thanh đặc lên (ở đỉnh vẫn trong suốt để ảnh hero tràn mép).
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!show) return;
    setScrolled(window.scrollY > 8);
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [show, pathname]);

  if (!show) return null;

  return (
    <>
      <div
        aria-hidden="true"
        data-back-bar=""
        // Đệm đỉnh 48px bật theo `[data-back-bar]` ngay từ HTML máy chủ (globals.css); trang khám phá có thanh đáy chỉ biết có nút hay không sau khi gắn.
        data-back-root-candidate={showsWebBottomNav(pathname) ? '' : undefined}
        data-scrolled={scrolled ? 'true' : 'false'}
        className={className}
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: 'calc(var(--safe-top) + 56px)',
          zIndex: 'calc(var(--z-web-back) - 1)',
          background: 'var(--color-bg-surface)',
          borderBottom: '1px solid var(--color-border-subtle)',
          opacity: scrolled ? 1 : 0,
          pointerEvents: scrolled ? 'auto' : 'none',
          transition: 'opacity 150ms',
        }}
      />
      <button
        type="button"
        aria-label="Quay lại"
        className={className ? `tubu-press ${className}` : 'tubu-press'}
        onClick={() => {
          // Có mục lịch sử trước đó trong web thì lùi một bước, trừ khi lùi chỉ đưa về chính màn này (mục trước cùng trang, khác tab/bộ lọc, hoặc
          // vòng A → B → A). Không lùi được thì đi tới trang cha bằng replace: back() ở mục đầu sẽ rời site (link chia sẻ, tab mới), và mục thay thế
          // mang độ sâu 0 để bấm tiếp còn leo lên, không dội về trang con.
          const here = window.location.pathname;
          const loops = historyDepth() > 0 && backWouldLoop(here);
          if (historyDepth() > 0 && !loops) {
            if (router) router.back();
            else window.history.back();
            return;
          }
          const declared = document
            .querySelector('[data-back-href]')
            ?.getAttribute('data-back-href');
          let target = fallbackHref ?? declared ?? parentOf(pathname);
          // Trang khai báo đích là chính đường dẫn trần của nó khi màn con nằm trên query (?su-kien=<mã>): bỏ query là về cha, không phải vòng.
          if (target === pathname && window.location.search !== '') {
            if (previousPath() === target) {
              if (router) router.back();
              else window.history.back();
              return;
            }
          } else if (target === pathname) target = '/';
          if (loops) climbOnNextReplace(target);
          if (router) router.replace(target);
          else window.location.replace(target);
        }}
        style={{
          position: 'fixed',
          top: 'calc(var(--safe-top) + 8px)',
          left: 12,
          zIndex: 'calc(var(--z-web-back) + 1)',
          width: 44,
          height: 44,
          borderRadius: '50%',
          border: 'none',
          background: 'var(--color-bg-surface)',
          boxShadow: 'var(--elevation-2)',
          display: 'grid',
          placeItems: 'center',
          padding: 0,
          cursor: 'pointer',
        }}
      >
        <ChevronLeft size={24} color="var(--color-text-primary)" strokeWidth={2.2} />
      </button>
    </>
  );
}
