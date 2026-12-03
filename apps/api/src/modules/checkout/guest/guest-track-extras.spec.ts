import { guestTrackExtras } from './guest-track-extras';

const base = { status: 'CONFIRMED', fulfiller: 'TUBU' };

describe('guestTrackExtras', () => {
  it('đơn Tubu bình thường: được hiện ngày giao dự kiến, chưa có vận đơn', () => {
    expect(guestTrackExtras(base, [{ backorderedQty: 0 }])).toEqual({ etaEligible: true, shippingPartner: null, shippingCode: null });
  });

  it.each([
    ['đơn gian hàng đối tác tự giao', { ...base, fulfiller: 'MERCHANT' }, [{}]],
    ['đơn Tubu xử lý tay (hàng đã ở hãng, chờ tiền)', { status: 'PENDING_PAYMENT', fulfiller: 'TUBU', autoCancelBlockedAt: new Date() }, [{}]],
    ['đơn có món đặt trước', base, [{ backorderedQty: 0 }, { backorderedQty: 2 }]],
  ])('%s: không hứa ngày', (_n, order, items) => {
    expect(guestTrackExtras(order, items).etaEligible).toBe(false);
  });

  it('chờ thanh toán thường (không bị chặn tự huỷ) vẫn được hiện ngày', () => {
    expect(guestTrackExtras({ status: 'PENDING_PAYMENT', fulfiller: 'TUBU', autoCancelBlockedAt: null }, []).etaEligible).toBe(true);
  });

  it('hãng và mã vận đơn chỉ hiện khi đã bàn giao (đang giao, đã giao); cắt khoảng trắng; rỗng thì null', () => {
    const withShip = { shippingPartner: ' GHN ', shippingCode: ' GHN123456 ' };
    expect(guestTrackExtras({ ...base, status: 'SHIPPING', ...withShip }, [])).toMatchObject({ shippingPartner: 'GHN', shippingCode: 'GHN123456' });
    expect(guestTrackExtras({ ...base, status: 'DELIVERED', ...withShip }, [])).toMatchObject({ shippingCode: 'GHN123456' });
    for (const status of ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'CANCELLED', 'RETURNED']) {
      expect(guestTrackExtras({ ...base, status, ...withShip }, [])).toMatchObject({ shippingPartner: null, shippingCode: null });
    }
    expect(guestTrackExtras({ ...base, status: 'SHIPPING', shippingCode: '   ', shippingPartner: null }, [])).toMatchObject({ shippingCode: null, shippingPartner: null });
  });

  it('mã vận đơn quá dài bị cắt ở 64 ký tự', () => {
    expect(guestTrackExtras({ ...base, status: 'SHIPPING', shippingCode: 'x'.repeat(200) }, []).shippingCode).toHaveLength(64);
  });
});
