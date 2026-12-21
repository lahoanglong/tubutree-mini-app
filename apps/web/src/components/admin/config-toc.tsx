'use client';

import { useEffect, type MouseEvent } from 'react';

/** Mục của tab Cấu hình: `id` cũng là anchor URL (`/admin?tab=config#diem-xanh`). */
export const CONFIG_SECTIONS = [
  { id: 'bat-tat-tinh-nang', label: 'Bật/tắt tính năng' },
  { id: 'thong-tin-cua-hang', label: 'Thông tin cửa hàng' },
  { id: 'luat-doi-tac', label: 'Luật đối tác' },
  { id: 'diem-xanh', label: 'Điểm Xanh' },
  { id: 'cai-dat-ky-thuat', label: 'Cài đặt kỹ thuật' },
] as const;
export type ConfigSectionId = (typeof CONFIG_SECTIONS)[number]['id'];

const isSectionId = (v: string): v is ConfigSectionId => CONFIG_SECTIONS.some((s) => s.id === v);

function scrollToSection(id: ConfigSectionId) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  // Link neo gốc bị chặn (preventDefault) nên tự chuyển tiêu điểm vào thẻ: Tab tiếp theo đi vào nội dung thẻ, không quay lại mục lục.
  if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

/**
 * Mục lục đầu tab Cấu hình. Bấm một mục thì cuộn tới thẻ và ghi `#anchor` vào URL (replaceState, không thêm bước "quay lại").
 * Mở trang đã có `#anchor` (hoặc đổi hash) thì cuộn tới đúng thẻ; `#cai-dat-ky-thuat` mở luôn khối gập qua `onOpenTechnical`.
 * `ready` = cấu hình đã về: các thẻ phía trên dựng xong mới đổi chiều cao, cuộn trước đó thì thẻ đích bị đẩy khỏi màn.
 */
export function ConfigToc({ onOpenTechnical, ready = true }: { onOpenTechnical: () => void; ready?: boolean }) {
  useEffect(() => {
    if (!ready) return;
    const go = () => {
      const id = window.location.hash.replace(/^#/, '');
      if (!isSectionId(id)) return;
      if (id === 'cai-dat-ky-thuat') onOpenTechnical();
      // Chờ một nhịp vẽ: khối gập vừa mở và các thẻ vừa dựng thì vị trí mới đúng.
      window.requestAnimationFrame(() => scrollToSection(id));
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, [onOpenTechnical, ready]);

  const onClick = (e: MouseEvent<HTMLAnchorElement>, id: ConfigSectionId) => {
    e.preventDefault();
    if (id === 'cai-dat-ky-thuat') onOpenTechnical();
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${id}`);
    window.requestAnimationFrame(() => scrollToSection(id));
  };

  return (
    <nav aria-label="Mục lục Cấu hình" data-config-toc className="flex flex-wrap gap-2">
      {CONFIG_SECTIONS.map((s) => (
        <a
          key={s.id}
          href={`#${s.id}`}
          onClick={(e) => onClick(e, s.id)}
          className="inline-flex min-h-[44px] items-center rounded-control border border-stone-450 bg-stone-0 px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-50 sm:min-h-[36px]"
        >
          {s.label}
        </a>
      ))}
    </nav>
  );
}
