import { describe, expect, it } from 'vitest';
import {
  SUBSCRIPTION_SELF_SERVE_COPY,
  SUBSCRIPTION_SELF_SERVE_MAX,
  canActOnCycle,
  dayKeyText,
  isRescheduleDateAllowed,
  nextTierText,
  programCostText,
  programCtaText,
  programCycleQuote,
  programGroupNote,
  programSheetLines,
  programStageText,
  rescheduleOptions,
  rescheduleRange,
  runNowConfirmBody,
  runNowDoneText,
  runNowNextDay,
  selfServeCopy,
  skipDoneText,
  type SubscriptionSelfServeCopyKey,
} from './subscription-self-serve';
import { FORBIDDEN_TERMS } from './shop-copy';

/** 23h40 ngày 20/10/2026 giờ VN (16:40 UTC): ngày VN khác ngày UTC chỉ khi qua 17h UTC, chọn giờ sát nửa đêm VN để bắt lệch múi giờ. */
const NOW = new Date('2026-10-20T16:40:00.000Z');

describe('chữ tự phục vụ gói định kỳ', () => {
  it('trần độ dài sau khi điền giá trị xấu nhất', () => {
    const vars = {
      date: '30/12/2026',
      code: 'TUBUSUB0123456789',
      n: 99,
      pct: 99,
      max: 90,
      name: 'x',
      goods: '9.999.999đ',
      fee: '9.999.999đ',
      cost: programCostText(9_999_999, 9_999_999),
      points: '999.999',
      w: 8,
    };
    for (const key of Object.keys(SUBSCRIPTION_SELF_SERVE_COPY) as SubscriptionSelfServeCopyKey[]) {
      const max = SUBSCRIPTION_SELF_SERVE_MAX[key];
      if (max !== null) expect(selfServeCopy(key, vars).length, key).toBeLessThanOrEqual(max);
    }
  });

  it('không câu nào dính thuật ngữ cấm', () => {
    for (const text of Object.values(SUBSCRIPTION_SELF_SERVE_COPY)) {
      for (const t of FORBIDDEN_TERMS)
        expect(text, `"${text}" → "${t.use}"`).not.toMatch(t.pattern);
    }
  });
});

describe('tiền một kỳ gói chương trình đối tác (U1)', () => {
  const store = { shippingFee: 30_000, freeShipFrom: 300_000 };

  it('cùng công thức đơn kỳ máy chủ: 35.000đ giảm 5% = 33.250đ, phí giao gian hàng', () => {
    expect(
      programCycleQuote({ unitPrice: 35_000, quantity: 1, pct: 0.05, shipping: store }),
    ).toEqual({ goods: 33_250, fee: 30_000 });
    expect(programCostText(33_250, 30_000)).toBe('33.250đ + 30.000đ phí giao');
  });

  it('tiền hàng TRƯỚC giảm đạt ngưỡng thì miễn phí giao; gian hàng không có ngưỡng thì luôn tính phí', () => {
    expect(
      programCycleQuote({ unitPrice: 30_000, quantity: 10, pct: 0.05, shipping: store }),
    ).toEqual({ goods: 285_000, fee: 0 });
    expect(programCostText(285_000, 0)).toBe('285.000đ, miễn phí giao');
    expect(
      programCycleQuote({
        unitPrice: 30_000,
        quantity: 10,
        pct: 0.05,
        shipping: { shippingFee: 25_000, freeShipFrom: null },
      })?.fee,
    ).toBe(25_000);
  });

  it('thiếu phí giao (không phải hàng gian hàng tự giao) thì null, không đoán số', () => {
    expect(
      programCycleQuote({ unitPrice: 35_000, quantity: 1, pct: 0.05, shipping: null }),
    ).toBeNull();
    expect(
      programCycleQuote({
        unitPrice: 35_000,
        quantity: 1,
        pct: 0.05,
        shipping: { shippingFee: null, freeShipFrom: null },
      }),
    ).toBeNull();
  });

  it('câu gộp đơn: hoa nói thêm khung giờ và lời chúc', () => {
    expect(programGroupNote('food')).toContain('chỉ tính phí giao một lần');
    expect(programGroupNote('flower')).toContain('khung giờ, lời chúc');
  });
});

