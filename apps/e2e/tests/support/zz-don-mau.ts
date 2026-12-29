// Tạm trên nhánh chore, không gộp: đơn mẫu mang tên món thật để chụp thẻ đơn trước và sau.
import { makeOrder, type MockApi } from './mock-api';
import { swatch } from './tour-world';

type Dong = [name: string, variation: string, quantity: number, price: number];

const donMau = (code: string, status: 'SHIPPING' | 'DELIVERED' | 'CONFIRMED', dong: Dong[]) => {
  const items = dong.map(([productName, variationName, quantity, unitPrice], i) => ({
    id: `${code}-${i}`, variationId: `${code}-v${i}`, productName, productSlug: null, variationName, unitPrice, quantity, total: unitPrice * quantity,
    backorderedQty: 0, thumbnail: swatch('Tubu', 120 + i * 40), stock: 10, available: true, currentPrice: unitPrice,
  }));
  const total = items.reduce((s, it) => s + it.total, 0);
  return { ...makeOrder({ code, status }), items, subtotal: total, shippingFee: 0, total } as never;
};

export const DON: never[] = [
  donMau('TUBU2026122900011', 'SHIPPING', [
    ['Bọt rửa bình sữa cho bé Pineboo 500ml', '', 2, 148000],
    ['Dầu Xả Thảo Dược VISANTE Chiết Xuất Sâm Dưỡng Tóc Mềm Mượt', 'SUÔN MƯỢT BỒNG BỀNH - 100ml', 1, 189000],
    ['Nước giặt cho bé Pineboo 2,1L', '', 1, 285000],
    ['Khăn tre lau bếp', '', 3, 45000],
  ]),
  donMau('TUBU2026122900012', 'DELIVERED', [
    ['Nước rửa chén bồ hòn', 'Chai 500ml', 1, 89000],
    ['Cà Phê Sữa Dừa Hòa Tan KAFEDUA Le Plateau Thơm Béo 16g x 10 Gói', '', 2, 99000],
  ]),
  donMau('TUBU2026122900013', 'CONFIRMED', [['Xịt tràm cho bé Pineboo 150ml', '', 1, 1185000]]),
];

export function mockDon(api: MockApi): void {
  api.get('/orders', { data: DON, meta: { page: 1, limit: 20, total: DON.length } } as never);
}
