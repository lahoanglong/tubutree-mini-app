import { describe, expect, it } from 'vitest';
import { foodGroupNote, fulfillerLabel, shipmentsNote, zonePartnerBadge } from './shipments';

describe('fulfillerLabel', () => {
  it('nơi giao và lý do không giao được (R2-MERCHANT-3/13)', () => {
    expect(fulfillerLabel({ kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' })).toBe('Tubu Tree giao');
    expect(fulfillerLabel({ kind: 'MERCHANT', storefrontId: 's', name: 'Gốm An' })).toBe('Gốm An giao');
    expect(fulfillerLabel({ kind: 'UNAVAILABLE', storefrontId: null, name: 'Gốm An', reason: 'STORE_PAUSED' })).toBe('Gốm An đang tạm nghỉ, chưa nhận đơn');
    expect(fulfillerLabel({ kind: 'UNAVAILABLE', storefrontId: null, name: 'Gốm An', reason: 'STORE_CLOSED' })).toBe('Gốm An đã ngừng bán');
    expect(fulfillerLabel({ kind: 'UNAVAILABLE', storefrontId: null, name: '' })).toBe('Không giao được');
  });
});

describe('nhãn đối tác của hai khu hàng tươi ở nhóm giỏ và thanh toán', () => {
  it('Chợ Deli và La Vie Est Belle hiện đúng chữ "Giao bởi …" (không phân biệt dấu, hoa thường)', () => {
    for (const name of ['Chợ Deli', 'chodeli', 'CHO DELI', ' Chợ  Deli ']) expect(zonePartnerBadge(name)).toBe('Giao bởi Chợ Deli');
    for (const name of ['La Vie Est Belle', 'la vie est belle', 'La Vie Est Belle - Flower & Gift']) expect(zonePartnerBadge(name)).toBe('Giao bởi La Vie Est Belle - Flower & Gift');
  });

  it('gian hàng khác, tên rỗng hoặc tên chỉ chứa chữ gần giống không có nhãn khu', () => {
    for (const name of ['Gốm An', '', 'Chợ Deli Plus', 'Cho Delicious', 'La Vie']) expect(zonePartnerBadge(name)).toBeNull();
  });

  it('nhóm của hai khu dùng nhãn khu; gian hàng thường giữ "<tên> giao"; Tubu giữ nguyên', () => {
    expect(fulfillerLabel({ kind: 'MERCHANT', storefrontId: 's1', name: 'Chợ Deli' })).toBe('Giao bởi Chợ Deli');
    expect(fulfillerLabel({ kind: 'MERCHANT', storefrontId: 's2', name: 'La Vie Est Belle' })).toBe('Giao bởi La Vie Est Belle - Flower & Gift');
    expect(fulfillerLabel({ kind: 'MERCHANT', storefrontId: 's3', name: 'Gốm An' })).toBe('Gốm An giao');
    expect(fulfillerLabel({ kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' })).toBe('Tubu Tree giao');
  });

  it('gian hàng của khu tạm nghỉ vẫn nói rõ tạm nghỉ (không đổi sang nhãn giao)', () => {
    expect(fulfillerLabel({ kind: 'UNAVAILABLE', storefrontId: null, name: 'Chợ Deli', reason: 'STORE_PAUSED' })).toBe('Chợ Deli đang tạm nghỉ, chưa nhận đơn');
  });
});

// R5-CHECKOUT-4: giỏ chỉ một kiện của gian hàng đối tác từng hiện "Hàng do 1 nơi giao nên sẽ thành 1 đơn riêng, mỗi đơn…".
describe('shipmentsNote', () => {
  const tubu = { fulfiller: { kind: 'TUBU' as const, storefrontId: null, name: 'Tubu Tree' } };
  const shop = { fulfiller: { kind: 'MERCHANT' as const, storefrontId: 'sf1', name: 'Shop Tự Giao Mộc' } };
  const shop2 = { fulfiller: { kind: 'MERCHANT' as const, storefrontId: 'sf2', name: 'Mật ong Linh' } };

  it('nhiều nơi giao → nói rõ thành mấy đơn riêng', () => {
    expect(shipmentsNote([tubu, shop])).toBe('Hàng do 2 nơi giao nên sẽ thành 2 đơn riêng, mỗi đơn có phí giao và mã đơn riêng.');
    expect(shipmentsNote([tubu, shop, shop2])).toBe('Hàng do 3 nơi giao nên sẽ thành 3 đơn riêng, mỗi đơn có phí giao và mã đơn riêng.');
  });

  it('một kiện của gian hàng đối tác → nói gian hàng nào giao, không nói tách đơn', () => {
    expect(shipmentsNote([shop])).toBe('Đơn này do Shop Tự Giao Mộc giao, phí giao theo gian hàng.');
  });

  it('một kiện Tubu hoặc chưa có báo giá → không có câu nào', () => {
    expect(shipmentsNote([tubu])).toBeNull();
    expect(shipmentsNote([])).toBeNull();
  });
});

describe('foodGroupNote', () => {
  it('giỏ có từ 2 nhóm nơi giao: nhóm Chợ Deli có hai câu, giao riêng + bảo quản lạnh', () => {
    const n = foodGroupNote({ kind: 'MERCHANT', name: 'Chợ Deli' } as never, 2);
    expect(n).toHaveLength(2);
    expect(n?.[0]).toMatch(/riêng/);
    expect(n?.[1]).toMatch(/tủ/);
  });
  it('giỏ chỉ có một nhóm (chỉ hàng Chợ Deli): không nói "giao riêng", chỉ nhắc bảo quản lạnh', () => {
    const n = foodGroupNote({ kind: 'MERCHANT', name: 'Chợ Deli' } as never, 1);
    expect(n).toHaveLength(1);
    expect(n?.[0]).toMatch(/tủ/);
    expect(n?.join(' ')).not.toMatch(/riêng/);
  });
  it('gian hàng khác và Tubu: null', () => {
    expect(foodGroupNote({ kind: 'MERCHANT', name: 'Fuwa3e' } as never, 2)).toBeNull();
    expect(foodGroupNote({ kind: 'TUBU' } as never, 2)).toBeNull();
  });
});
