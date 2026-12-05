import { useNavigate } from 'zmp-ui';
import { fillBootCopy } from '@tubutree/app-core/shop-copy-boot';
import { usePublicConfig } from '../../hooks/use-public-config';
import { haptic } from '../../utils/haptic';
import { Text } from '../ui/text';

const COPY_KEY = { food: 'zone.food', gifts: 'zone.gifts' } as const;

export interface ZoneEntryCardsProps {
  /** Thêm thẻ "Tubu" về `/browse`: trang chủ cần, hub Danh mục (đang ở `/browse`) thì không. */
  withMain?: boolean;
}

/**
 * Thẻ vào các khu bán riêng (đồ ăn, quà tặng). Không vẽ gì khi cờ tắt, API cũ chưa trả `zoneCards`, hoặc khu không có gian hàng mở được
 * (API đã bỏ khu đó): ảnh chụp lúc tắt cờ phải y như trước. Chỉ dẫn tới `/s/<slug>`; các sản phẩm khu không lẫn vào danh sách chung.
 */
export function ZoneEntryCards({ withMain = false }: ZoneEntryCardsProps) {
  const cards = usePublicConfig().zoneCards;
  const navigate = useNavigate();
  const zones = (cards ?? []).filter((c) => c.slug && c.key in COPY_KEY);
  if (zones.length === 0) return null;
  const entries = [
    ...(withMain ? [{ id: 'main', label: fillBootCopy('zone.main'), to: '/browse' }] : []),
    ...zones.map((c) => ({ id: c.key, label: fillBootCopy(COPY_KEY[c.key]), to: `/s/${encodeURIComponent(c.slug)}` })),
  ];
  return (
    <nav aria-label={fillBootCopy('zone.cardsLabel')} data-zone-cards="" style={{ display: 'grid', gridTemplateColumns: `repeat(${entries.length}, minmax(0, 1fr))`, gap: 'var(--space-inline-sm)', padding: '0 var(--space-inset-page) var(--space-inset-card)' }}>
      {entries.map((e) => (
        <button
          key={e.id}
          type="button"
          className="tubu-press"
          aria-label={fillBootCopy('zone.cardSpoken', { name: e.label })}
          onClick={() => {
            haptic('light');
            navigate(e.to);
          }}
          style={{ minHeight: 'calc(var(--space-inset-page) * 3.5)', minWidth: 0, padding: 'var(--space-stack-sm) var(--space-stack-xs)', boxSizing: 'border-box', fontFamily: 'inherit', cursor: 'pointer', border: '1px solid var(--color-border-subtle, rgba(0,0,0,0.08))', borderRadius: 'var(--radius-control)', background: 'var(--color-bg-media)' }}
        >
          <Text variant="caption">{e.label}</Text>
        </button>
      ))}
    </nav>
  );
}
