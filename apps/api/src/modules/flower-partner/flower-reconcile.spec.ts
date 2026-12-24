import { storedFlowerOf, validateFlowerOrder } from '@tubutree/shared-types';
import { buildFlowerReconciliation, csvCell, flowerReconciliationCsv, type FlowerReconcileOrder } from './flower-reconcile';

const flower = (photo: boolean, card: string | null = 'Chúc mừng') => {
  const r = validateFlowerOrder({ cardMessage: card, recipientName: 'Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: '2099-01-02', photoBeforeDelivery: photo }, new Date('2099-01-01T00:00:00Z'));
  if (!r.ok) throw new Error('fx');
  return storedFlowerOf(r.value);
};
const order = (code: string, extra: Partial<FlowerReconcileOrder> = {}): FlowerReconcileOrder => ({
  id: `id-${code}`, code, paymentMethod: 'BANK_TRANSFER', total: 1_050_000, shippingFee: 50_000, merchantCommissionPct: 0.1,
  deliveredAt: new Date('2099-01-02T03:00:00Z'), items: [{ id: 'i1', total: 1_000_000 }], shippingAddress: { flower: flower(true) }, ...extra,
});

describe('buildFlowerReconciliation', () => {
  it('chiết khấu theo tỉ lệ chốt trên đơn: 10% của 1.000.000 = 100.000; Tubu trả đối tác = hàng + phí giao − chiết khấu', () => {
    const r = buildFlowerReconciliation([order('A1')]);
    expect(r.rows[0]).toMatchObject({ goodsAmount: 1_000_000, shippingFee: 50_000, commissionPct: 0.1, commissionAmount: 100_000, codCollected: 0, netAmount: 950_000, deliverySlot: '10:00-12:00', photoRequested: true, photoSent: false, hasCardMessage: true });
    expect(r.totals).toEqual({ orders: 1, goodsAmount: 1_000_000, shippingFee: 50_000, commissionAmount: 100_000, codCollected: 0, netAmount: 950_000 });
  });

  it('đơn COD: đối tác đã thu tiền mặt nên phần phải trả âm (đối tác nộp lại phí sàn)', () => {
    const r = buildFlowerReconciliation([order('C1', { paymentMethod: 'COD' })]);
    expect(r.rows[0]).toMatchObject({ codCollected: 1_050_000, netAmount: -100_000 });
  });

  it('chưa có phí sàn: chiết khấu 0 và đơn được liệt kê để kế toán kiểm; không đọc được dữ liệu hoa cũng liệt kê', () => {
    const r = buildFlowerReconciliation([order('N1', { merchantCommissionPct: null, shippingAddress: { recipient: 'x' } })]);
    expect(r.missingCommission).toEqual(['N1']);
    expect(r.missingFlowerData).toEqual(['N1']);
    expect(r.rows[0]).toMatchObject({ commissionAmount: 0, deliverySlot: '' });
  });

  it('ảnh đã gửi nhận ra qua flowerPhoto.url; xếp theo ngày giao rồi mã đơn; tổng cộng đúng', () => {
    const r = buildFlowerReconciliation([
      order('B2', { deliveredAt: new Date('2099-01-03T03:00:00Z'), shippingAddress: { flower: flower(true), flowerPhoto: { url: 'https://x.test/a.jpg' } } }),
      order('B1'),
    ]);
    expect(r.rows.map((x) => x.orderCode)).toEqual(['B1', 'B2']);
    expect(r.rows[1]!.photoSent).toBe(true);
    expect(r.totals.orders).toBe(2);
    expect(r.totals.netAmount).toBe(1_900_000);
  });

  it('khách đã xoá tài khoản: người nhận và ảnh đã ẩn danh nhưng ngày hẹn, khung giờ, đã xin/đã gửi ảnh vẫn còn, không bị liệt là thiếu dữ liệu', () => {
    const erased = { ...flower(true), cardMessage: null, recipient: { name: 'Người dùng đã xoá', phone: '' } };
    const r = buildFlowerReconciliation([order('X1', { shippingAddress: { flower: erased, flowerPhoto: { at: '2099-01-02T01:00:00.000Z', by: 'a' } } })]);
    expect(r.missingFlowerData).toEqual([]);
    expect(r.rows[0]).toMatchObject({ deliveryDate: '2099-01-02', deliverySlot: '10:00-12:00', photoRequested: true, photoSent: true, hasCardMessage: false, netAmount: 950_000 });
  });

  it('dữ liệu hoa sai khuôn (đối tác lạ, khung giờ lạ, SĐT người nhận sai) vẫn bị liệt là thiếu, kể cả đơn đã ẩn danh', () => {
    const f = flower(true);
    const r = buildFlowerReconciliation([
      order('S1', { shippingAddress: { flower: { ...f, fulfillmentPartner: 'OTHER' } } }),
      order('S2', { shippingAddress: { flower: { ...f, recipient: { name: 'x', phone: '' }, delivery: { date: '2099-01-02', slot: '01:00-02:00' } } } }),
      order('S3', { shippingAddress: { flower: { ...f, recipient: { name: 'x', phone: '123' } } } }),
    ]);
    expect(r.missingFlowerData).toEqual(['S1', 'S2', 'S3']);
  });

  it('ngày giao theo giờ Việt Nam: 18:00 UTC đã sang ngày sau', () => {
    expect(buildFlowerReconciliation([order('D1', { deliveredAt: new Date('2099-01-02T18:00:00Z') })]).rows[0]!.deliveredOn).toBe('2099-01-03');
  });
});

describe('CSV', () => {
  it('csvCell: nhân đôi nháy kép; chặn công thức bảng tính', () => {
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+84')).toBe(`"'+84"`);
    expect(csvCell(-5)).toBe('"-5"');
  });

  it('có BOM, dòng tiêu đề, dòng đơn và dòng tổng; CRLF', () => {
    const csv = flowerReconciliationCsv(buildFlowerReconciliation([order('A1')]));
    expect(csv.startsWith('﻿"Mã đơn"')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"A1"');
    expect(lines[2]).toContain('"1 đơn"');
  });
});
