import type { WasteItemDTO, WasteLaneLimits } from '@tubutree/shared-types';
import { formatVnNumber } from './number-format';
import { WAREHOUSE_ONLY_TEXT } from './waste-copy';

/**
 * Hướng dẫn thu gom của màn Đổi rác ("Tubu thu gom những loại này", cờ `waste.collect_guide_enabled`) và các luật chữ dùng chung cho Mini App và web.
 * Dữ liệu hoàn toàn từ `GET /waste/me` (`items`, `laneLimits`): KHÔNG gõ cứng món nào hay số kg nào ở đây, đổi danh mục hay hằng máy chủ thì màn tự theo.
 */

/** Trần nhận của một món: "Tối đa 20 thùng mỗi tháng. Mỗi ngày mang tới điểm nhận tối đa 5 thùng"; không trần thì null. `omitDaily`: bỏ trần ngày (nơi hiển thị không áp). */
export function capSentence(item: WasteItemDTO, omitDaily = false): string | null {
  const parts: string[] = [];
  if (item.monthlyCapQty != null) parts.push(`Tối đa ${formatVnNumber(item.monthlyCapQty)} ${item.unitLabel} mỗi tháng`);
  // Trần ngày vẫn áp cho DROP_OFF tới kho (waste-hold.service); món chỉ kho nhận thì nơi mang tới là kho.
  if (item.dailyCapQty != null && !omitDaily) parts.push(`Mỗi ngày mang tới ${item.warehouseOnly ? 'kho' : 'điểm nhận'} tối đa ${formatVnNumber(item.dailyCapQty)} ${item.unitLabel}`);
  return parts.length ? parts.join('. ') : null;
}

const notesOf = (i: WasteItemDTO): string[] => [i.warehouseOnly ? WAREHOUSE_ONLY_TEXT : null, i.prepInstructions?.trim() || null, capSentence(i)].filter((n): n is string => !!n);

/**
 * Điều kiện nhận của từng món cho sheet "ⓘ Thể lệ" (chỉ kho nhận, cách chuẩn bị, trần tháng/ngày): thẻ món chỉ còn tên, tỉ lệ và bộ đếm (UAT iPhone).
 * Thứ tự như thẻ (sortOrder); món ẩn hoặc không có điều kiện nào thì bỏ.
 */
export function itemRuleNotes(items: readonly WasteItemDTO[]): { name: string; notes: string[] }[] {
  return [...items]
    .filter((i) => i.status !== 'HIDDEN')
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((i) => ({ name: i.name, notes: notesOf(i) }))
    .filter((r) => r.notes.length > 0);
}

/** Số kg theo kiểu Việt: 10 thành "10", 0.5 thành "0,5". */
const kg = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

/**
 * Giới hạn cân nặng của thu tận nhà (shipper Gomdon lấy cùng đơn hàng), nói bằng số máy chủ gửi: "Mỗi lần thu từ 0,5 kg đến 10 kg". Thiếu giới hạn (API cũ) hay số không hợp lệ thì null,
 * để màn không hứa một số mà máy chủ không nói.
 */
export function wastePickupWeightText(limits: WasteLaneLimits | null | undefined): string | null {
  const p = limits?.pickup;
  if (!p || !(p.maxWeightKg > 0)) return null;
  return p.minWeightKg > 0 && p.minWeightKg < p.maxWeightKg ? `Mỗi lần thu từ ${kg(p.minWeightKg)} kg đến ${kg(p.maxWeightKg)} kg` : `Mỗi lần thu tối đa ${kg(p.maxWeightKg)} kg`;
}

/**
 * Dòng của thẻ "Thu kèm đơn" (PICKUP): cân nặng theo đơn mua, tối đa số máy chủ gửi ("Theo cân nặng đơn mua, tối đa 10 kg."). Thẻ này KHÔNG dùng `parcelLimits` (đó là giới hạn kiện gửi bưu kiện).
 * Thiếu giới hạn thì null để nơi gọi giữ chữ cũ.
 */
export function wastePickupCardLine(limits: WasteLaneLimits | null | undefined): string | null {
  const max = limits?.pickup?.maxWeightKg;
  return typeof max === 'number' && max > 0 ? `Theo cân nặng đơn mua, tối đa ${kg(max)} kg.` : null;
}

/** Dải tóm tắt dưới ba bước: tên tối đa `limit` món đang nhận rồi "và N món nữa"; không món nào thì null. */
export function wasteCollectStripText(guide: Pick<WasteCollectGuide, 'accepted'>, limit = 4): string | null {
  const names = guide.accepted.map((i) => i.name);
  if (names.length === 0) return null;
  const shown = names.slice(0, limit).join(', ');
  return names.length > limit ? `${shown} và ${names.length - limit} món nữa` : shown;
}

export interface WasteCollectGuideItem {
  id: string;
  name: string;
  /** Điều kiện nhận của món (chỉ kho nhận, cách chuẩn bị, trần); rỗng khi không có điều kiện nào. */
  notes: string[];
  hazardous: boolean;
}

export interface WasteCollectGuide {
  /** Món ĐANG nhận (ACTIVE), theo thứ tự thẻ. Món nguy hại chưa ACTIVE không bao giờ vào đây. */
  accepted: WasteCollectGuideItem[];
  /** Tên các món sắp nhận (COMING_SOON, chỉ món không nguy hại); không hứa điều kiện nào. */
  comingSoon: string[];
  /** Giới hạn cân thu tận nhà; null khi chưa biết. */
  pickupWeightText: string | null;
}

/**
 * Dựng hướng dẫn thu gom từ `me.items` (và `me.laneLimits`). Chỉ món ACTIVE được liệt kê là "nhận"; món nguy hại mà chưa ACTIVE không xuất hiện ở bất kỳ danh sách nào
 * (kể cả khi máy chủ lỡ gửi), món HIDDEN bỏ, món COMING_SOON không nguy hại chỉ nêu tên ở `comingSoon`. Điều kiện từng món dùng đúng luật `itemRuleNotes`/`capSentence`.
 */
export function wasteCollectGuide(me: { items: readonly WasteItemDTO[]; laneLimits?: WasteLaneLimits | null }): WasteCollectGuide {
  const sorted = [...(me.items ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    accepted: sorted.filter((i) => i.status === 'ACTIVE').map((i) => ({ id: i.id, name: i.name, notes: notesOf(i), hazardous: i.hazardous })),
    comingSoon: sorted.filter((i) => i.status === 'COMING_SOON' && !i.hazardous).map((i) => i.name),
    pickupWeightText: wastePickupWeightText(me.laneLimits),
  };
}
