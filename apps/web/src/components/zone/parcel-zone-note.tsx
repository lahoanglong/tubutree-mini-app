'use client';

import { FLOWER_SAME_DAY_LABEL, ZONE_HCM_ONLY_LABEL, foodDeliveryFor, zonesInCart } from '@tubutree/shared-types';
import { usePublicConfig } from '@/lib/use-public-config';

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * Dòng phạm vi và lịch giao của MỘT kiện ở màn thanh toán tách kiện (chủ chốt 09/12): Thực phẩm "Chỉ giao TP.HCM · Giao ngày mai (10/12)" (quá giờ chốt thì ngày kia),
 * Hoa "Chỉ giao TP.HCM · Giao hoả tốc trong ngày", hàng thường "Giao toàn quốc" (chỉ khi `nationwide`: giỏ có kiện khu để phân biệt). Không có gì để nói thì không vẽ.
 * Ngày giao ở đây là dự kiến theo giờ hiện tại; máy chủ tính lại và ghi vào đơn lúc đặt.
 */
export function ParcelZoneNote({ lines, nationwide = false, className = '' }: { lines: readonly { flowerLine?: boolean; foodLine?: boolean }[]; nationwide?: boolean; className?: string }) {
  const zones = zonesInCart(lines);
  if (zones.length === 0) return nationwide ? <p data-testid="parcel-note" className={className}>Giao toàn quốc</p> : null;
  return <ParcelZoneText zones={zones} className={className} />;
}

function ParcelZoneText({ zones, className }: { zones: ('food' | 'flower')[]; className: string }) {
  const cfg = usePublicConfig();
  const parts: string[] = [ZONE_HCM_ONLY_LABEL];
  if (zones.includes('food')) {
    const d = foodDeliveryFor(new Date(), cfg.zoneCutoff ?? null);
    parts.push(`Giao ${d.afterCutoff ? 'ngày kia' : 'ngày mai'} (${dm(d.date)})`);
  }
  if (zones.includes('flower')) parts.push(FLOWER_SAME_DAY_LABEL);
  return (
    <p data-testid="parcel-note" className={className}>
      {parts.join(' · ')}
    </p>
  );
}
