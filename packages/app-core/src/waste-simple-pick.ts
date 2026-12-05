import type { WasteMethod } from '@tubutree/shared-types';
import { itemQtyMax } from './waste-copy';

/**
 * "Chọn sơ sơ" (cờ `waste.simple_pick_enabled`, TB-67): tick một món là khai SẴN một nhóm đổi điểm (số mặc định thận trọng), khách chỉnh lại được.
 * Chỉ là giá trị đầu cho ô số lượng: body API (`lines`) vẫn do chính ô số lượng ghi, không có đường khai nào khác.
 *
 * Khi cờ `waste.received_credit_enabled` TẮT, kho chỉ cộng điểm trên số nhận ≤ số khai và không cộng món không khai (G0, docs/2026-12-05-refill-gift-simplify/g0-received-vs-declared.md),
 * nên số mặc định cao thì dễ bị tính hụt, thấp thì khách mất phần mang dư: một nhóm là mức không làm tròn mất điểm ở dòng đó.
 * Trần còn lại ít hơn một nhóm thì số mặc định bị kẹp xuống dưới nhóm và máy chủ tính dòng đó 0 điểm (làm tròn xuống theo nhóm): lúc đó ô tick bị khoá (`simplePickUsable`).
 */
export function simplePickDefaultQty(
  item: { unitsPerPoint: number; monthRemainingQty?: number | null; dayRemainingQty?: number | null; hazardous?: boolean },
  allowance: number,
  uncapped: number,
  dayCap = true,
): number {
  const max = itemQtyMax(item, allowance, uncapped, dayCap);
  const group = groupSize(item);
  return Math.max(0, Math.min(group, max));
}

function groupSize(item: { unitsPerPoint: number }): number {
  return Number.isFinite(item.unitsPerPoint) && item.unitsPerPoint >= 1 ? Math.floor(item.unitsPerPoint) : 1;
}

/** Số mặc định đủ MỘT nhóm đổi điểm (chưa bị kẹp xuống dưới nhóm), tức là tick khai ra dòng có điểm. */
export function simplePickUsable(
  item: { unitsPerPoint: number; monthRemainingQty?: number | null; dayRemainingQty?: number | null; hazardous?: boolean },
  allowance: number,
  uncapped: number,
  dayCap = true,
): boolean {
  return simplePickDefaultQty(item, allowance, uncapped, dayCap) >= groupSize(item);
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

// Cùng chữ với thẻ cách giao (`METHOD_LABELS` ở web); web truyền bảng chữ thật vào để hai nơi không lệch.
const DEFAULT_LABELS: Record<WasteMethod, string> = {
  DROP_OFF: 'Mang tới điểm nhận',
  MAIL_IN: 'Gửi về kho Tubu HCM',
  PICKUP: 'Thu kèm đơn mua',
  HOME_PICKUP: 'Shipper lấy tận nhà',
};

export interface SimplePickMinLine {
  method: 'MAIL_IN' | 'PICKUP' | 'DROP_OFF';
  min: number;
  /** Số điểm ước tính còn thiếu tới mức tối thiểu; null khi chưa có ước tính. */
  missing: number | null;
  /** false khi phần điểm còn lại của trần tháng thấp hơn mức tối thiểu: tháng này đường này không thể đủ. */
  reachable: boolean;
  text: string;
}

/**
 * Dòng "tối thiểu điểm" theo từng đường giao, từ `me.thresholds`. `estimated` là điểm tạm tính của máy chủ (preview), không tính lại ở khách.
 * `monthPointsLeft` = điểm còn nhận được trong tháng (`me.monthUsage.pointsCap - pointsUsed`; null = không rõ/không giới hạn): điểm ước tính bị kẹp theo đó
 * và mức tối thiểu cao hơn nó thì nói thẳng là tháng này chưa đủ, không để khách tưởng cứ khai thêm là đủ.
 * `labels` là chữ của thẻ cách giao. `fmt` định dạng SỐ không kèm đơn vị (câu tự thêm "điểm"). `enabled`: chỉ nêu đường khách thật sự dùng được (bỏ qua thì nêu cả ba).
 */
export function simplePickMinLines(
  estimated: number | null,
  th: { mailinMinPoints: number; pickupMinPoints: number },
  fmt: (n: number) => string,
  enabled?: readonly WasteMethod[],
  labels: Record<WasteMethod, string> = DEFAULT_LABELS,
  monthPointsLeft: number | null = null,
): SimplePickMinLine[] {
  const left = monthPointsLeft === null ? null : Math.max(0, monthPointsLeft);
  const effective = estimated === null ? null : left === null ? estimated : Math.min(estimated, left);
  const line = (method: SimplePickMinLine['method'], min: number, label: string): SimplePickMinLine => {
    const missing = effective === null ? null : Math.max(0, min - effective);
    const reachable = left === null || min <= left;
    const tail =
      min === 0
        ? 'không có mức tối thiểu'
        : !reachable
          ? `tối thiểu ${fmt(min)} điểm, nhưng tháng này bạn chỉ còn nhận được tối đa ${fmt(left!)} điểm nên chưa đủ`
          : `tối thiểu ${fmt(min)} điểm${missing ? `, còn thiếu ${fmt(missing)} điểm` : ''}`;
    return { method, min, missing, reachable, text: `${label}: ${tail}` };
  };
  const has = (...ms: WasteMethod[]) => !enabled || ms.some((m) => enabled.includes(m));
  return [
    ...(has('MAIL_IN') ? [line('MAIL_IN', th.mailinMinPoints, labels.MAIL_IN)] : []),
    ...(has('PICKUP', 'HOME_PICKUP') ? [line('PICKUP', th.pickupMinPoints, `${labels.PICKUP} hoặc ${labels.HOME_PICKUP}`)] : []),
    ...(has('DROP_OFF') ? [line('DROP_OFF', 0, labels.DROP_OFF)] : []),
  ];
}

/** Câu về cách tính điểm ở phiếu khách tự mang tới; `receivedCredit` do máy chủ báo theo từng phiếu. */
export function dropOffCreditNote(receivedCredit: boolean | undefined): string {
  return receivedCredit
    ? 'Điểm cộng sau khi điểm nhận đếm xong theo số thực nhận, kể cả bạn mang nhiều hơn số đã khai, tới hết trần điểm tháng'
    : 'Điểm chỉ cộng sau khi điểm nhận đếm xong theo số thực nhận, không vượt số đã khai';
}
