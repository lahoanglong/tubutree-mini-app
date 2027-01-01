import { describe, expect, it } from 'vitest';
import { cartShipToView, defaultShipAddress, shipToAreaLabel } from './cart-ship-to';

describe('dòng "Giao tới …" của giỏ (tubu-w75-03)', () => {
  it('nhãn chỉ gồm phường và tỉnh, bỏ phần trống', () => {
    expect(shipToAreaLabel({ ward: 'Phường Bến Nghé', province: 'Thành phố Hồ Chí Minh' })).toBe('Phường Bến Nghé, Thành phố Hồ Chí Minh');
    expect(shipToAreaLabel({ ward: '  ', province: 'Tỉnh Lâm Đồng' })).toBe('Tỉnh Lâm Đồng');
    expect(shipToAreaLabel({ ward: null, province: undefined })).toBeNull();
    expect(shipToAreaLabel(null)).toBeNull();
  });

  it('địa chỉ lưu tên tỉnh trước sáp nhập 2025 thì hiện tên tỉnh hiện nay', () => {
    expect(shipToAreaLabel({ ward: 'Phường Long Châu', province: 'Bến Tre' })).toBe('Phường Long Châu, Vĩnh Long');
    expect(shipToAreaLabel({ province: 'Tỉnh Bình Dương' })).toBe('Hồ Chí Minh');
  });

  it('có địa chỉ: "Giao tới …" kèm tên đọc nói rõ chạm để đổi', () => {
    expect(cartShipToView({ pending: false, area: { ward: 'Phường Bến Nghé', province: 'Thành phố Hồ Chí Minh' } })).toEqual({
      state: 'known',
      text: 'Giao tới Phường Bến Nghé, Thành phố Hồ Chí Minh',
      aria: 'Giao tới Phường Bến Nghé, Thành phố Hồ Chí Minh. Đổi địa chỉ giao hàng',
    });
  });

  it('đang hỏi mà chưa có gì để hiện: khung chờ; đang hỏi lại mà đã có địa chỉ cũ: giữ địa chỉ cũ', () => {
    expect(cartShipToView({ pending: true, area: null })).toEqual({ state: 'loading' });
    expect(cartShipToView({ pending: true, area: { province: 'Tỉnh Lâm Đồng' } }).state).toBe('known');
  });

  it('hỏi xong không có địa chỉ (hay lỗi): mời chọn địa chỉ', () => {
    expect(cartShipToView({ pending: false, area: null })).toEqual({ state: 'pick', text: 'Chọn địa chỉ giao hàng', aria: 'Chọn địa chỉ giao hàng' });
  });

  it('địa chỉ thanh toán chọn sẵn: mặc định, không có thì địa chỉ đầu sổ', () => {
    expect(defaultShipAddress([{ id: 'a' }, { id: 'b', isDefault: true }])?.id).toBe('b');
    expect(defaultShipAddress([{ id: 'a', isDefault: false }, { id: 'b' }])?.id).toBe('a');
    expect(defaultShipAddress([])).toBeNull();
    expect(defaultShipAddress(undefined)).toBeNull();
    expect(defaultShipAddress({} as unknown as { id: string; isDefault?: boolean }[])).toBeNull();
  });

  it('khách vừa chọn địa chỉ khác ở Thanh toán rồi quay về giỏ: theo bản nháp (còn trong sổ), không thì mặc định', () => {
    const list = [{ id: 'a', isDefault: true }, { id: 'b' }];
    expect(defaultShipAddress(list, 'b')?.id).toBe('b');
    expect(defaultShipAddress(list, 'gone')?.id).toBe('a');
    expect(defaultShipAddress(list, null)?.id).toBe('a');
  });
});
