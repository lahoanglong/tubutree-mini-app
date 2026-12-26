import { useEffect, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { NOTIFICATION_CLEAR_READ_LABEL, NOTIFICATION_GROUP_TABS, NOTIFICATION_MORE_LABEL, type NotificationGroupTab } from '@tubutree/app-core/notification-route';
import { BottomSheet } from '../ui/bottom-sheet';
import { Button } from '../ui/button';
import { Chip } from '../ui/chip';
import { IconButton } from '../ui/icon-button';
import { Text } from '../ui/text';
import { useScrollHints } from '../ui/use-scroll-hints';

export interface NotificationFilterBarProps {
  group: NotificationGroupTab;
  onGroup: (group: NotificationGroupTab) => void;
  /** Còn tin đã đọc trong danh sách: có thì mới có nút "⋯", vì menu chỉ chứa lệnh xoá tin đã đọc. */
  hasRead: boolean;
  clearing: boolean;
  clearError: string | null;
  onClearRead: () => void;
}

/**
 * Hàng lọc của hộp thông báo: chip nhóm trong một hàng cuộn ngang, "⋯" ghim bên phải mở menu. Menu giữ mở khi đang xoá để khách thấy nút bận;
 * xong (hết tin đã đọc) hoặc hỏng thì đóng, lời báo lỗi nằm ngay dưới hàng. Đệm dọc 4px để vùng chạm 44px của chip không bị `.scroll-x` cắt.
 * Lề phải âm của "⋯": dấu ba chấm thẳng mép phải của các tin, vùng chạm 44px lấn vào lề trang.
 */
export function NotificationFilterBar({ group, onGroup, hasRead, clearing, clearError, onClearRead }: NotificationFilterBarProps) {
  const [menu, setMenu] = useState(false);
  const hints = useScrollHints<HTMLDivElement>();
  useEffect(() => {
    const row = hints.ref.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && chip) row.scrollLeft = Math.max(0, chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2);
  }, [group, hints.ref]);
  useEffect(() => {
    if (!hasRead || clearError) setMenu(false);
  }, [hasRead, clearError]);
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
        {hasRead && (
          <IconButton icon={MoreHorizontal} label={NOTIFICATION_MORE_LABEL} onPress={() => setMenu(true)} style={{ flex: 'none', marginRight: 'calc(-1 * var(--space-inline-md))' }} />
        )}
        {/* Trong hàng này chứ không cạnh nó: ZaUI dựng Sheet tại chỗ, đứng riêng thì ăn một `gap` của cột và danh sách tụt 8px khi menu mở. */}
        <BottomSheet open={menu && hasRead} onClose={() => setMenu(false)} title={NOTIFICATION_MORE_LABEL}>
          <Button variant="secondary" fullWidth loading={clearing} onPress={onClearRead}>
            {NOTIFICATION_CLEAR_READ_LABEL}
          </Button>
        </BottomSheet>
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
