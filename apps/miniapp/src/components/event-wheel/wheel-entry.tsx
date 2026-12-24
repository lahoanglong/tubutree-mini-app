import type { ReactNode } from 'react';
import { useNavigate } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Gift } from 'lucide-react';
import { wheelEntryQuery, wheelEntryView, type WheelEntrySurface } from '@tubutree/app-core/commerce/wheel-entry';
import { coreHttp } from '../../services/core-http';
import { useAuthStore } from '../../store/auth';
import { haptic } from '../../utils/haptic';
import { Icon } from '../ui/icon';
import { ListRow } from '../ui/list-row';
import { Text } from '../ui/text';

/**
 * Dòng "Vòng quay quà tặng" / "Quà của tôi": ở Cá nhân là một dòng của thẻ danh sách (`icon` là ô biểu tượng của thẻ), ở màn Đặt hàng thành công là một
 * dòng gợi ý như Đặt định kỳ. Chưa biết, không có gì hoặc lỗi: không vẽ gì.
 */
export default function WheelEntry({ surface, icon }: { surface: WheelEntrySurface; icon?: ReactNode }) {
  const navigate = useNavigate();
  const userId = useAuthStore((s) => (s.status === 'authenticated' ? (s.user?.id ?? null) : null));
  const q = useQuery(wheelEntryQuery(coreHttp, userId));
  // Đơn vừa đặt có thể đã mang quà đi: ở màn này chờ câu trả lời mới, không vẽ số quà trong bộ nhớ đệm rồi lại gỡ.
  const view = q.isError || (surface === 'order' && !q.isFetchedAfterMount) ? null : wheelEntryView(q.data, surface);
  if (!view) return null;
  const open = () => {
    haptic('light');
    navigate(view.to);
  };
  if (surface === 'account') {
    return (
      <ListRow
        icon={icon}
        title={view.label}
        subtitle={view.hint}
        trailing="chevron"
        onPress={open}
        style={{ padding: 'var(--space-inline-md)', borderTop: '1px solid var(--color-border-subtle)' }}
      />
    );
  }
  return (
    <button type="button" className="tubu-press touch-target tubu-order-success-row" onClick={open}>
      <Icon icon={Gift} tone="brand" style={{ flex: 'none' }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <Text variant="body-sm" as="span" style={{ display: 'block', fontWeight: 600 }}>
          {view.label}
        </Text>
        <Text variant="caption" tone="secondary" as="span" style={{ display: 'block' }}>
          {view.hint}
        </Text>
      </span>
      <Icon icon={ChevronRight} size="sm" tone="muted" style={{ flex: 'none' }} />
    </button>
  );
}
