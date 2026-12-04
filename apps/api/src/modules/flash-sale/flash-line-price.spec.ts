import { FLASH_OWN_SALE_NOTICE, flashLimitMessage, priceFlashLine } from './flash-line-price';
import type { EffectivePrice } from './flash-sale.service';

const offer = (over: Partial<EffectivePrice> = {}): EffectivePrice => ({
  flashPrice: 26_000, itemId: 'fi1', endAt: new Date('2026-11-02T12:00:00Z'), soldCount: 0, quota: 10, ...over,
});

// Chữ khách đọc: "Giờ vàng" hoa chữ G, "Còn n suất" thay "Chỉ còn n suất" (thiết kế §4 Q5, review/extra-critique-2 P1 #7).
describe('flashLimitMessage: chữ khách đọc', () => {
  it('người mua là người tạo đợt', () => {
    expect(flashLimitMessage(offer({ ownSale: true, allowance: 0 }), 1)).toBe(FLASH_OWN_SALE_NOTICE);
    expect(FLASH_OWN_SALE_NOTICE).toBe('Bạn tạo đợt Giờ vàng này nên không mua được giá Giờ vàng.');
  });

  it('hết suất của khách', () => {
    expect(flashLimitMessage(offer({ allowance: 0 }), 2)).toBe('Bạn đã dùng hết suất Giờ vàng của sản phẩm này, sản phẩm đang tính giá thường.');
  });

  it('suất còn lại của cả đợt thấp hơn suất của khách: "Còn n suất Giờ vàng"', () => {
    expect(flashLimitMessage(offer({ allowance: 1, quotaLeft: 1, perUserLeft: 3 }), 3)).toBe(
      'Còn 1 suất Giờ vàng. Giảm số lượng còn 1 để được giá Giờ vàng, hoặc mua 3 sản phẩm với giá thường.',
    );
  });

  it('giới hạn mỗi khách thấp hơn suất còn lại của đợt', () => {
    expect(flashLimitMessage(offer({ allowance: 1, quotaLeft: 5, perUserLeft: 1 }), 2)).toBe(
      'Giá Giờ vàng chỉ áp dụng tối đa 1 sản phẩm cho bạn. Giảm số lượng còn 1 để được giá Giờ vàng, hoặc mua 2 sản phẩm với giá thường.',
    );
  });

  it.each([
    ['ownSale', offer({ ownSale: true, allowance: 0 })],
    ['hết suất', offer({ allowance: 0 })],
    ['quota thấp', offer({ allowance: 1, quotaLeft: 1, perUserLeft: 3 })],
    ['mỗi khách', offer({ allowance: 1, quotaLeft: 5, perUserLeft: 1 })],
  ])('nhánh %s: không có "giờ vàng" viết thường, "Chỉ còn" hay "flash"', (_name, o) => {
    const text = flashLimitMessage(o, 3);
    expect(text).not.toMatch(/giờ vàng|Chỉ còn|flash/);
  });
});

// Giá Giờ vàng không rẻ hơn giá đang bán (Pancake hạ giá sau khi tạo đợt): không còn là ưu đãi, khớp isStillDiscounted. Dòng tính như dòng thường
// (coupon, hạng, combo áp; không trừ suất Giờ vàng).
describe('priceFlashLine: giá Giờ vàng không rẻ hơn giá đang bán', () => {
  it('flashPrice < đang bán: dòng Giờ vàng như trước', () => {
    const o = offer({ flashPrice: 85_000 });
    expect(priceFlashLine(100_000, 2, o)).toEqual({ unitPrice: 85_000, flash: o, flashLimitNotice: null });
  });
  it.each([79_000, 85_000])('đang bán %s <= giá Giờ vàng 85.000: flash = null, đơn giá = đang bán, không ghi chú', (standing) => {
    expect(priceFlashLine(standing, 1, offer({ flashPrice: 85_000, allowance: 5 }))).toEqual({ unitPrice: standing, flash: null, flashLimitNotice: null });
  });
  it('flashPrice bằng giá đang bán: flash = null', () => {
    expect(priceFlashLine(85_000, 1, offer({ flashPrice: 85_000 })).flash).toBeNull();
  });
  it('vượt suất mà giá Giờ vàng đã không rẻ hơn: không có ưu đãi để mất nên KHÔNG ghi chú "tính giá thường"', () => {
    const r = priceFlashLine(79_000, 9, offer({ flashPrice: 85_000, allowance: 1 }));
    expect(r).toEqual({ unitPrice: 79_000, flash: null, flashLimitNotice: null });
  });
  it('vượt suất khi vẫn còn ưu đãi: cả dòng giá thường kèm ghi chú như trước', () => {
    const r = priceFlashLine(100_000, 9, offer({ flashPrice: 85_000, allowance: 1 }));
    expect(r.flash).toBeNull();
    expect(r.unitPrice).toBe(100_000);
    expect(r.flashLimitNotice).not.toBeNull();
  });
  it('không có offer: giá đang bán', () => {
    expect(priceFlashLine(100_000, 1, undefined)).toEqual({ unitPrice: 100_000, flash: null, flashLimitNotice: null });
  });
});
