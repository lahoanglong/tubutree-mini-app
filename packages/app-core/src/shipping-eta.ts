import type { DeliverySchedule, PublicConfig, ShippingEta } from './api/config';
import { isHcmOldArea, type OldAreaAddress } from '@tubutree/shared-types';

const pad2 = (n: number) => String(n).padStart(2, '0');
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 864e5;

/** Lịch kho khi bật cờ `shipping.pdp_eta_enabled` (API cũ không gửi lịch thì null): trang chi tiết và thanh toán tính ngày nhận theo lịch này. */
export function etaSchedule(cfg: Pick<PublicConfig, 'pdpEtaEnabled' | 'deliverySchedule'> | null | undefined): DeliverySchedule | null {
  return (cfg?.pdpEtaEnabled === true && cfg.deliverySchedule) || null;
}

/**
 * "T6 20/11 – T7 21/11": ngày nhận theo lịch kho, giờ Việt Nam. Đặt trước giờ cắt vào ngày kho làm thì xuất kho hôm nay, không thì ngày kho làm kế
 * tiếp; rồi cộng số ngày làm việc giao (bỏ ngày kho nghỉ và ngày lễ). Có địa chỉ thì chỉ phường thuộc TP.HCM cũ mới dùng khoảng TP.HCM, còn lại
 * (kể cả chưa chọn phường) dùng khoảng tỉnh khác. Chưa có tỉnh (trang chi tiết) thì từ sớm nhất của TP.HCM tới muộn nhất của tỉnh khác.
 */
