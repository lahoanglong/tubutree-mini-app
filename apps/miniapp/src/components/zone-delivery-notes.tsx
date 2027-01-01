import { foodScheduleOf, ZONE_HCM_ONLY_LABEL, zoneDeliveryNotes, zonesInCart, type DeliveryZone, type ZoneDaysOff } from '@tubutree/shared-types';
import { usePublicConfig } from '../hooks/use-public-config';
import { useServerNow } from '../hooks/use-server-now';
import type { PublicConfig } from '../services/shop-api';
import { Text } from './ui/text';
import { useOrderingPaused } from './consult/ordering-paused';

/** Phút trong ngày theo giờ Việt Nam (UTC+7, không giờ mùa hè): đúng ở mọi múi giờ của máy khách. */
const vnMinutesOf = (now: Date) => {
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
};

type ZoneLine = { flowerLine?: boolean; foodLine?: boolean; preorderLine?: boolean };

/**
 * Khu sẽ có lịch giao (kèm dòng "Chỉ giao TP.HCM"). Trang sản phẩm đọc cùng hàm này để biết ô Khung giao có cần nhắc TP.HCM nữa không,
 * nên điều kiện hiện chỉ nằm một chỗ.
 */
export function visibleDeliveryZones(lines: readonly ZoneLine[], cfg: Pick<PublicConfig, 'foodZone' | 'flowerZoneEnabled'>): DeliveryZone[] {
  return zonesInCart(lines).filter((z: DeliveryZone) => (z === 'food' ? !!cfg.foodZone : cfg.flowerZoneEnabled === true));
}

/**
 * Lịch giao của khu Thực phẩm / Hoa có trong danh sách hàng (bản Mini của `zone/zone-delivery-notes` ở web): "Chỉ giao TP.HCM", Thực phẩm "Nay đặt · Mai giao" kèm giờ chốt đếm ngược.
 * Hoa: đếm ngược hạn đặt để kịp khung hoả tốc sớm nhất hôm nay. Chỉ hiện khi khu đang bật ở cấu hình công khai (`foodZone`, `flowerZoneEnabled`): cờ tắt
 * thì không vẽ gì. Giờ là giờ máy chủ đã đồng bộ. Chỉ là chữ báo khách, luật chặn nằm ở máy chủ.
 */
export function ZoneDeliveryNotes({ lines }: { lines: readonly ZoneLine[] }) {
  const cfg = usePublicConfig();
  const zones = visibleDeliveryZones(lines, cfg);
  if (zones.length === 0) return null;
  return <Notes zones={zones} preorder={foodScheduleOf(lines) === 'preorder'} cutoff={cfg.zoneCutoff ?? null} daysOff={cfg.zoneDaysOff} />;
}

function Notes({ zones, preorder, cutoff, daysOff }: { zones: DeliveryZone[]; preorder: boolean; cutoff: string | null; daysOff?: ZoneDaysOff }) {
  const now = useServerNow();
  const paused = useOrderingPaused();
  const notes = paused ? [ZONE_HCM_ONLY_LABEL] : zoneDeliveryNotes(zones, { cutoff, preorder, daysOff, now, vnMinutes: vnMinutesOf(now) });
  return (
    <ul
      data-testid="zone-delivery-notes"
      aria-label="Lịch giao hàng"
      style={{ listStyle: 'none', margin: 0, padding: 'var(--space-stack-sm) var(--space-inset-card)', borderRadius: 'var(--radius-control)', background: 'var(--color-bg-subtle)', display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-xs)' }}
    >
      {notes.map((n, i) => (
        <li key={n}>
          <Text variant="caption" tone={i === 0 ? undefined : 'secondary'} style={i === 0 ? { fontWeight: 600 } : undefined}>
            {n}
          </Text>
        </li>
      ))}
    </ul>
  );
}
