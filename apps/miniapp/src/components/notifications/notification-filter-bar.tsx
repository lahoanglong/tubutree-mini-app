import { useEffect } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { NOTIFICATION_GROUP_TABS, NOTIFICATION_MORE_LABEL, type NotificationGroupTab } from '@tubutree/app-core/notification-route';
import { Chip } from '../ui/chip';
import { IconButton } from '../ui/icon-button';
import { Text } from '../ui/text';
import { useScrollHints } from '../ui/use-scroll-hints';

export interface NotificationFilterBarProps {
  group: NotificationGroupTab;
  onGroup: (group: NotificationGroupTab) => void;
  /** Còn tin đã đọc trong danh sách: có thì mới có nút "⋯", vì menu chỉ chứa lệnh xoá tin đã đọc. */
  hasRead: boolean;
  clearError: string | null;
  /** Mở menu "⋯". Tấm menu do trang vẽ: hàng này biến mất cùng danh sách khi xoá hết tin, tấm đang mở mà bị gỡ theo thì ZaUI không nhả khoá cuộn. */
  onMore: () => void;
}

/**
 * Hàng lọc của hộp thông báo: chip nhóm trong một hàng cuộn ngang, "⋯" ghim bên phải, lời báo lỗi xoá ngay dưới hàng.
 * Đệm dọc 4px để vùng chạm 44px của chip không bị `.scroll-x` cắt. Lề phải âm của "⋯": dấu ba chấm thẳng mép phải của các tin.
 */
export function NotificationFilterBar({ group, onGroup, hasRead, clearError, onMore }: NotificationFilterBarProps) {
  const hints = useScrollHints<HTMLDivElement>();
  // `hasRead`: nút "⋯" hiện ra làm hàng hẹp lại, chip đang chọn ở cuối hàng có thể bị che.
  useEffect(() => {
    const row = hints.ref.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && chip) row.scrollLeft = Math.max(0, chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2);
  }, [group, hasRead, hints.ref]);
  return (
    <>
      <div data-notification-groups style={{ display: 'flex', alignItems: 'center' }}>
        <div {...hints} role="group" aria-label="Lọc thông báo theo nhóm" className="scroll-x tubu-scroll-fade" style={{ flex: '1 1 auto', gap: 'var(--space-inline-sm)', paddingBlock: 'var(--space-stack-xs)' }}>
          {NOTIFICATION_GROUP_TABS.map((t) => (
            <Chip key={t.key} selected={group === t.key} onPress={() => onGroup(t.key)}>
              {t.label}
            </Chip>
          ))}
        </div>
        {hasRead && <IconButton icon={MoreHorizontal} label={NOTIFICATION_MORE_LABEL} onPress={onMore} style={{ flex: 'none', marginRight: 'calc(-1 * var(--space-inline-md))' }} />}
      </div>
      {clearError && (
        <div role="alert">
          <Text variant="body-sm" tone="danger">
            {clearError}
          </Text>
        </div>
      )}
    </>
  );
}