export function scheduleEtaLabel(s: DeliverySchedule, address: OldAreaAddress | null | undefined, now: Date = new Date()): string {
  const [lo, hi] = !address?.province ? [s.hcmDays[0], s.provinceDays[1]] : isHcmOldArea(address) ? s.hcmDays : s.provinceDays;
  const vn = now.getTime() + VN_OFFSET_MS;
  const open = (t: number) => s.workDays.includes(new Date(t).getUTCDay()) && !s.holidays.includes(new Date(t).toISOString().slice(0, 10));
  // Tối đa 60 bước: lịch không còn ngày làm nào thì vẫn trả một ngày, không treo trang.
  const next = (t: number) => {
    let i = 0;
    do t += DAY_MS;
    while (!open(t) && ++i < 60);
    return t;
  };
  const [h, m] = s.cutoff.split(':').map(Number);
  let ship = vn - (vn % DAY_MS);
  if (!open(ship) || vn - ship >= ((h ?? 0) * 60 + (m ?? 0)) * 6e4) ship = next(ship);
  const fmt = (n: number) => {
    let t = ship;
    for (let i = 0; i < n; i++) t = next(t);
    const d = new Date(t);
    const w = d.getUTCDay();
    return `${w ? `T${w + 1}` : 'CN'} ${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
  };
  const [a, b] = [fmt(lo), fmt(hi)];
  return a === b ? a : `${a} – ${b}`;
}

/**
 * "02/10 – 04/10" từ khoảng ngày cấu hình (ngày lịch, chưa theo tỉnh). Tự ghép dd/MM từ ngày-tháng theo giờ Việt Nam (không theo múi giờ máy) thay vì
 * `toLocaleDateString('vi-VN')`: định dạng đó phụ thuộc ICU của từng trình duyệt/Node (có nơi ra "01-10"), còn màn này cần đúng "dd/MM".
 * Dùng chung cho web và Mini App.
 */
export function shippingEtaLabel(eta: ShippingEta, now: Date = new Date()): string {
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  const fmt = (days: number) => {
    const d = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate() + days)); // theo ngày lịch
    return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
  };
  return eta.minDays === eta.maxDays ? fmt(eta.minDays) : `${fmt(eta.minDays)} – ${fmt(eta.maxDays)}`;
}

/**
 * Ngày giao dự kiến ở thanh toán và màn đặt xong. Khoảng ngày cấu hình chỉ là của kho Tubu: lần đặt chỉ có hàng gian hàng
 * tự giao thì không hứa ngày thay họ (cùng luật với chi tiết đơn); lần đặt trộn thì nói rõ ngày chỉ cho phần hàng Tubu Tree.
 * `kinds` là loại nơi giao của từng kiện ('TUBU' | 'MERCHANT'); không biết kiện nào thì không hứa.
 * Có `schedule` (cờ ngày nhận theo lịch kho bật) thì ngày tính theo lịch kho và địa chỉ giao (`address`), thay khoảng ngày lịch `eta`.
 */
export function checkoutEtaLabel(
  eta: ShippingEta | null | undefined,
  kinds: ReadonlyArray<string | null | undefined>,
  now: Date = new Date(),
  schedule?: DeliverySchedule | null,
  address?: OldAreaAddress | null,
): string | null {
  if (!kinds.includes('TUBU')) return null;
  const label = schedule ? scheduleEtaLabel(schedule, address, now) : eta ? shippingEtaLabel(eta, now) : null;
  if (!label) return null;
  return kinds.includes('MERCHANT') ? `${label} (hàng Tubu Tree)` : label;
}

/** Nơi giao của lần vừa đặt: từng đơn con khi bị tách, không thì chính đơn (máy chủ trả cột `fulfiller` của đơn). */
export function placedOrderKinds(order: {
  fulfiller?: string | null;
  splitOrders?: ReadonlyArray<{ fulfiller: string }> | null;
}): string[] {
  if (order.splitOrders && order.splitOrders.length > 0) return order.splitOrders.map((o) => o.fulfiller);
  return order.fulfiller ? [order.fulfiller] : [];
}

const ETA_STATUSES = new Set(['CONFIRMED', 'PACKED', 'SHIPPING']);

/**
 * Ngày giao dự kiến của một đơn đang xử lý: giờ đặt (cùng gốc với màn thanh toán) cộng khoảng ngày cấu hình, tính theo
 * ngày Việt Nam (UTC+7 quanh năm). null khi chưa cấu hình, đơn chưa xác nhận hoặc đã xong, đơn có món đặt trước (chưa biết
 * hàng về lúc nào), đơn của gian hàng đối tác (họ tự giao, khoảng ngày của Tubu không áp dụng), đơn Tubu đang xử lý tay (ngày chỉ là đoán) hoặc ngày muộn nhất đã qua; ngày sớm nhất không lùi về trước hôm nay:
 * không bịa ngày.
 */
export function orderDeliveryEtaLabel(
  eta: ShippingEta | null | undefined,
  order: {
    status: string;
    createdAt: string;
    items?: { backorderedQty?: number | null }[] | null;
    fulfilment?: { kind: string } | null;
    manualHandling?: boolean | null;
  },
  now: Date = new Date(),
): string | null {
  if (!eta || !ETA_STATUSES.has(order.status)) return null;
  if (order.manualHandling || order.fulfilment?.kind === 'MERCHANT') return null;
  if (order.items?.some((it) => (it.backorderedQty ?? 0) > 0)) return null;
  const base = new Date(order.createdAt);
  if (Number.isNaN(base.getTime())) return null;
  const vnDay = new Date(base.getTime() + VN_OFFSET_MS);
  const dayUtc = (days: number) => Date.UTC(vnDay.getUTCFullYear(), vnDay.getUTCMonth(), vnDay.getUTCDate() + days);
  const nowVn = new Date(now.getTime() + VN_OFFSET_MS);
  const todayUtc = Date.UTC(nowVn.getUTCFullYear(), nowVn.getUTCMonth(), nowVn.getUTCDate());
  if (dayUtc(eta.maxDays) < todayUtc) return null;
  const fmt = (days: number) => {
    const d = new Date(Math.max(dayUtc(days), todayUtc));
    return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
  };
  const [from, to] = [fmt(eta.minDays), fmt(eta.maxDays)];
  return from === to ? from : `${from} – ${to}`;
}
