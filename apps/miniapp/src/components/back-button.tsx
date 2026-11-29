import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'zmp-ui';
import { ChevronLeft } from 'lucide-react';
import { useStorefrontContext } from '../store/storefront-context';
import { canPop, isRootPath, recordVisit, smartBack } from '../lib/smart-nav';
import { isBackableRoot, parentPath } from './nav-config';

/**
 * Nút back NỔI cho trang con. Vì đã ẩn actionBar gốc Zalo (immersive, content tràn
 * viền lên), trang con không còn nút back native → component này thay thế.
 * Đặt top-LEFT để tránh capsule (⋯ ✕) của Zalo luôn nằm top-right.
 * Ẩn ở các tab gốc (nav-config.ts — đã có BottomNav).
 *
 * Khi hiện, gắn class `with-back-btn` lên <body> để CSS đệm thêm đỉnh cho .page
 * (nội dung không bị nút back đè) — trừ trang hero full-bleed (.page-bleed).
 */
/** Thanh đặc phía sau nút lùi: cao 56px + vùng an toàn, cùng bề cao với PageHeader (đệm 48px) nên nội dung cuộn lên không chui dưới nút. */
function BAR_STYLE(solid: boolean, zIndex: number): React.CSSProperties {
  return {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    height: 'calc(var(--safe-top) + 56px)',
    zIndex,
    background: 'var(--color-bg-surface)',
    borderBottom: '1px solid var(--color-border-subtle)',
    opacity: solid ? 1 : 0,
    pointerEvents: solid ? 'auto' : 'none',
    transition: 'opacity 150ms',
  };
}

export default function BackButton() {
  const navigate = useNavigate();
  const location = useLocation();
  const sfSlug = useStorefrontContext((s) => s.slug);
  const sfKind = useStorefrontContext((s) => s.kind);
  const rawFrom = (location.state as { from?: string } | null)?.from;
  const fromPath =
    typeof rawFrom === 'string' && rawFrom !== location.pathname ? rawFrom : undefined;
  // Tab gốc ẩn nút (có BottomNav; nút nổi ở đó chỉ gây lùi vòng). Ngoại lệ duy nhất: `/points/scan` vào bằng PUSH từ trang con (`isBackableRoot`).
  const show = !isRootPath(location.pathname) || isBackableRoot(location.pathname, location.state, canPop);

  // Vết đường dẫn cho `smartNavigate` biết trang ngay trước (xem lib/smart-nav.ts). Ghi cả khi nút ẩn vì tab gốc cũng là "trang trước".
  const fullPath = location.pathname + (location.search ?? '');
  useEffect(() => {
    recordVisit(fullPath);
  }, [fullPath]);

  useEffect(() => {
    document.body.classList.toggle('with-back-btn', show);
    return () => document.body.classList.remove('with-back-btn');
  }, [show]);

  // Nút lùi nổi đè lên nội dung khi cuộn; cuộn xuống thì nền thanh đặc lên (ở đỉnh vẫn trong suốt để ảnh hero tràn mép).
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!show) return;
    setScrolled(false);
    // Cuộn xảy ra ở .zaui-page chứ không ở window; sự kiện scroll không nổi bọt nên bắt ở pha capture trên document.
    const onScroll = (e: Event) => {
      const t = e.target;
      // Hàng ngang, sheet, danh sách con cũng phát scroll; chỉ vùng cuộn của trang (hoặc document) quyết định thanh.
      if (t instanceof Element) {
        if (!t.classList.contains('zaui-page')) return;
        setScrolled(t.scrollTop > 8);
      } else {
        setScrolled(window.scrollY > 8);
      }
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, [show, location.pathname]);

  if (!show) return null;

  return (
    <>
      <div
        aria-hidden="true"
        data-back-bar=""
        data-scrolled={scrolled ? 'true' : 'false'}
        style={BAR_STYLE(scrolled, 199)}
      />
      <button
        type="button"
        aria-label="Quay lại"
        className="tubu-press"
        onClick={() => {
          // Còn lịch sử thì lùi thật (navigate(-1)); `state.from` chỉ còn là đích khi mở thẳng trang con (share-link/thông báo, idx 0). Lùi mà quay
          // vòng về chính màn này thì về trang cha cố định, không theo `state.from` (nó có thể chính là màn kia của vòng).
          const parent = sfSlug ? (sfKind === 'brand' ? `/brand/${sfSlug}` : `/s/${sfSlug}`) : parentPath(location.pathname);
          smartBack(navigate, fromPath ?? parent, { currentPath: location.pathname, parentPath: parent === location.pathname ? '/' : parent });
        }}
        style={{
          position: 'fixed',
          top: 'calc(var(--safe-top) + 8px)',
          left: 12,
          // 201, cao hơn thanh tên shop (`ShopTopBar`, 200): nút lùi đứng trước nội dung trong DOM (thứ tự Tab) nên cùng 200 thì thanh đó vẽ đè lên nó.
          zIndex: 201,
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
