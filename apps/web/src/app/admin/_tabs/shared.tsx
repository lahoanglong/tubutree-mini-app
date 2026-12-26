'use client';

import dynamic from 'next/dynamic';
import React from 'react';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import { usePressLock } from '@/lib/use-press-lock';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { SideDrawer } from '@/components/admin/side-drawer';
import { BTN_PRIMARY, BTN_SECONDARY, ListSkeleton } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';

// Mọi tab có tệp riêng trừ trang vào mặc định (Việc cần xử lý) tải khi mở tab: gói đầu của /admin không chứa mã của cả 60 tab.
export const tabLoading = () => <ListSkeleton label="Đang tải" rows={5} />;
/** Tab tải lười kèm `preload`: menu gọi khi người dùng rê chuột, chạm hoặc focus vào mục, nên lúc bấm thì mã của tab đã về. */
export function lazyTab<P>(load: () => Promise<React.ComponentType<P>>) {
  return Object.assign(dynamic(load, { loading: tabLoading }), { preload: load });
}

/** Nút đang chạy báo bận bằng aria-disabled thay `disabled` DOM: Chromium thả focus về body khi nút đang giữ focus bị disabled. */
export const BUSY_CLASS = 'aria-disabled:opacity-60';
/** 400 của lệnh có ô người dùng nhập: lỗi nhập liệu của DTO, hiện ngay tại form và không tải lại (xem `hasInput` ở lib/stale-write-rejection.ts). */
export const isInputRejection = (e: unknown) => errorStatus(e) === 400;
/** Mọi khoá `admin-*` trừ danh sách người dùng: cùng phạm vi MutationCache.onSettled của createQueryClient (lib/query-client.ts), phần danh sách người dùng được chờ riêng. */
export const ADMIN_KEYS_EXCEPT_USERS = {
  predicate: (query: { queryKey: readonly unknown[] }) =>
    typeof query.queryKey[0] === 'string' && query.queryKey[0].startsWith('admin-') && query.queryKey[0] !== 'admin-users',
};

/**
 * Hàng CHỜ duyệt mà còn trang chưa tải: API trả cũ nhất trước (order=asc) nên phần CHƯA tải là các
 * mục MỚI hơn — báo rõ để admin biết danh sách chưa hết.
 */
export function QueueMoreNotice({ pending, view, noun }: { pending: boolean; view: { total: number; items: unknown[]; hasMore: boolean }; noun: string }) {
  if (!pending || !view.hasMore) return null;
  return (
    <p className="mt-2 rounded-control border border-warning-fg bg-warning-bg px-3 py-2 text-xs text-warning-fg">
      Còn {view.total - view.items.length} {noun} mới hơn chưa tải — bấm &quot;Tải thêm&quot; để xem tiếp.
    </p>
  );
}

export function LoadMoreButton({ hasMore, loading, error, onClick }: { hasMore: boolean; loading: boolean; error: boolean; onClick: () => void | PromiseLike<unknown> }) {
  // Trang đang tải thì bỏ qua cú chạm; cú chạm trả Promise thì khoá tới khi tải xong (fetchNextPage mặc định huỷ rồi gửi lại khi chạm đúp).
  const more = usePressLock(() => (loading ? undefined : onClick()));
  if (!hasMore) return null;
  const pending = loading || more.busy;
  return (
    <div className="mt-3 text-center">
      {error && <p className="mb-1 text-xs text-danger-fg">Không tải thêm được, thử lại.</p>}
      <button type="button" onClick={more.press} aria-busy={pending || undefined} aria-disabled={pending || undefined} className={`${BTN_SECONDARY} ${BUSY_CLASS}`}>
        {loading ? 'Đang tải…' : 'Tải thêm'}
      </button>
    </div>
  );
}

/** Xoá/gỡ không hoàn tác: hỏi trước, chỉ chạy khi admin đồng ý (cùng cách với xoá đợt flash sale). */
export function useDeleteConfirm() {
  const { confirm, dialog } = useConfirm();
  const askDelete = async (opts: { title: string; message: string; confirmLabel: string }, run: () => void) => {
    if (await confirm({ cancelLabel: 'Giữ lại', tone: 'danger', ...opts })) run();
  };
  return { askDelete, dialog };
}

/**
 * Ô ngày trả "2026-09-30". `new Date("2026-09-30")` được JS hiểu theo UTC, tức
 * 07:00 sáng giờ VN — voucher "đến hết 30/9" chết từ 7h sáng 30/9, còn voucher "từ 1/10" không
 * dùng được suốt 7 tiếng đầu ngày. Ghép giờ kèm +07:00 để mốc theo giờ VN, kể cả khi máy admin đặt múi giờ khác.
 */
export function localDateIso(dayKey: string, endOfDay: boolean, fallbackMs: number): string {
  if (!dayKey) return new Date(fallbackMs).toISOString();
  return new Date(`${dayKey}T${endOfDay ? '23:59:59' : '00:00:00'}+07:00`).toISOString();
}

export const CARD_CLASS = 'rounded-card border border-stone-200 bg-stone-0 p-4';
// Hàng con trong thẻ (sản phẩm của nhãn, khuyến mãi, chương trình đại lý...): tên co/ngắt dòng được để nút chữ bên phải không bị đẩy ra ngoài ở 390px.
export const LIST_ITEM_CLASS = 'flex items-center justify-between gap-2 rounded-control border border-stone-200 px-2 py-1 text-sm';

/** Đầu tab danh sách: tiêu đề và nút thêm mục cùng một hàng, để mục đầu tiên nằm ngay bên dưới. `msg`: kết quả lần thêm gần nhất. */
export function ListHeader({ title, action, onAction, msg }: { title: string; action: string; onAction: () => void; msg: AdminMsg | null }) {
  const inline = useToastedMessage(msg);
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 font-display text-base font-semibold text-stone-900">{title}</h2>
        <button type="button" onClick={onAction} className={`${BTN_PRIMARY} shrink-0`}>
          {action}
        </button>
      </div>
      {inline && <p className={`mt-2 text-sm ${inline.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{inline.text}</p>}
    </div>
  );
}

/**
 * Ngăn bên chứa biểu mẫu thêm mục: nút gửi và lỗi ở chân dính, đóng khi `dirty` thì hỏi trước.
 * Đang gửi thì chưa cho đóng: đóng lúc đó thì lỗi trả về không còn chỗ hiện, còn "Bỏ thay đổi" thì mục vẫn được tạo.
 */
export function CreateDrawer({
  title,
  dirty,
  canSubmit,
  pending,
  pendingLabel,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  dirty: boolean;
  canSubmit: boolean;
  pending: boolean;
  pendingLabel: string;
  error: unknown;
  onSubmit: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <SideDrawer
      title={title}
      onClose={() => {
        if (!pending) onClose();
      }}
      dirty={dirty && !pending}
      footer={
        <>
          {!!error && <p role="alert" className="mb-2 text-sm text-danger-fg">{actionErrorText(error)}</p>}
          <button
            type="button"
            onClick={() => {
              if (!pending) onSubmit();
            }}
            disabled={!canSubmit}
            aria-busy={pending || undefined}
            aria-disabled={pending || undefined}
            className={`${BTN_PRIMARY} ${BUSY_CLASS} w-full`}
          >
            {pending ? pendingLabel : title}
          </button>
        </>
      }
    >
      <fieldset disabled={pending} className="min-w-0 space-y-3">
        {children}
      </fieldset>
    </SideDrawer>
  );
}

export function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-card border border-stone-200 bg-stone-0 p-6 text-center text-sm text-stone-500">{children}</p>;
}
