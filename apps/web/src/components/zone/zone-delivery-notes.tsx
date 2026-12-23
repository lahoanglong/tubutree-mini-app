'use client';

import { foodScheduleOf, ZONE_HCM_ONLY_LABEL, zoneDeliveryNotes, zonesInCart, type DeliveryZone } from '@tubutree/shared-types';
import { useHydrated } from '@/lib/use-hydrated';
import { useTickingNow } from './food-cutoff-countdown';
import { usePublicConfig } from '@/lib/use-public-config';

/** Phút trong ngày theo giờ Việt Nam (UTC+7, không có giờ mùa hè): chạy ở trình duyệt khách ở bất kỳ múi giờ nào vẫn đúng. */
export function vnMinutesNow(now: Date = new Date()): number {
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
}

/**
 * Lịch giao của hai khu có trong giỏ (chủ chốt 09/12): "Chỉ giao TP.HCM", Thực phẩm đặt trước giờ chốt thì giao ngày mai, Hoa giao hoả tốc trong ngày.
 * Không có hàng của hai khu thì không vẽ gì. Giờ chốt lấy từ cấu hình công khai (`zoneCutoff`), thiếu thì 21:00. Chỉ là chữ báo khách: luật chặn nằm ở máy chủ.
 */
export function ZoneDeliveryNotes({ lines, className = '', labelOnly = false }: { lines: readonly { flowerLine?: boolean; foodLine?: boolean; preorderLine?: boolean }[]; className?: string; labelOnly?: boolean }) {
  // Không có hàng khu thì không mount phần dùng cấu hình công khai: trang giỏ/thanh toán thường không phải trả thêm một lượt hook nào.
  const zones = zonesInCart(lines);
  if (zones.length === 0) return null;
  // `labelOnly`: trang khu đã có dải giờ chốt riêng, chỉ thêm nhãn phạm vi giao (không cần cấu hình công khai).
  if (labelOnly) {
    return (
      <p data-testid="zone-delivery-notes" className={`rounded-lg bg-chip px-3 py-2 text-caption font-medium text-[color:var(--color-text-primary)] ${className}`}>
        {ZONE_HCM_ONLY_LABEL}
      </p>
    );
  }
  return <ZoneNotesList zones={zones} preorder={foodScheduleOf(lines) === 'preorder'} className={className} />;
}

function ZoneNotesList({ zones: lineZones, preorder, className }: { zones: DeliveryZone[]; preorder: boolean; className: string }) {
  const cfg = usePublicConfig();
  // Trang dựng sẵn (ISR) có thể được phục vụ sau giờ chốt: lượt hydrate đầu vẽ đúng chữ của máy chủ (không dùng giờ máy), rồi mới theo giờ thật, kẻo lệch HTML (#418).
  const hydrated = useHydrated();
  const now = useTickingNow(new Date());
  // Cờ khu Hoa tắt thì không hứa giao hoả tốc (cùng luật bản Mini).
  const zones = lineZones.filter((z) => z !== 'flower' || cfg.flowerZoneEnabled === true);
  if (zones.length === 0) return null;
  const notes = zoneDeliveryNotes(zones, { cutoff: cfg.zoneCutoff ?? null, preorder, ...(hydrated ? { now, vnMinutes: vnMinutesNow(now) } : {}) });
  return (
    <ul data-testid="zone-delivery-notes" aria-label="Lịch giao hàng" className={`flex flex-col gap-0.5 rounded-lg bg-chip px-3 py-2 text-caption text-[color:var(--color-text-primary)] ${className}`}>
      {notes.map((n, i) => (
        <li key={n} className={i === 0 ? 'font-medium text-[color:var(--color-text-primary)]' : undefined}>
          {n}
        </li>
      ))}
    </ul>
  );
}