describe('gói chương trình: đơn 1 nguyên giá + Điểm Xanh, từ đơn 2 giảm (chủ chốt 18/12 20:53)', () => {
  const store = { shippingFee: 20_000, freeShipFrom: 300_000 };

  it('phiếu giao mỗi tuần: đơn đầu nguyên giá + phí giao, tặng 5% Điểm Xanh; từ đơn 2 giảm 5%', () => {
    expect(
      programSheetLines({ unitPrice: 100_000, quantity: 2, pct: 0.05, weeks: 1, shipping: store, welcome: true }),
    ).toEqual({
      first: 'Đơn đầu: 200.000đ + 20.000đ phí giao · tặng 10.000 Điểm Xanh',
      next: 'Từ đơn 2: 190.000đ + 20.000đ phí giao, giảm 5%',
    });
  });

  it('giao mỗi tháng tặng 8%; tiền hàng đạt ngưỡng thì miễn phí giao; thiếu phí giao thì không hiện số', () => {
    const monthly = programSheetLines({ unitPrice: 100_000, quantity: 3, pct: 0.04, weeks: 4, shipping: store, welcome: true });
    expect(monthly?.first).toBe('Đơn đầu: 300.000đ, miễn phí giao · tặng 24.000 Điểm Xanh');
    expect(monthly?.next).toBe('Từ đơn 2: 288.000đ, miễn phí giao, giảm 4%');
    expect(
      programSheetLines({ unitPrice: 50_000, quantity: 1, pct: 0.05, weeks: 2, shipping: null, welcome: true }),
    ).toBeNull();
  });

  it('khách đã có đơn định kỳ ở gian hàng (hay chưa biết): phiếu không hứa điểm chào gói', () => {
    const lines = programSheetLines({ unitPrice: 100_000, quantity: 2, pct: 0.05, weeks: 1, shipping: store, welcome: false });
    expect(lines?.first).toBe('Đơn đầu: 200.000đ + 20.000đ phí giao');
  });

  it('nút ở trang sản phẩm nói giảm từ đơn 2', () => {
    expect(programCtaText(0.05)).toBe('Đặt định kỳ — giảm 5% từ đơn 2');
  });

  it('thẻ gói: đơn đầu nói điểm tặng; chờ đơn trước giao thì nói giảm từ kỳ sau; đã giảm, hàng Tubu, API cũ: không có dòng', () => {
    const base = { program: 'food' as const, programDiscountPct: 0.05 };
    expect(programStageText({ ...base, discountActive: false, welcomePointsPct: 0.08 })).toBe(
      'Đơn đầu tặng 8% Điểm Xanh, từ đơn 2 giảm 5%',
    );
    expect(programStageText({ ...base, discountActive: false, welcomePointsPct: null })).toBe(
      'Giảm 5% từ kỳ sau khi đơn trước giao xong',
    );
    // Gói chưa có đơn nào, khách đã nhận điểm ở gian hàng: chưa có "đơn trước" để chờ.
    expect(
      programStageText({ ...base, discountActive: false, welcomePointsPct: null, programOrdered: false }),
    ).toBe('Đơn đầu nguyên giá, từ đơn 2 giảm 5%');
    expect(programStageText({ ...base, discountActive: true, welcomePointsPct: null })).toBeNull();
    expect(
      programStageText({ program: null, discountActive: null, programDiscountPct: null, welcomePointsPct: null }),
    ).toBeNull();
    expect(programStageText({ program: 'food' })).toBeNull();
  });
});

