import { describe, expect, it } from 'vitest';
import { BRAND_ORIGINS, pdpOriginLink } from './brand-origins';
import { ctvRateLine } from './commerce/affiliate-share';
import { subscriptionTermsLine } from './commerce/subscription-terms';
import { notificationDirectOrder } from './notification-route';
import { refillLandingCompactLine, refillLandingIntro, refillLandingRows } from './refill/refill-landing';
import { wasteIntroCopy, wasteStepStrip } from './waste-copy';

const bottle = (id: string, sizeLabel: string, price: number) => ({ productId: id, slug: id, name: `Nước rửa chén Fuwa3e ${sizeLabel}`, thumbnail: 'chai.png', price, compareAt: null, sizeLabel, inStock: true });
const refill = { productId: 'p-r', slug: 'refill', name: 'Refill Nước rửa chén Fuwa3e 10L', thumbnail: 'can.png', variationId: 'v-r', price: 890_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true };

describe('góp ý người thử 29/12', () => {
  const pairOf = (id: string, size: string, price: number, inStock = true) => ({ bottle: { ...bottle(id, size, price), inStock }, refill, savingPct: null });

  it('hàng gọn Refill: một câu ngắn so với cỡ chai lớn nhất đang bán, ảnh gói, câu đầu trang cùng số', () => {
    const rows = refillLandingRows({ enabled: true, pairs: [pairOf('a', '500ml', 68_000), pairOf('b', '3,8L', 385_000), pairOf('c', '5L', 400_000, false)] });
    expect(refillLandingCompactLine(rows[0]!)).toEqual({ title: 'Refill Nước rửa chén Fuwa3e 10L', saving: 'Rẻ hơn 12% so với chai 3,8L', thumbnail: 'can.png' });
    expect(refillLandingIntro(rows, true)).toContain('tới 12%');
    expect(refillLandingIntro(rows)).toContain('tới 34%');
  });

  it('hàng gọn Refill: cỡ lớn nhất không rẻ hơn thì ẩn câu, không lấy chai nhỏ thay', () => {
    const rows = refillLandingRows({ enabled: true, pairs: [pairOf('a', '500ml', 68_000), pairOf('c', '5L', 400_000)] });
    expect(refillLandingCompactLine(rows[0]!).saving).toBeNull();
    expect(refillLandingIntro(rows, true)).not.toContain('tới');
  });

  it('thông báo đơn: tin hết hạn thanh toán, hoàn hàng, thiếu tiền vẫn mở chi tiết để đọc nội dung', () => {
    for (const code of ['ORDER_PAYMENT_EXPIRED', 'ORDER_RETURNING', 'ORDER_UNDERPAID']) {
      expect(notificationDirectOrder(code, { order_code: 'TB1' }), code).toBeNull();
    }
  });

  it('bản đồ thương hiệu ghi tên tỉnh ngắn để nhãn không tràn', () => {
    expect(BRAND_ORIGINS.filter((o) => ['bhnong', 'cobote', 'sokfram'].includes(o.id)).map((o) => o.province)).toEqual(['Đà Nẵng', 'Vĩnh Long', 'Vĩnh Long']);
  });

  it('đặt định kỳ: chu kỳ và cách dừng nói trước khi đăng nhập', () => {
    expect(subscriptionTermsLine()).toBe('Giao mỗi 4, 6, 8 hoặc 10 tuần. Tạm dừng hoặc huỷ lúc nào cũng được.');
  });

  it('đổi rác: cờ thu kèm đơn mở thì các bước cũng nói gửi kèm đơn, như phần hỏi đáp', () => {
    const flags = { dropoff: true, mailin: false, pickup: true };
    expect(wasteIntroCopy(flags).steps[1]).toBe('Mang tới điểm nhận hoặc gửi kèm đơn Tubu');
    expect(wasteStepStrip(flags)[1].label).toBe('Mang tới điểm hoặc kèm đơn');
    expect(wasteIntroCopy({ dropoff: true, mailin: false, pickup: false }).steps[1]).toBe('Mang tới điểm nhận');
  });

  it('cộng tác viên: số hoa hồng lấy từ cấu hình, không có thì không nêu', () => {
    expect(ctvRateLine(8)).toBe('Hoa hồng mặc định 8% tiền hàng Tubu; một số món có mức riêng.');
    expect(ctvRateLine(0)).toBeNull();
    expect(ctvRateLine(undefined)).toBeNull();
  });

  it('thông báo đơn: chạm là vào đơn, kể cả tin đã huỷ; mời đánh giá, cảnh báo vận hành giữ như cũ', () => {
    const data = { order_code: 'TB1' };
    expect(notificationDirectOrder('ORDER_SHIPPING', data)).toBe('/order/TB1');
    expect(notificationDirectOrder('ORDER_CONFIRMED', { orderCode: 'TB1' })).toBe('/order/TB1');
    expect(notificationDirectOrder('ORDER_CANCELLED', data)).toBe('/order/TB1');
    // Danh sách vẽ thẻ thay thân tin: đi thẳng thì số tiền và nơi hoàn không còn chỗ nào đọc.
    expect(notificationDirectOrder('ORDER_CANCELLED', data, true)).toBeNull();
    expect(notificationDirectOrder('ORDER_SHIPPING', data, true)).toBe('/order/TB1');
    expect(notificationDirectOrder('ORDER_DELIVERED_REVIEW', data)).toBeNull();
    expect(notificationDirectOrder('OPS_ORDER_NEW', data)).toBeNull();
    expect(notificationDirectOrder('ORDER_SHIPPING', {})).toBeNull();
  });

  it('câu chuyện thương hiệu: tỉnh mới, ghi kèm tên cũ', () => {
    expect(pdpOriginLink('BH.Nong')?.label).toBe('Đà Nẵng (Quảng Nam cũ)');
    expect(pdpOriginLink('Cobote')?.label).toBe('Vĩnh Long (Bến Tre cũ)');
    expect(pdpOriginLink('Sokfarm')?.label).toBe('Vĩnh Long (Trà Vinh cũ)');
  });
});
