'use client';

import { zoneScopeNote, type DeliveryZone } from '@tubutree/shared-types';
import { usePublicConfig } from '@/lib/use-public-config';

/**
 * Một dòng phạm vi giao của Thực phẩm / Hoa ở sổ địa chỉ (cùng chữ với `components/zone-scope-note` của Mini App). Chỉ hiện cho khu đang bật công khai:
 * cả hai cờ tắt thì không vẽ gì và không lộ tên khu. Chỉ là chữ báo khách, luật chặn nằm ở máy chủ.
 */
export function ZoneScopeNote({ className = '' }: { className?: string }) {
  const cfg = usePublicConfig();
  const zones: DeliveryZone[] = [...(cfg.foodZone ? (['food'] as const) : []), ...(cfg.flowerZoneEnabled === true ? (['flower'] as const) : [])];
  const note = zoneScopeNote(zones);
  if (!note) return null;
  return (
    <p data-testid="zone-scope-note" className={`break-words rounded-lg bg-chip px-3 py-2 text-caption text-[color:var(--color-text-primary)] ${className}`}>
      {note}
    </p>
  );
}
