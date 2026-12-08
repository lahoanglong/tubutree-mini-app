import { VERTICALS, foldVerticalFunnel, verticalOfOrder, type VerticalOrderRow } from './vertical-funnel-report';

const row = (over: Partial<VerticalOrderRow> = {}): VerticalOrderRow => ({ status: 'DELIVERED', paymentStatus: 'PAID', total: 100_000, skus: ['RC500'], slugs: ['nuoc-rua-chen'], ...over });

describe('verticalOfOrder (phân mảng theo hàng trong đơn)', () => {
  it('toàn hàng Chợ Deli (theo SKU) → food; toàn hàng La Vie Est Belle (slug lveb-) → flower; còn lại → household', () => {
    expect(verticalOfOrder(row({ skus: ['CDL-RAU1', 'CDL-CA2'], slugs: ['rau', 'ca'] }))).toBe('food');
    expect(verticalOfOrder(row({ skus: ['LV1'], slugs: ['lveb-rose'] }))).toBe('flower');
    expect(verticalOfOrder(row())).toBe('household');
  });
  it('đơn lẫn nhiều mảng hay không có dòng: mixed, không tính nhầm vào một mảng', () => {
    expect(verticalOfOrder(row({ skus: ['CDL-RAU1', 'RC500'], slugs: ['rau', 'nuoc-rua-chen'] }))).toBe('mixed');
    expect(verticalOfOrder(row({ skus: [], slugs: [] }))).toBe('mixed');
    expect(verticalOfOrder(row({ skus: ['LV1', 'RC500'], slugs: ['lveb-rose', 'nuoc-rua-chen'] }))).toBe('mixed');
  });
  it('SKU/slug null không làm văng; dòng không SKU không phải Chợ Deli', () => {
    expect(verticalOfOrder(row({ skus: [null], slugs: [null] }))).toBe('household');
  });
});

describe('foldVerticalFunnel', () => {
  it('đủ 4 mảng kể cả mảng 0 đơn; đếm đặt, đã thanh toán/xác nhận, giao xong, huỷ/trả, GMV chỉ đơn còn hiệu lực', () => {
    const out = foldVerticalFunnel([
      row({ status: 'DELIVERED', total: 100_000 }),
      row({ status: 'CONFIRMED', paymentStatus: 'PAID', total: 50_000 }),
      row({ status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', total: 70_000 }),
      row({ status: 'CANCELLED', paymentStatus: 'UNPAID', total: 30_000 }),
      row({ skus: ['CDL-RAU1'], slugs: ['rau'], status: 'RETURNED', total: 20_000 }),
    ]);
    expect(out.map((v) => v.vertical)).toEqual([...VERTICALS]);
    const h = out.find((v) => v.vertical === 'household')!;
    expect(h).toMatchObject({ placed: 4, confirmed: 2, delivered: 1, cancelledOrReturned: 1, gmv: 150_000 });
    expect(h.confirmRatePct).toBe(50);
    expect(h.deliverRatePct).toBe(25);
    const f = out.find((v) => v.vertical === 'food')!;
    expect(f).toMatchObject({ placed: 1, confirmed: 0, delivered: 0, cancelledOrReturned: 1, gmv: 0 });
    expect(out.find((v) => v.vertical === 'flower')).toMatchObject({ placed: 0, gmv: 0, confirmRatePct: null, deliverRatePct: null });
  });
  it('rỗng: bốn mảng toàn 0, tỉ lệ null (không chia cho 0)', () => {
    const out = foldVerticalFunnel([]);
    expect(out).toHaveLength(4);
    for (const v of out) expect(v).toMatchObject({ placed: 0, gmv: 0, confirmRatePct: null });
  });
  it('kết quả không mang dữ liệu cá nhân: chỉ số đếm và tiền', () => {
    const keys = Object.keys(foldVerticalFunnel([row()])[0]!).sort();
    expect(keys).toEqual(['cancelledOrReturned', 'confirmRatePct', 'confirmed', 'deliverRatePct', 'delivered', 'gmv', 'placed', 'vertical']);
  });
});
