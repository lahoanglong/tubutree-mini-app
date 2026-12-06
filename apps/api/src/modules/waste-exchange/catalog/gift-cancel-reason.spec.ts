import type { WasteGiftRedemption } from '@prisma/client';
import { toGiftRedemptionDTO } from '../../loyalty/loyalty.service';
import { GIFT_CANCEL_CUSTOMER_TEXT, GIFT_EXPIRED_CANCEL_REASON } from './gift-cancel-text';

const ADMIN_REASON = 'Nguyễn A ăn gian 0900123456, nghi đổi quà bằng tài khoản ảo';

const row = (over: Partial<WasteGiftRedemption> = {}): WasteGiftRedemption =>
  ({
    id: 'r1',
    giftId: 'g1',
    giftKind: 'ITEM',
    giftName: 'Túi vải',
    pointsCost: 500,
    status: 'CANCELLED',
    code: null,
    claimExpiresAt: null,
    fulfilledAt: null,
    cancelledAt: new Date('2026-12-01T03:00:00Z'),
    cancelledByUserId: 'admin1',
    cancelReason: ADMIN_REASON,
    refundedPoints: 500,
    createdAt: new Date('2026-11-30T03:00:00Z'),
    ...over,
  }) as unknown as WasteGiftRedemption;

const extra = { claimPoint: null, couponCode: null };

describe('toGiftRedemptionDTO: lý do huỷ của admin không lộ cho khách (P-T-402)', () => {
  it('huỷ tay bởi admin: DTO khách chỉ có chữ dựng sẵn, không có lý do gõ tay hay SĐT trong lý do', () => {
    const dto = toGiftRedemptionDTO(row(), extra);
    expect(dto.cancelReason).toBe(GIFT_CANCEL_CUSTOMER_TEXT);
    const json = JSON.stringify(dto);
    expect(json).not.toContain('ăn gian');
    expect(json).not.toContain('0900123456');
    expect(json).not.toContain('tài khoản ảo');
  });

  it('hết hạn nhận (hệ thống huỷ, không có người huỷ): giữ chữ cố định "Quá hạn nhận"', () => {
    const dto = toGiftRedemptionDTO(row({ cancelledByUserId: null, cancelReason: GIFT_EXPIRED_CANCEL_REASON }), extra);
    expect(dto.cancelReason).toBe(GIFT_EXPIRED_CANCEL_REASON);
  });

  it('chưa huỷ: cancelReason null', () => {
    const dto = toGiftRedemptionDTO(row({ status: 'READY', cancelledAt: null, cancelledByUserId: null, cancelReason: null, refundedPoints: null }), extra);
    expect(dto.cancelReason).toBeNull();
  });

  it('huỷ nhưng không ghi lý do: vẫn null (client hiện "không rõ lý do")', () => {
    expect(toGiftRedemptionDTO(row({ cancelReason: null }), extra).cancelReason).toBeNull();
  });

  it('DTO cho nhân viên (staffView): giữ nguyên lý do để quầy/admin đọc', () => {
    const dto = toGiftRedemptionDTO(row(), { ...extra, staffView: true });
    expect(dto.cancelReason).toBe(ADMIN_REASON);
  });
});
