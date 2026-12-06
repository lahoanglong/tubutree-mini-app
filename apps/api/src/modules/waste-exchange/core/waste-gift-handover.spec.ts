import { canHandOverWarehouseGift } from './waste-gift-handover';

describe('canHandOverWarehouseGift', () => {
  it('ADMIN luôn được', () => {
    expect(canHandOverWarehouseGift({ role: 'ADMIN', staffPermissions: [] })).toBe(true);
  });
  it('STAFF chỉ khi có nhóm KHO', () => {
    expect(canHandOverWarehouseGift({ role: 'STAFF', staffPermissions: ['KHO'] })).toBe(true);
    expect(canHandOverWarehouseGift({ role: 'STAFF', staffPermissions: ['KHO', 'CSKH'] })).toBe(true);
    expect(canHandOverWarehouseGift({ role: 'STAFF', staffPermissions: [] })).toBe(false);
    expect(canHandOverWarehouseGift({ role: 'STAFF', staffPermissions: ['MARKETING'] })).toBe(false);
    expect(canHandOverWarehouseGift({ role: 'STAFF', staffPermissions: null })).toBe(false);
    expect(canHandOverWarehouseGift({ role: 'STAFF' })).toBe(false);
  });
  it('khách, người lạ, không có người dùng: không', () => {
    expect(canHandOverWarehouseGift({ role: 'CUSTOMER', staffPermissions: ['KHO'] })).toBe(false);
    expect(canHandOverWarehouseGift(null)).toBe(false);
    expect(canHandOverWarehouseGift(undefined)).toBe(false);
  });
});
