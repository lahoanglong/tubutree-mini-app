'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Gift } from 'lucide-react';
import { wheelEntryQuery, wheelEntryView, type WheelEntrySurface } from '@tubutree/app-core/commerce/wheel-entry';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { Icon, Text } from '@/components/mini';

/**
 * Lối vào trang quay cho một màn; null khi cờ tắt (`on`), chưa biết, không có gì hoặc lỗi. `fetch: false` chỉ đọc câu trả lời trang Tổng quan đã
 * lấy: cột trái Tài khoản nằm ở mọi trang con, để cột tự hỏi thì Tổng quan gọi API hai lượt và mỗi trang con gọi thêm một lượt.
 */
export function useWheelEntry(surface: WheelEntrySurface, { on, fetch = true }: { on: boolean; fetch?: boolean }) {
  const phase = useAuthPhase();
  const { user } = useAuth();
  const known = phase === 'authenticated' || phase === 'guest';
  const q = useQuery({ ...wheelEntryQuery(coreHttp, phase === 'authenticated' ? (user?.id ?? null) : null), enabled: on && fetch && known });
  // Đơn vừa đặt có thể đã mang quà đi: ở màn này chờ câu trả lời mới, không vẽ số quà trong bộ nhớ đệm rồi lại gỡ.
  if (!on || !known || q.isError || (surface === 'order' && !q.isFetchedAfterMount)) return null;
  return wheelEntryView(q.data, surface);
}

/**
 * Dòng về muộn đứng cuối trang, ngay trên chân trang: chèn vào lúc khách đang thấy chân trang là đẩy nó đi. Lúc đó chưa dựng gì, chờ chân trang ra
 * khỏi màn rồi mới dựng. Trang có hai bản chân trang (điện thoại, máy tính), bản đang ẩn luôn tính là ngoài màn.
 */
export function BelowFoldRow({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const footers = document.querySelectorAll('footer');
    if (!footers.length || typeof IntersectionObserver === 'undefined') {
      setShown(true);
      return;
    }
    const inView = new Set<Element>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) inView.add(e.target);
        else inView.delete(e.target);
      }
      if (inView.size) return;
      io.disconnect();
      setShown(true);
    });
    footers.forEach((f) => io.observe(f));
    return () => io.disconnect();
  }, []);
  return shown ? <>{children}</> : null;
}

/** Dòng ở màn Đặt hàng thành công, cùng kiểu dòng với gợi ý Đặt định kỳ và mời bạn. Chỉ dựng khi cờ `event_wheel.entry_enabled` bật. */
export function WheelEntry() {
  const view = useWheelEntry('order', { on: true });
  if (!view) return null;
  return (
    <BelowFoldRow>
      <Link
        href={view.to}
        className="tubu-press flex min-h-11 w-full items-center gap-2 rounded-[var(--radius-card)] border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-left"
        style={{ padding: 'var(--space-stack-sm) var(--space-inline-md)' }}
      >
        <Icon icon={Gift} tone="brand" style={{ flex: 'none' }} />
        <span className="min-w-0 flex-1">
          <Text variant="body-sm" as="span" style={{ display: 'block', fontWeight: 600 }}>
            {view.label}
          </Text>
          <Text variant="caption" tone="secondary" as="span" style={{ display: 'block' }}>
            {view.hint}
          </Text>
        </span>
        <Icon icon={ChevronRight} size="sm" tone="muted" style={{ flex: 'none' }} />
      </Link>
    </BelowFoldRow>
  );
}
