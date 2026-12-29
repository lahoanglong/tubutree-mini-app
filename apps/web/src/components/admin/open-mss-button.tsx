'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { apiFetch } from '@/lib/client-api';
import { actionErrorText } from '@/lib/admin-error-text';
import { BTN_SECONDARY } from './ui-classes';

const PATH = '/admin/mss/staff-signin';
const BLOCKED = 'Trình duyệt đang chặn tab mới. Cho phép trang này mở tab rồi bấm lại.';
const NOTE_MS = 8000;

/**
 * Mở MSS bằng vé dùng một lần, không gõ mật khẩu. Tab phải mở ngay trong cú bấm: mở sau khi chờ máy chủ thì trình duyệt coi là cửa sổ tự bật và chặn.
 * Thanh đầu nằm ngoài AdminToastProvider nên lỗi hiện ngay dưới thanh.
 */
export function OpenMssButton() {
  const status = useQuery({ queryKey: ['admin-mss-signin'], queryFn: () => apiFetch<{ enabled: boolean }>(PATH) });
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);
  const signin = useMutation({
    mutationFn: () => apiFetch<{ url: string }>(PATH, { method: 'POST' }),
    // Không đổi dữ liệu nào của trang quản trị: khỏi nạp lại cả màn.
    meta: { skipAdminInvalidate: true },
    // Vé không được nằm lại trong bộ nhớ đệm.
    gcTime: 0,
  });
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(t);
  }, [note]);

  const open = async () => {
    if (busy.current) return;
    setNote(null);
    const tab = window.open('about:blank', '_blank');
    if (!tab) return setNote(BLOCKED);
    tab.opener = null;
    busy.current = true;
    try {
      const { url } = await signin.mutateAsync();
      tab.location.replace(url);
    } catch (e) {
      tab.close();
      setNote(actionErrorText(e));
    } finally {
      busy.current = false;
      signin.reset();
    }
  };

  if (status.data?.enabled !== true) return null;
  return (
    <>
      <button
        type="button"
        data-open-mss
        aria-label="Mở MSS"
        disabled={signin.isPending}
        onClick={() => void open()}
        className={`${BTN_SECONDARY} inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] justify-center text-xs max-sm:px-3`}
      >
        <ArrowUpRight className="h-4 w-4 max-sm:hidden" aria-hidden="true" />
        <span>
          <span className="max-sm:hidden">Mở </span>MSS
        </span>
      </button>
      {note && (
        <p role="alert" className="absolute right-4 top-full mt-1 max-w-xs rounded-control border border-danger-fg bg-danger-bg px-3 py-2 text-xs text-danger-fg shadow-raised">
          {note}
        </p>
      )}
    </>
  );
}
