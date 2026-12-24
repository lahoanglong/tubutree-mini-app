'use client';

import { pdpFoodDelivery, type PdpQuickSpecsInput } from '@tubutree/app-core/commerce/pdp-quick-specs';
import { useTickingNow } from '@/components/zone/food-cutoff-countdown';
import { useHydrated } from '@/lib/use-hydrated';

export type PdpFoodSchedule = Pick<PdpQuickSpecsInput, 'foodCutoff' | 'daysOff' | 'hcmNoteShown'>;

/**
 * Lời hứa giao Thực phẩm theo giờ thật, chỉ dùng khi khu có ngày nghỉ: trang dựng sẵn (ISR) có thể được phục vụ sau giờ chốt, chữ trong HTML khi đó
 * lệch ngày với lịch giao ở đầu trang. Lượt hydrate đầu giữ chữ của máy chủ (`initial`) để không lệch HTML.
 */
export function PdpFoodDeliveryText({ part, initial, schedule }: { part: 'promise' | 'delivery'; initial: string; schedule: PdpFoodSchedule }) {
  const hydrated = useHydrated();
  const now = useTickingNow(new Date());
  return <>{hydrated ? pdpFoodDelivery({ ...schedule, now })[part] : initial}</>;
}
