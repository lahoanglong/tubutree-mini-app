import { BadRequestException } from '@nestjs/common';
import { ZONE_HCM_ONLY_CODE } from '@tubutree/shared-types';
import { OrderCustomerEditService } from './order-customer-edit.service';
import { ORDER_CUSTOMER_SELF_EDIT_KEY } from './order-customer-edit';

const HCM = '84_VN79';
// Phường mã tỉnh 79 nhưng thuộc Bình Dương cũ: nằm trong danh sách loại (theo mã), tên canonical của danh mục là "Thủ Dầu Một".
const EXCLUDED_WARD = '84_VN7926740';
const OK_WARD = '84_VN7926743';

const order = {
  id: 'o1', code: 'TT1', userId: 'u1', type: 'RETAIL', status: 'CONFIRMED', fulfiller: 'TUBU', placedForCustomer: false, guestTokenHash: null,
  hasRecyclingPickup: false, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: null, autoCancelBlockedAt: null, shippingCode: null,
  shippingPartner: null, shippedAt: null, pancakeOrderId: null, pancakePushStatus: null, pancakePushClaimedAt: null, note: null, notifyRecipientZalo: false, source: null,
  shippingAddress: { recipient: 'An', phone: '0900000000', province: 'TP. Hồ Chí Minh', district: '', ward: 'Bến Nghé', street: '1 Lê Lợi', provinceCode: HCM, districtCode: '', wardCode: OK_WARD },
};

function setup(wardNames: Record<string, string>, excluded: string[] = [EXCLUDED_WARD]) {
  const config = {
    get: jest.fn(async (key: string, fallback?: unknown) => {
      if (key === ORDER_CUSTOMER_SELF_EDIT_KEY) return true;
      if (key === 'zones.hcm_excluded_wards') return excluded;
      if (key === 'food.chodeli_storefront_id') return '';
      return fallback;
    }),
  };
  const prisma = {
    order: { findUnique: jest.fn(async () => order) },
    orderStatusHistory: { findMany: jest.fn(async () => []) },
    orderItem: { findMany: jest.fn(async () => [{ variationId: 'v1' }]) },
    variation: { findMany: jest.fn(async () => [{ sku: 'LVEB-ROSE', product: { brand: 'La Vie Est Belle', storefrontId: 'sf', storefront: { slug: 'la-vie-est-belle' } } }]) },
    $transaction: jest.fn(),
  };
  const geo = { wardName: jest.fn(async (_p: string, w: string) => wardNames[w] ?? null), checkWard: jest.fn(async () => 'valid') };
  const svc = new OrderCustomerEditService(prisma as never, config as never, geo as never);
  return { svc, prisma };
}

const input = (wardCode: string, ward: string) => ({ address: { recipient: 'An', phone: '0900000000', provinceCode: HCM, districtCode: '', wardCode, ward, street: '2 Hai Bà Trưng' } });

describe('Khách sửa địa chỉ đơn có hàng Hoa/Thực phẩm: luật Chỉ giao TP.HCM xét trên địa chỉ ĐÃ chuẩn hoá (mã phường), không tin chữ khách gửi', () => {
  it('gửi MÃ phường bị loại kèm TÊN phường hợp lệ ("Bến Nghé"): bị chặn (tên canonical lấy từ mã phường)', async () => {
    const { svc, prisma } = setup({ [EXCLUDED_WARD]: 'Thủ Dầu Một', [OK_WARD]: 'Bến Nghé' });
    await expect(svc.editForOwner('u1', 'TT1', input(EXCLUDED_WARD, 'Bến Nghé'))).rejects.toMatchObject({ response: { code: ZONE_HCM_ONLY_CODE } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('danh sách loại ghi theo TÊN phường: gửi mã phường đó kèm tên phường khác ("Bến Nghé") vẫn bị chặn nhờ tên chuẩn lấy từ danh mục theo mã', async () => {
    const { svc, prisma } = setup({ [EXCLUDED_WARD]: 'Thủ Dầu Một' }, ['Thủ Dầu Một']);
    await expect(svc.editForOwner('u1', 'TT1', input(EXCLUDED_WARD, 'Bến Nghé'))).rejects.toMatchObject({ response: { code: ZONE_HCM_ONLY_CODE } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('mã phường bị loại: bị chặn kể cả khi danh mục địa giới không trả được tên (chỉ mã)', async () => {
    const { svc } = setup({});
    await expect(svc.editForOwner('u1', 'TT1', input(EXCLUDED_WARD, 'Bến Nghé'))).rejects.toBeInstanceOf(BadRequestException);
  });
  it('phường hợp lệ của TP.HCM: qua bước kiểm vùng giao (đi tiếp tới giao dịch)', async () => {
    const { svc, prisma } = setup({ [OK_WARD]: 'Bến Nghé', '84_VN7926744': 'Bến Thành' });
    prisma.$transaction.mockRejectedValue(new Error('tới giao dịch'));
    await expect(svc.editForOwner('u1', 'TT1', input('84_VN7926744', 'Bến Thành'))).rejects.toThrow('tới giao dịch');
  });
});