describe('dời ngày giao kỳ tới', () => {
  it('khoảng từ ngày mai tới 90 ngày theo ngày VN', () => {
    expect(rescheduleRange(NOW)).toEqual({ min: '2026-10-21', max: '2027-01-18' });
    expect(isRescheduleDateAllowed('2026-10-21', NOW)).toBe(true);
    expect(isRescheduleDateAllowed('2027-01-18', NOW)).toBe(true);
    expect(isRescheduleDateAllowed('2026-10-20', NOW)).toBe(false);
    expect(isRescheduleDateAllowed('2027-01-19', NOW)).toBe(false);
    expect(isRescheduleDateAllowed('2026-02-30', NOW)).toBe(false);
    expect(isRescheduleDateAllowed('', NOW)).toBe(false);
  });

  it('+7/+14 ngày tính từ ngày đang hẹn (0h VN lưu dưới dạng 17h UTC hôm trước)', () => {
    expect(rescheduleOptions('2026-11-02T17:00:00.000Z', NOW)).toEqual([
      { days: 7, date: '2026-11-10', allowed: true },
      { days: 14, date: '2026-11-17', allowed: true },
    ]);
  });

  it('kỳ đã đến hạn hay đang thử lại: tính từ hôm nay', () => {
    expect(rescheduleOptions('2026-10-01T17:00:00.000Z', NOW).map((o) => o.date)).toEqual(['2026-10-27', '2026-11-03']);
  });

  it('bước vượt 90 ngày thì khoá; ngày hẹn hỏng thì không có bước', () => {
    expect(rescheduleOptions('2027-01-10T17:00:00.000Z', NOW)).toEqual([
      { days: 7, date: '2027-01-18', allowed: true },
      { days: 14, date: '2027-01-25', allowed: false },
    ]);
    expect(rescheduleOptions('hỏng', NOW)).toEqual([]);
  });
});

describe('Đặt kỳ này ngay', () => {
  it('kỳ sau = hôm nay giờ VN + chu kỳ', () => {
    expect(runNowNextDay(4, NOW)).toBe('2026-11-17');
    expect(runNowConfirmBody({ productName: 'Nước giặt Fuwa3e 3,8L', intervalWeeks: 6 }, NOW)).toBe(
      'Tubu tạo đơn Nước giặt Fuwa3e 3,8L ngay, giá định kỳ như mọi kỳ. Kỳ kế giao ngày 01/12/2026.',
    );
  });

  it('lời báo: đơn chờ chuyển khoản nhắc chuyển khoản', () => {
    expect(runNowDoneText({ code: 'S1', status: 'CONFIRMED' })).toBe('Đã đặt đơn S1, Tubu giao sớm nhé');
    expect(runNowDoneText({ code: 'S2', status: 'PENDING_PAYMENT' })).toBe('Đã tạo đơn S2, bạn chuyển khoản để Tubu giao nhé');
  });

  it('chỉ gói đang chạy', () => {
    expect(canActOnCycle({ status: 'ACTIVE' })).toBe(true);
    expect(canActOnCycle({ status: 'PAUSED' })).toBe(false);
  });
});

describe('lời báo bỏ qua kỳ', () => {
  it('nêu ngày kỳ kế theo giờ VN; thiếu ngày thì chỉ câu đầu', () => {
    expect(skipDoneText('2026-11-30T17:00:00.000Z')).toBe('Đã bỏ qua kỳ này, lần kế 01/12/2026');
    expect(skipDoneText(undefined)).toBe('Đã bỏ qua kỳ này');
    expect(dayKeyText('2026-12-01')).toBe('01/12/2026');
  });
});

describe('viên bậc giảm kế tiếp', () => {
  it('đọc nextTier của gói đầu', () => {
    expect(nextTierText([{ nextTier: { countNeeded: 2, discountPct: 0.14 } }, { nextTier: null }])).toBe('Thêm 2 gói định kỳ để được giảm 14%');
  });

  it('không có, API cũ hay số hỏng: null', () => {
    expect(nextTierText([])).toBeNull();
    expect(nextTierText([{}])).toBeNull();
    expect(nextTierText([{ nextTier: null }])).toBeNull();
    expect(nextTierText([{ nextTier: { countNeeded: 0, discountPct: 0.14 } }])).toBeNull();
    expect(nextTierText([{ nextTier: { countNeeded: 1.5, discountPct: 0.14 } }])).toBeNull();
    expect(nextTierText([{ nextTier: { countNeeded: 2, discountPct: 14 } }])).toBeNull();
  });
});
