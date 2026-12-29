'use client';

import { X } from 'lucide-react';
import { Notice } from '@/components/admin/ui';
import { deniedTabText, type Tab } from './admin-tabs';

/** Mở link của mục không đủ quyền (hoặc mục của mùa đang tắt) thì trang chuyển sang mục mở được; dòng này nói vì sao, thay vì chuyển im lặng. */
export function DeniedTabNotice({ tab, isAdmin, seasonUnread, onClose }: { tab: Tab; isAdmin: boolean; seasonUnread: boolean; onClose: () => void }) {
  return (
    <div data-denied-tab={tab} className="mb-2 sm:mb-4">
      <Notice tone="warning" role="status">
        <span className="flex items-center justify-between gap-2">
          <span className="min-w-0">{deniedTabText(tab, isAdmin, seasonUnread)}</span>
          <button type="button" aria-label="Đóng thông báo" onClick={onClose} className="-my-2 -mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-control">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </span>
      </Notice>
    </div>
  );
}
