'use client';

// Nguồn: apps/miniapp/src/components/notifications/notification-filter-bar.tsx
import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { NOTIFICATION_CLEAR_READ_LABEL, NOTIFICATION_GROUP_TABS, NOTIFICATION_MORE_LABEL, type NotificationGroupTab } from '@tubutree/app-core/notification-route';
import { Button } from '@/components/mini/button';
import { Chip } from '@/components/mini/chip';
import { IconButton } from '@/components/mini/icon-button';
import { useScrollHints } from '@/components/mini/use-scroll-hints';
import { Sheet } from '@/components/ui/sheet';
import { ui } from '@/lib/guest-ui';

export interface NotificationFilterBarProps {
  group: NotificationGroupTab;
  onGroup: (group: NotificationGroupTab) => void;
  /** Còn tin đã đọc trong danh sách: có thì mới có nút "⋯", vì menu chỉ chứa lệnh xoá tin đã đọc. */
  hasRead: boolean;
  clearing: boolean;
  clearError: string | null;
  onClearRead: () => void;
  /** Xoá xong thì nút "⋯" đã mở menu biến mất: nơi dùng nhận focus, không để rơi về <body>. */
  onCleared?: () => void;
}

/**
 * Hàng lọc của hộp thông báo: chip nhóm trong một hàng cuộn ngang, "⋯" ghim bên phải mở menu. Menu giữ mở khi đang xoá để khách thấy nút bận;
 * xong (hết tin đã đọc) hoặc hỏng thì đóng, lời báo lỗi nằm ngay dưới hàng. Đệm dọc 4px để vùng chạm 44px của chip không bị `.scroll-x` cắt.
 * Lề phải âm của "⋯": dấu ba chấm thẳng mép phải của các tin, vùng chạm 44px lấn vào lề trang.
 */
export function NotificationFilterBar({ group, onGroup, hasRead, clearing, clearError, onClearRead, onCleared }: NotificationFilterBarProps) {
  const [menu, setMenu] = useState(false);
  const hints = useScrollHints<HTMLDivElement>();
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const onClearedRef = useRef(onCleared);
  onClearedRef.current = onCleared;
  useEffect(() => {
    const row = hints.ref.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && chip) row.scrollLeft = Math.max(0, chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2);
  }, [group, hints.ref]);
  useEffect(() => {
    if (hasRead && !clearError) return;
    if (!hasRead && menuRef.current) onClearedRef.current?.();
    setMenu(false);
  }, [hasRead, clearError]);
  return (
    <>
      <div data-notification-groups className="mt-3 flex items-center">
        <div {...hints} role="group" aria-label="Lọc thông báo theo nhóm" className="scroll-x tubu-scroll-fade flex-auto gap-2 py-1">
          {NOTIFICATION_GROUP_TABS.map((t) => (
            <Chip key={t.key} selected={group === t.key} onPress={() => onGroup(t.key)}>
              {t.label}
            </Chip>
          ))}
        </div>
        {hasRead && <IconButton icon={MoreHorizontal} label={NOTIFICATION_MORE_LABEL} onPress={() => setMenu(true)} className="-mr-3 flex-none" />}
      </div>
      {clearError && (
        <p role="alert" className={`mt-2 ${ui.error}`}>
          {clearError}
        </p>
      )}
      <Sheet open={menu && hasRead} onClose={() => setMenu(false)} title={NOTIFICATION_MORE_LABEL}>
        <Button variant="secondary" fullWidth loading={clearing} onPress={onClearRead}>
          {NOTIFICATION_CLEAR_READ_LABEL}
        </Button>
      </Sheet>
    </>
  );
}
