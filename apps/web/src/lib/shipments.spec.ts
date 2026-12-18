import { describe, expect, it } from 'vitest';
import { fulfillerLabel, zonePartnerBadge } from './shipments';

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
