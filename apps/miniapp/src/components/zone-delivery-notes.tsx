import { useEffect, useState } from 'react';
import { zoneDeliveryNotes, zonesInCart, type DeliveryZone } from '@tubutree/shared-types';
import { usePublicConfig } from '../hooks/use-public-config';
import { Text } from './ui/text';

/** Phút trong ngày theo giờ Việt Nam (UTC+7, không giờ mùa hè): đúng ở mọi múi giờ của máy khách. */
const vnMinutesOf = (now: Date) => {
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
};

/**
 * Lịch giao của khu Thực phẩm / Hoa có trong danh sách hàng (bản Mini của `zone/zone-delivery-notes` ở web): "Chỉ giao TP.HCM", Thực phẩm "Nay đặt · Mai giao" kèm giờ chốt đếm ngược.
 * Chỉ hiện khi khu đang bật ở cấu hình công khai (`foodZone`): cờ tắt thì không vẽ gì, y như trước. Chỉ là chữ báo khách, luật chặn nằm ở máy chủ.
 */
export function ZoneDeliveryNotes({ lines }: { lines: readonly { flowerLine?: boolean; foodLine?: boolean }[] }) {
  const cfg = usePublicConfig();
  const zones = zonesInCart(lines).filter((z: DeliveryZone) => z === 'food' && !!cfg.foodZone);
  if (zones.length === 0) return null;
  return <Notes zones={zones} cutoff={cfg.zoneCutoff ?? null} />;
}

function Notes({ zones, cutoff }: { zones: DeliveryZone[]; cutoff: string | null }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const notes = zoneDeliveryNotes(zones, { cutoff, now, vnMinutes: vnMinutesOf(now) });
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
