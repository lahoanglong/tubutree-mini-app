import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ConsignmentExcluded, ConsignmentExcludedLine, SettlementLine } from '@/lib/merchant-client';
import { ConsignmentExcludedList, SettlementTable } from './settlement-table';

/** Danh sách hàng chưa vào đối soát: tên phân loại hỏng từ sàn không được hiện ra chữ rác hay cặp ngoặc rỗng. */
const line = (variationName: string | null): ConsignmentExcludedLine => ({
  orderId: 'o1',
  orderCode: 'TUBU-1',
  orderItemId: 'i1',
  productName: 'Trà Shan',
  variationName,
  quantity: 2,
  goodsAmount: 100_000,
  createdAt: '2026-11-01T00:00:00.000Z',
  deliveredAt: null,
  reason: 'BEFORE_SETTLE_FROM',
} as ConsignmentExcludedLine);

const html = (variationName: string | null): string => {
  const data = { total: 1, lines: [line(variationName)] } as unknown as ConsignmentExcluded;
  return renderToStaticMarkup(<ConsignmentExcludedList data={data} />);
};

describe('ConsignmentExcludedList: nhãn phân loại', () => {
  it('tên thật hiện trong ngoặc sau tên sản phẩm', () => {
    expect(html('500ml')).toContain('Trà Shan (500ml)');
  });

  it('trùng tên món thì không ghi lại, ở cả danh sách chưa đối soát lẫn bảng khoản', () => {
    expect(html('trà  shan')).not.toContain('(trà');
    const row = { orderId: 'o1', orderCode: 'TUBU-1', kind: 'SALE', refKey: 'ITEM:i1', orderItemId: 'i1', item: { productName: 'Trà Shan', variationName: 'trà shan', quantity: 2 }, goodsAmount: 100_000, shippingFee: 0, commissionAmount: 0, codCollected: 0, netAmount: 100_000, deliveredAt: null } as unknown as SettlementLine;
    const out = renderToStaticMarkup(<SettlementTable lines={[row]} label="x" dateHeader="Ngày" dateOf={(l) => l.deliveredAt} />);
    expect(out).toContain('Trà Shan');
    expect(out).not.toContain('(trà');
  });

  it('"[object Object]" và tên trống không để lại chữ rác hay ngoặc rỗng', () => {
    for (const bad of ['[object Object]', '   ', null]) {
      const out = html(bad);
      expect(out, String(bad)).not.toContain('object Object');
      expect(out, String(bad)).not.toContain('()');
      expect(out, String(bad)).not.toMatch(/\(\s+\)/);
      expect(out, String(bad)).toContain('Trà Shan');
    }
  });
});
