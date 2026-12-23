import type { Prisma } from '@prisma/client';
import { parseStoredFlower } from '@tubutree/shared-types';
import { saleLineOf } from '../merchant/merchant-fulfilment.service';

/** Đơn hoa đã giao của gian hàng La Vie Est Belle, đủ cột để đối soát chiết khấu (cùng công thức `saleLineOf` của phiếu đối soát đối tác). */
export interface FlowerReconcileOrder {
  id: string;
  code: string;
  paymentMethod: string;
  total: number;
  shippingFee: number;
  merchantCommissionPct: Prisma.Decimal | number | null;
  deliveredAt: Date | null;
  items: { id: string; total: number; paidTotal?: number | null }[];
  shippingAddress: unknown;
}

export interface FlowerReconcileRow {
  orderCode: string;
  deliveredOn: string;
  deliveryDate: string;
  deliverySlot: string;
  goodsAmount: number;
  shippingFee: number;
  commissionPct: number;
  commissionAmount: number;
  codCollected: number;
  netAmount: number;
  photoRequested: boolean;
  photoSent: boolean;
  hasCardMessage: boolean;
}

export interface FlowerReconcileReport {
  rows: FlowerReconcileRow[];
  totals: { orders: number; goodsAmount: number; shippingFee: number; commissionAmount: number; codCollected: number; netAmount: number };
  /** Đơn chưa có phí sàn chốt (null): chiết khấu ghi 0, kế toán cần kiểm điều khoản gian hàng. */
  missingCommission: string[];
  /** Đơn không đọc được dữ liệu giao hoa: vẫn tính tiền nhưng cột giao hoa trống. */
  missingFlowerData: string[];
}

const vnDate = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

/**
 * Khách xoá tài khoản thì SĐT người nhận thành chuỗi rỗng, còn parseStoredFlower đòi SĐT hợp lệ. Điền số giả để hàm đó vẫn kiểm đủ các ô
 * khác; bảng đối soát không đọc SĐT.
 */
function withErasedPhoneFilled(address: unknown): unknown {
  const flower = (address as { flower?: { recipient?: { phone?: unknown } } } | null)?.flower;
  if (flower?.recipient?.phone !== '') return address;
  return { flower: { ...flower, recipient: { ...flower.recipient, phone: '0900000000' } } };
}

export function buildFlowerReconciliation(orders: readonly FlowerReconcileOrder[]): FlowerReconcileReport {
  const sorted = [...orders].sort((a, b) => (a.deliveredAt?.getTime() ?? 0) - (b.deliveredAt?.getTime() ?? 0) || a.code.localeCompare(b.code));
  const report: FlowerReconcileReport = {
    rows: [],
    totals: { orders: 0, goodsAmount: 0, shippingFee: 0, commissionAmount: 0, codCollected: 0, netAmount: 0 },
    missingCommission: [],
    missingFlowerData: [],
  };
  for (const o of sorted) {
    const line = saleLineOf({ ...o, deliveredAt: o.deliveredAt });
    const stored = parseStoredFlower(withErasedPhoneFilled(o.shippingAddress));
    const photo = o.shippingAddress && typeof o.shippingAddress === 'object' ? (o.shippingAddress as { flowerPhoto?: { url?: unknown; at?: unknown } }).flowerPhoto : undefined;
    if (o.merchantCommissionPct == null) report.missingCommission.push(o.code);
    if (!stored) report.missingFlowerData.push(o.code);
    report.rows.push({
      orderCode: o.code,
      deliveredOn: o.deliveredAt ? vnDate(o.deliveredAt) : '',
      deliveryDate: stored?.delivery.date ?? '',
      deliverySlot: stored?.delivery.slot ?? '',
      goodsAmount: line.goodsAmount,
      shippingFee: line.shippingFee,
      commissionPct: o.merchantCommissionPct == null ? 0 : Number(o.merchantCommissionPct),
      commissionAmount: line.commissionAmount,
      codCollected: line.codCollected,
      netAmount: line.netAmount,
      photoRequested: stored?.photoBeforeDelivery === true,
      // Đơn đã ẩn danh mất `url` nhưng còn mốc gửi `at`.
      photoSent: !!(photo?.url || photo?.at),
      hasCardMessage: !!stored?.cardMessage,
    });
    const t = report.totals;
    t.orders += 1;
    t.goodsAmount += line.goodsAmount;
    t.shippingFee += line.shippingFee;
    t.commissionAmount += line.commissionAmount;
    t.codCollected += line.codCollected;
    t.netAmount += line.netAmount;
  }
  return report;
}

const CSV_COLUMNS: { head: string; get: (r: FlowerReconcileRow) => string | number | boolean }[] = [
  { head: 'Mã đơn', get: (r) => r.orderCode },
  { head: 'Ngày giao (hệ thống)', get: (r) => r.deliveredOn },
  { head: 'Ngày hẹn giao hoa', get: (r) => r.deliveryDate },
  { head: 'Khung giờ', get: (r) => r.deliverySlot },
  { head: 'Tiền hàng', get: (r) => r.goodsAmount },
  { head: 'Phí giao', get: (r) => r.shippingFee },
  { head: 'Tỉ lệ chiết khấu', get: (r) => r.commissionPct },
  { head: 'Chiết khấu', get: (r) => r.commissionAmount },
  { head: 'COD đối tác đã thu', get: (r) => r.codCollected },
  { head: 'Tubu trả đối tác (âm: đối tác nộp lại)', get: (r) => r.netAmount },
  { head: 'Khách xin ảnh trước khi giao', get: (r) => (r.photoRequested ? 'Có' : 'Không') },
  { head: 'Đã gửi ảnh', get: (r) => (r.photoSent ? 'Có' : 'Không') },
];

/** Ô CSV: bọc nháy kép, nhân đôi nháy; ô bắt đầu bằng = + - @ (công thức bảng tính) thêm dấu nháy đơn đầu để không bị chạy. */
export function csvCell(v: string | number | boolean): string {
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function flowerReconciliationCsv(report: FlowerReconcileReport): string {
  const lines = [CSV_COLUMNS.map((c) => csvCell(c.head)).join(',')];
  for (const r of report.rows) lines.push(CSV_COLUMNS.map((c) => csvCell(c.get(r))).join(','));
  const t = report.totals;
  lines.push(['"Tổng"', `"${t.orders} đơn"`, '""', '""', t.goodsAmount, t.shippingFee, '""', t.commissionAmount, t.codCollected, t.netAmount, '""', '""'].join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
