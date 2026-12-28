'use client';

import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { ErrorState } from '@/components/ui/error-state';
import { homeText } from '@/lib/home-text';
import { ui } from '@/lib/guest-ui';
import { loadErrorText } from '@/lib/error-text';
import { usePressLock } from '@/lib/use-press-lock';
import { isThenable } from '@/components/mini/button';

/**
 * true khi Trang chủ đã hiện MỘT dải lỗi cấp trang (API sập hẳn): khối lỗi từng kệ ẩn đi, không xếp chồng 6 thẻ giống hệt nhau.
 * Cho cả những khối tự dựng HomeBlockError bên trong (giờ vàng, Mua lại) mà trang không điều khiển trực tiếp.
 */
export const HomeBlockErrorSuppressed = createContext(false);

/** Câu tiếng Việt cho khách theo loadErrorText (không lộ lời máy chủ thô); không có lỗi cụ thể thì câu chung của Trang chủ. */
export function homeErrorMessage(error: unknown): string {
  return error instanceof Error ? loadErrorText(error) : homeText.loadErrorMessage;
}

export interface HomeBlockErrorProps {
  title: string;
  error?: unknown;
  /** Thường là `query.refetch` */
  onRetry: () => unknown;
  /** Đang tải lại sau lỗi (`BlockQuery.isFetching` từ `useBlockQuery`, vốn giữ khối lỗi ở lại suốt lúc tải lại). */
  retrying?: boolean;
}

interface FailedBlock {
  retry: () => unknown;
}

// Các khối lỗi đang có trên trang, theo thứ tự gắn vào cây: từ hai khối trở lên thì khối đầu danh sách đứng ra báo chung.
const NO_BLOCKS: readonly FailedBlock[] = [];
let failedBlocks = NO_BLOCKS;
const listeners = new Set<() => void>();
const publish = (next: readonly FailedBlock[]) => {
  failedBlocks = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const retryAll = () => {
  const runs = failedBlocks.map((b) => b.retry()).filter(isThenable);
  return runs.length > 0 ? Promise.all(runs) : undefined;
};

/**
 * Khối lỗi gọn của Trang chủ (C-084): giữ tiêu đề + một dòng thông báo + "Thử lại" ngay tại chỗ để khách không tưởng
 * cửa hàng ít hàng. Nhiều khối cùng lỗi (mất mạng) thì gộp một hộp, một nút tải lại tất cả, không xếp chồng các hộp giống nhau.
 */
export function HomeBlockError({ title, error, onRetry, retrying = false }: HomeBlockErrorProps) {
  const suppressed = useContext(HomeBlockErrorSuppressed);
  // Nút đang giữ focus nên không `disabled`; `retrying` chỉ đúng sau lần dựng kế tiếp nên khoá chạm đúp là ref trong `usePressLock`, nhả khi lần tải lại xong.
  const { press, busy } = usePressLock(() => {
    const result = onRetry();
    return isThenable(result) ? result : undefined;
  });
  const [own] = useState<FailedBlock>(() => ({ retry: onRetry }));
  useLayoutEffect(() => {
    own.retry = onRetry;
  });
  useLayoutEffect(() => {
    if (suppressed) return;
    publish([...failedBlocks, own]);
    return () => publish(failedBlocks.filter((b) => b !== own));
  }, [suppressed, own]);
  const blocks = useSyncExternalStore(subscribe, () => failedBlocks, () => NO_BLOCKS);
  if (suppressed) return null;
  if (blocks.length > 1 && blocks.includes(own)) {
    if (blocks[0] !== own) return null;
    return (
      <div data-testid="home-block-error" className="py-2">
        <ErrorState variant="inline" title="Một số mục chưa tải được" message={homeErrorMessage(error)} onRetry={retryAll} />
      </div>
    );
  }
  const waiting = retrying || busy;
  return (
    <section aria-label={title} data-testid="home-block-error" className="py-2">
      <h2 className="mb-2 font-display text-lg font-semibold text-[color:var(--color-text-primary)]">{title}</h2>
      <div className="flex items-center justify-between gap-3 rounded-card border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-3">
        <p className="min-w-0 text-sm text-[color:var(--color-text-primary)]">{homeErrorMessage(error)}</p>
        <button
          type="button"
          aria-busy={waiting || undefined}
          aria-disabled={waiting || undefined}
          aria-label={homeText.retryLabel(title)}
          onClick={() => {
            if (retrying) return;
            press();
          }}
          className={`${ui.btnPrimary} flex-none`}
        >
          {homeText.retry}
        </button>
      </div>
    </section>
  );
}
