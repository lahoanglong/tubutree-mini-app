import { zoneScopeNote, type DeliveryZone } from '@tubutree/shared-types';
import { usePublicConfig } from '../hooks/use-public-config';
import { Text } from './ui/text';

/**
 * Một dòng phạm vi giao của Thực phẩm / Hoa ở sổ địa chỉ (bản Mini của `zone/zone-scope-note` ở web). Chỉ hiện cho khu đang bật công khai:
 * cả hai cờ tắt thì không vẽ gì và không lộ tên khu. Chỉ là chữ báo khách, luật chặn nằm ở máy chủ.
 */
export function ZoneScopeNote() {
  const cfg = usePublicConfig();
  const zones: DeliveryZone[] = [...(cfg.foodZone ? (['food'] as const) : []), ...(cfg.flowerZoneEnabled === true ? (['flower'] as const) : [])];
  const note = zoneScopeNote(zones);
  if (!note) return null;
  return (
    <Text
      variant="caption"
      tone="secondary"
      as="div"
      data-testid="zone-scope-note"
      style={{ padding: 'var(--space-stack-sm) var(--space-inset-card)', borderRadius: 'var(--radius-control)', background: 'var(--color-bg-subtle)', overflowWrap: 'anywhere' }}
    >
      {note}
    </Text>
  );
}
