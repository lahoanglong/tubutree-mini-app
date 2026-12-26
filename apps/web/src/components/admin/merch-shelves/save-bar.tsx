'use client';

import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useToastedMessage } from '@/components/admin/admin-toast';
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/admin/ui';

/**
 * Thanh lưu dính đáy, chỉ vẽ khi bản nháp có thay đổi. `alerts` (lỗi lưu, kệ đã bị người khác đổi, món chưa hợp lệ) nằm trong thanh vì người bấm Lưu
 * đang nhìn ở đây, đầu danh sách có thể đã cuộn khỏi màn.
 */
export function SaveBar({
  saveLabel,
  saving,
  saveDisabled,
  discardDisabled,
  onSave,
  onDiscard,
  note,
  alerts,
}: {
  saveLabel: string;
  saving: boolean;
  saveDisabled: boolean;
  discardDisabled: boolean;
  onSave: () => void;
  onDiscard: () => void;
  note: string;
  alerts?: ReactNode;
}) {
  return (
    <div data-testid="merch-save-bar" className="sticky bottom-0 z-30 space-y-2 rounded-card border border-stone-200 bg-stone-0 px-3 py-2 shadow-raised">
      {alerts}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={saveDisabled} onClick={onSave}>
          {saving ? 'Đang lưu…' : saveLabel}
        </button>
        <button type="button" className={BTN_SECONDARY} disabled={discardDisabled} onClick={onDiscard}>
          Bỏ thay đổi
        </button>
        <span className="min-w-0 text-xs text-stone-600">{note}</span>
      </div>
    </div>
  );
}

export type BarMessage = { tone: 'success' | 'danger' | 'warning' | 'info'; text: string };

/**
 * Lời báo còn phải vẽ trong trang. "Đã lưu" lên toast: thanh lưu vừa biến mất, còn đầu danh sách có thể đã cuộn khỏi màn. Có thay đổi mới thì câu "Đã lưu"
 * của lần trước không được đứng cạnh nút Lưu.
 */
export function useBarMessage(message: BarMessage | null, dirty: boolean): BarMessage | null {
  const saved = useMemo(() => (message?.tone === 'success' ? { ok: true, text: message.text } : null), [message]);
  const inline = useToastedMessage(saved);
  if (message?.tone !== 'success') return message;
  return inline && !dirty ? message : null;
}

/** Nút vừa bấm biến mất cùng thanh lưu: đưa focus về vùng danh sách, trừ khi người dùng đã chuyển sang ô khác trong lúc chờ. */
export function useFocusWhenClean(dirty: boolean) {
  const region = useRef<HTMLDivElement>(null);
  const armed = useRef(false);
  useEffect(() => {
    if (dirty || !armed.current) return;
    armed.current = false;
    if (document.activeElement === document.body || document.activeElement === null) region.current?.focus({ preventScroll: true });
  }, [dirty]);
  return {
    region,
    arm: () => {
      armed.current = true;
    },
  };
}
