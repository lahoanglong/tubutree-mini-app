'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { generateFlashSlots } from '@/lib/admin-client';
import { BTN_SECONDARY } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

export const SLOT_GENERATE_DAYS = 2;

/** Câu báo sau khi sinh khung: nói rõ cả số đã có sẵn để bấm lần hai không bị hiểu là lỗi. */
export function generatedText(r: { created: number; skipped: number }): string {
  return `Đã tạo ${r.created} khung, bỏ qua ${r.skipped}.`;
}

/**
 * Nút sinh các khung Giờ vàng mặc định (khoá `flashsale.slots`, giờ Việt Nam) cho vài ngày tới, để không phải tạo tay từng đợt.
 * Đợt sinh ra rỗng: thêm món vào từng đợt như đợt tạo tay.
 */
export function FlashSlotGenerator({ onDone, onBusyChange }: { onDone: (text: string) => void; onBusyChange?: (busy: boolean) => void }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const gen = useMutation({
    mutationFn: () => generateFlashSlots(SLOT_GENERATE_DAYS),
    onSuccess: (r) => {
      const text = generatedText(r);
      setMsg({ ok: true, text });
      onDone(text);
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  useEffect(() => onBusyChange?.(gen.isPending), [gen.isPending, onBusyChange]);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setMsg(null);
            gen.mutate();
          }}
          disabled={gen.isPending}
          className={BTN_SECONDARY}
        >
          {gen.isPending ? 'Đang tạo…' : `Tạo khung giờ ${SLOT_GENERATE_DAYS} ngày tới`}
        </button>
        <p className="min-w-0 basis-64 grow text-xs text-stone-600">
          Tạo đợt rỗng 2 giờ theo các mốc mặc định, giờ Việt Nam. Đổi mốc ở Cấu hình, tab Kỹ thuật (tìm &quot;giờ vàng&quot;). Mốc đã bắt đầu thì bỏ qua. Mốc chồng giờ với một đợt đã có (kể cả đợt dài tạo tay hoặc đang tắt) thì bỏ qua.
        </p>
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
