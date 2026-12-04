import type { WasteMethod } from '@tubutree/shared-types';
import { itemQtyMax } from './waste-copy';

/**
 * "Chọn sơ sơ" (cờ `waste.simple_pick_enabled`, TB-67): tick một món là khai SẴN một nhóm đổi điểm (số mặc định thận trọng), khách chỉnh lại được.
 * Chỉ là giá trị đầu cho ô số lượng: body API (`lines`) vẫn do chính ô số lượng ghi, không có đường khai nào khác.
 *
 * Kho chỉ cộng điểm trên số nhận ≤ số khai và không cộng món không khai (G0, docs/2026-12-05-refill-gift-simplify/g0-received-vs-declared.md),
 * nên số mặc định cao thì dễ bị tính hụt, thấp thì khách mất phần mang dư: một nhóm là mức không làm tròn mất điểm ở dòng đó.
 */
export function simplePickDefaultQty(
  item: { unitsPerPoint: number; monthRemainingQty?: number | null; dayRemainingQty?: number | null; hazardous?: boolean },
  allowance: number,
  uncapped: number,
  dayCap = true,
): number {
  const max = itemQtyMax(item, allowance, uncapped, dayCap);
  const group = Number.isFinite(item.unitsPerPoint) && item.unitsPerPoint >= 1 ? Math.floor(item.unitsPerPoint) : 1;
  return Math.max(0, Math.min(group, max));
}

const FREE_METHODS: readonly WasteMethod[] = ['DROP_OFF', 'PICKUP'];

/**
 * Cách giao chọn sẵn: chỉ khi sau khi bỏ các cách bị khoá chỉ còn ĐÚNG MỘT cách và nó miễn phí (mang tới điểm, thu kèm đơn).
 * Gửi kho (có phí gói) và thu tận nhà (có phí shipper) không bao giờ được chọn sẵn, kể cả khi là cách duy nhất: khách phải tự bấm.
 */
export function simplePickMethod(enabled: readonly WasteMethod[], locked: readonly WasteMethod[]): 'DROP_OFF' | 'PICKUP' | null {
  const open = enabled.filter((m) => !locked.includes(m));
  const [only] = open;
  if (open.length !== 1 || only === undefined || !FREE_METHODS.includes(only)) return null;
  return only as 'DROP_OFF' | 'PICKUP';
}

export interface SimplePickMinLine {
  method: 'MAIL_IN' | 'PICKUP' | 'DROP_OFF';
  min: number;
  /** Số điểm ước tính còn thiếu tới mức tối thiểu; null khi chưa có ước tính. */
  missing: number | null;
  text: string;
}

/**
 * Dòng "tối thiểu điểm" theo từng đường giao, từ `me.thresholds`. `estimated` là điểm tạm tính của máy chủ (preview), không tính lại ở khách.
 * `fmt` định dạng SỐ không kèm đơn vị (câu tự thêm "điểm"). `enabled`: chỉ nêu đường khách thật sự dùng được (bỏ qua thì nêu cả ba).
 */
export function simplePickMinLines(
  estimated: number | null,
  th: { mailinMinPoints: number; pickupMinPoints: number },
  fmt: (n: number) => string,
  enabled?: readonly WasteMethod[],
): SimplePickMinLine[] {
  const line = (method: SimplePickMinLine['method'], min: number, label: string): SimplePickMinLine => {
    const missing = estimated === null ? null : Math.max(0, min - estimated);
    const tail = min === 0 ? 'không có mức tối thiểu' : `tối thiểu ${fmt(min)} điểm${missing ? `, còn thiếu ${fmt(missing)} điểm` : ''}`;
    return { method, min, missing, text: `${label}: ${tail}` };
  };
  const has = (...ms: WasteMethod[]) => !enabled || ms.some((m) => enabled.includes(m));
  return [
    ...(has('MAIL_IN') ? [line('MAIL_IN', th.mailinMinPoints, 'Gửi kho')] : []),
    ...(has('PICKUP', 'HOME_PICKUP') ? [line('PICKUP', th.pickupMinPoints, 'Thu kèm đơn hoặc thu tận nhà')] : []),
    ...(has('DROP_OFF') ? [line('DROP_OFF', 0, 'Mang tới điểm nhận')] : []),
  ];
}
