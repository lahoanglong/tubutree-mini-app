import { describe, expect, it } from 'vitest';
import { compactAddressView } from './commerce/checkout-display';
import { orderEditProvinceLine, orderEditRefusalText } from './order-edit-copy';
import { displayProvinceName } from './province-display';

const SAVED = { recipient: 'Lan', phone: '0901234567', street: '12 Lê Lợi', ward: 'Phường Phú Hội', district: '', province: 'Thừa Thiên Huế' };

describe('chữ "Huế" ở dòng địa chỉ đã lưu', () => {
  it('mọi cách ghi tên cũ hiện "Huế", tỉnh khác giữ nguyên', () => {
    for (const old of ['Thừa Thiên Huế', 'Tỉnh Thừa Thiên Huế', 'Thừa Thiên - Huế', 'THỪA THIÊN HUẾ', 'Thua Thien Hue', 'Thừa Thiên Huế'.normalize('NFD')]) {
      expect(displayProvinceName(old), old).toBe('Huế');
    }
    expect(displayProvinceName('Tỉnh Quảng Trị')).toBe('Tỉnh Quảng Trị');
  });

  it('thanh toán và đổi đơn hiện "Huế"; địa chỉ đã lưu (gửi đi) không bị sửa', () => {
    const saved = { ...SAVED };
    expect(compactAddressView(saved).line).toBe('12 Lê Lợi, Phường Phú Hội, Huế');
    expect(saved.province).toBe('Thừa Thiên Huế');
    expect(orderEditProvinceLine(saved.province)).toBe('Tỉnh/thành: Huế (không đổi được)');
    expect(orderEditRefusalText('PROVINCE_CHANGED', saved.province)).toContain('trong Huế.');
  });
});
