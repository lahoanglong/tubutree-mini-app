import { useNavigate } from 'zmp-ui';
import { zoneFreeshipNote, zoneTabs } from '@tubutree/app-core/commerce/zone-tabs';
import { fillBootCopy } from '@tubutree/app-core/shop-copy-boot';
import { usePublicConfig } from '../../hooks/use-public-config';
import { haptic } from '../../utils/haptic';
import { Text } from '../ui/text';

const TAB_MIN_HEIGHT = 'calc(var(--space-inset-page) * 3.5)';
const NOTE_MIN_HEIGHT = 'calc(var(--space-inset-page) * 1.5)';

export interface ZoneEntryCardsProps {
  /** Thêm thẻ "Tubu Tree" về `/browse` và dòng ưu đãi miễn phí giao: trang chủ cần, hub Danh mục (đang ở `/browse`) thì không. */
  withMain?: boolean;
}

/**
 * Thanh 3 khu (Tubu Tree, Thực phẩm, Hoa tươi) ở Trang chủ. Không vẽ gì khi cờ tắt, API cũ chưa trả `zoneCards`, hoặc khu không có gian hàng mở được
 * (API đã bỏ khu đó): ảnh chụp lúc tắt cờ phải y như trước. Chỉ dẫn tới `/s/<slug>`; các sản phẩm khu không lẫn vào danh sách chung.
 * Trang chủ giữ chỗ đúng chiều cao thanh trong lúc cấu hình chưa về nên khi thanh hiện ra không đẩy nội dung bên dưới (CLS).
 */
export function ZoneEntryCards({ withMain = false }: ZoneEntryCardsProps) {
  const cfg = usePublicConfig();
  const navigate = useNavigate();
  const entries = zoneTabs(cfg.zoneCards, { withMain });
  const note = withMain ? zoneFreeshipNote(cfg.freeshipThreshold) : null;
  if (entries.length === 0) {
    if (withMain && !cfg.isSettled) {
      return <div aria-hidden="true" data-zone-cards-pending="" style={{ minHeight: `calc(${TAB_MIN_HEIGHT} + ${NOTE_MIN_HEIGHT} + var(--space-inset-card))` }} />;
    }
    return null;
  }
  return (
    <div style={{ padding: '0 var(--space-inset-page) var(--space-inset-card)' }}>
      <nav aria-label={fillBootCopy('zone.cardsLabel')} data-zone-cards="" style={{ display: 'grid', gridTemplateColumns: `repeat(${entries.length}, minmax(0, 1fr))`, gap: 'var(--space-inline-sm)' }}>
        {entries.map((e) => (
          <button
            key={e.id}
            type="button"
            className="tubu-press"
            aria-label={fillBootCopy('zone.cardSpoken', { name: e.label })}
            onClick={() => {
              haptic('light');
              navigate(e.slug ? `/s/${encodeURIComponent(e.slug)}` : '/browse');
            }}
            style={{ minHeight: TAB_MIN_HEIGHT, minWidth: 0, padding: 'var(--space-stack-sm) var(--space-stack-xs)', boxSizing: 'border-box', fontFamily: 'inherit', cursor: 'pointer', border: '1px solid var(--color-border-subtle)', borderRadius: 'var(--radius-control)', background: 'var(--color-bg-media)' }}
          >
            <Text variant="caption">{e.label}</Text>
          </button>
        ))}
      </nav>
      {note && (
        <div data-zone-freeship="" style={{ minHeight: NOTE_MIN_HEIGHT, display: 'flex', alignItems: 'center', paddingTop: 'var(--space-stack-xs)' }}>
          <Text variant="caption" tone="success">{note}</Text>
        </div>
      )}
    </div>
  );
}
