'use client';

import type { PublicConfig } from '@tubutree/app-core/api/config';
import { foodScheduleOf, ZONE_HCM_ONLY_LABEL, zoneDeliveryNotes, zonesInCart, type DaysOff } from '@tubutree/shared-types';
import { useHydrated } from '@/lib/use-hydrated';
import { FoodCutoffCountdown, useTickingNow } from './food-cutoff-countdown';
import { usePublicConfig } from '@/lib/use-public-config';
import { visibleDeliveryZones } from '@/lib/visible-delivery-zones';

type ZoneLine = { flowerLine?: boolean; foodLine?: boolean; preorderLine?: boolean };

/** Phút trong ngày theo giờ Việt Nam (UTC+7, không có giờ mùa hè): chạy ở trình duyệt khách ở bất kỳ múi giờ nào vẫn đúng. */
export function vnMinutesNow(now: Date = new Date()): number {
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
}

/**
 * Lịch giao của hai khu có trong giỏ (chủ chốt 09/12): "Chỉ giao TP.HCM", Thực phẩm đặt trước giờ chốt thì giao ngày mai, Hoa giao hoả tốc trong ngày.
 * Không có hàng của hai khu thì không vẽ gì. Giờ chốt lấy từ cấu hình công khai (`zoneCutoff`), thiếu thì 21:00. Chỉ là chữ báo khách: luật chặn nằm ở máy chủ.
 * `initialConfig`: cấu hình máy chủ đã đọc, để HTML dựng sẵn và lần vẽ đầu có đúng khu đang mở.
 */
export function ZoneDeliveryNotes({ lines, className = '', labelOnly = false, initialConfig, lead, plain = false }: { lines: readonly ZoneLine[]; className?: string; labelOnly?: boolean; initialConfig?: PublicConfig; /** Ai giao, ghi một lần ở đầu trang khu. */ lead?: string; /** Chữ thường, không hộp (đầu trang khu). */ plain?: boolean }) {
  const box = plain ? '' : 'rounded-lg bg-chip px-3 py-2 ';
  // Không có hàng khu thì không mount phần dùng cấu hình công khai: trang giỏ/thanh toán thường không phải trả thêm một lượt hook nào.
  if (zonesInCart(lines).length === 0) return null;
  // `labelOnly`: trang khu đã có dải giờ chốt riêng, chỉ thêm nhãn phạm vi giao (không cần cấu hình công khai).
  if (labelOnly) return <ZoneScopeLabel lead={lead} className={`${box}${className}`} />;
  return <ZoneNotesList lines={lines} className={`${box}${className}`} initialConfig={initialConfig} lead={lead} />;
}

function ZoneScopeLabel({ lead, className }: { lead?: string; className: string }) {
  return (
    <p data-testid="zone-delivery-notes" className={`text-caption font-medium text-[color:var(--color-text-primary)] ${className}`}>
      {lead ? `${lead} · ${ZONE_HCM_ONLY_LABEL}` : ZONE_HCM_ONLY_LABEL}
    </p>
  );
}

/**
 * Một dòng giao hàng ở đầu trang khu Thực phẩm: ai giao, giao ở đâu, đặt lúc này thì khi nào nhận. Câu giờ chốt đổi độ dài theo giờ nên giữ sẵn hai dòng
 * ở khổ hẹp, để lưới món không nhảy.
 */
export function FoodDeliveryLine({ badge, cutoff, daysOff, serverNow, paused = false }: { badge: string; cutoff?: string | null; daysOff?: DaysOff; serverNow: string; paused?: boolean }) {
  return (
    <p data-testid="zone-delivery-notes" className="min-h-10 text-sm text-[var(--fm-leaf)] lg:min-h-5">
      <span data-partner-badge="" className="whitespace-nowrap rounded-md bg-[var(--fm-carrot)] px-1.5 py-0.5 text-xs font-bold text-white">
        {badge}
      </span>
      {` · ${ZONE_HCM_ONLY_LABEL}`}
      {!paused && (
        <>
          {' · '}
          <FoodCutoffCountdown cutoff={cutoff} daysOff={daysOff} serverNow={serverNow} />
        </>
      )}
    </p>
  );
}

function ZoneNotesList({ lines, className, initialConfig, lead }: { lines: readonly ZoneLine[]; className: string; initialConfig?: PublicConfig; lead?: string }) {
  const live = usePublicConfig(initialConfig);
  // Trình duyệt tải cấu hình lỗi thì giữ bản máy chủ đã dùng: ô Khung giao đã bỏ "TP.HCM" theo bản đó.
  const cfg = live.isLoaded || !initialConfig ? live : initialConfig;
  // Trang dựng sẵn (ISR) có thể được phục vụ sau giờ chốt: lượt hydrate đầu vẽ đúng chữ của máy chủ (không dùng giờ máy), rồi mới theo giờ thật, kẻo lệch HTML (#418).
  const hydrated = useHydrated();
  const now = useTickingNow(new Date());
  const zones = visibleDeliveryZones(lines, cfg);
  if (zones.length === 0) return null;
  if (cfg.orderingPaused) return <ZoneScopeLabel lead={lead} className={className} />;
  const notes = zoneDeliveryNotes(zones, {
    cutoff: cfg.zoneCutoff ?? null,
    preorder: foodScheduleOf(lines) === 'preorder',
    daysOff: cfg.zoneDaysOff,
    ...(hydrated ? { now, vnMinutes: vnMinutesNow(now) } : {}),
  });
  return (
    <ul data-testid="zone-delivery-notes" aria-label="Lịch giao hàng" className={`flex flex-col gap-0.5 text-caption text-[color:var(--color-text-primary)] ${className}`}>
      {notes.map((n, i) => (
        <li key={n} className={i === 0 ? 'font-medium text-[color:var(--color-text-primary)]' : undefined}>
          {i === 0 && lead ? `${lead} · ${n}` : n}
        </li>
      ))}
    </ul>
  );
}
