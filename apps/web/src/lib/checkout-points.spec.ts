import { describe, it, expect } from 'vitest';
import {
  checkoutPointsOffer,
  convertedPointsLine,
  idlePointsLabel,
  lockedPointsLabel,
  marketplacePointsLine,
  pointsCapState,
  pointsSummary,
  zeroTotalNote,
} from './checkout-points';

// Backend kẹp Điểm Xanh ở checkout theo số DÙNG ĐƯỢC (số dư − điểm đơn còn trong hạn đổi/trả hoặc đang
// chờ xử lý đổi/trả) — ô "Dùng … Điểm Xanh" trên web phải đề nghị đúng số đó, không phải số dư.
describe('checkoutPointsOffer', () => {
  it('dùng redeemablePoints của báo giá, kèm ghi chú phần chưa dùng được', () => {
    expect(checkoutPointsOffer({ pointsBalance: 500, redeemablePoints: 200, lockedPoints: 300 })).toEqual({
      usable: 200,
      converted: 0,
      lockNote: '300 điểm chưa dùng được: đơn còn trong hạn hoặc đang xử lý đổi/trả',
      convertedNote: null,
    });
  });

  it('không có điểm khoá → dùng được toàn bộ số dư, không ghi chú', () => {
    expect(checkoutPointsOffer({ pointsBalance: 120, redeemablePoints: 120, lockedPoints: 0 })).toEqual({ usable: 120, converted: 0, lockNote: null, convertedNote: null });
  });

  it('toàn bộ số dư đang khoá → usable 0 nhưng vẫn giải thích vì sao', () => {
    expect(checkoutPointsOffer({ pointsBalance: 80, redeemablePoints: 0, lockedPoints: 80 })).toEqual({
      usable: 0,
      converted: 0,
      lockNote: '80 điểm chưa dùng được: đơn còn trong hạn hoặc đang xử lý đổi/trả',
      convertedNote: null,
    });
  });

  it('API cũ chưa trả redeemablePoints → số dư (backend vẫn tự kẹp)', () => {
    expect(checkoutPointsOffer({ pointsBalance: 90 })).toEqual({ usable: 90, converted: 0, lockNote: null, convertedNote: null });
  });

  it('chưa có báo giá → 0', () => {
    expect(checkoutPointsOffer(undefined)).toEqual({ usable: 0, converted: 0, lockNote: null, convertedNote: null });
  });
});

// Điểm Xanh = lô thường (có hạn, bị khoá/trần 20%) + lô quy đổi (không hết hạn, không khoá, trả tới 100% giá trị
// hàng). Web phải đề nghị cả hai lô như Mini App, nếu không khách chỉ có điểm quy đổi không bao giờ thấy ô dùng điểm.
describe('checkoutPointsOffer với điểm quy đổi (PD-3)', () => {
  it('chỉ có điểm quy đổi → dùng được toàn bộ, kèm ghi chú không hết hạn', () => {
    expect(
      checkoutPointsOffer({ pointsBalance: 0, redeemablePoints: 0, lockedPoints: 0, pointsConvertedBalance: 124, redeemableConvertedPoints: 124 }),
    ).toEqual({ usable: 124, converted: 124, lockNote: null, convertedNote: 'trong đó 124 điểm không hết hạn, trả tới 100% giá trị hàng' });
  });

  it('cộng lô thường dùng được với lô quy đổi; điểm thường đang khoá không tính vào usable', () => {
    expect(
      checkoutPointsOffer({
        pointsBalance: 500,
        redeemablePoints: 200,
        lockedPoints: 300,
        pointsConvertedBalance: 1250,
        redeemableConvertedPoints: 1250,
      }),
    ).toEqual({
      usable: 1450,
      converted: 1250,
      lockNote: '300 điểm chưa dùng được: đơn còn trong hạn hoặc đang xử lý đổi/trả',
      convertedNote: 'trong đó 1.250 điểm không hết hạn, trả tới 100% giá trị hàng',
    });
  });

  it('API trả pointsConvertedBalance mà chưa trả redeemableConvertedPoints → vẫn dùng số dư lô quy đổi', () => {
    expect(checkoutPointsOffer({ pointsBalance: 0, pointsConvertedBalance: 7 }).usable).toBe(7);
  });

  it('API cũ chưa có điểm quy đổi → hành vi cũ, không ghi chú', () => {
    expect(checkoutPointsOffer({ pointsBalance: 90 })).toEqual({ usable: 90, converted: 0, lockNote: null, convertedNote: null });
  });

  it('số âm hoặc rác ở lô quy đổi → 0, không bao giờ làm usable âm hoặc NaN', () => {
    expect(checkoutPointsOffer({ pointsBalance: 10, pointsConvertedBalance: -5, redeemableConvertedPoints: Number.NaN }).usable).toBe(10);
  });
});

describe('pointsSummary (tài khoản web)', () => {
  it('Điểm Xanh hiển thị = tổng hai lô, kèm phần không hết hạn', () => {
    expect(pointsSummary({ pointsBalance: 30, pointsConvertedBalance: 124 })).toEqual({
      standard: 30,
      converted: 124,
      marketplace: 0,
      total: 154,
      convertedNote: 'trong đó 124 điểm không hết hạn',
      marketplaceNote: null,
    });
  });

  it('chỉ có điểm quy đổi vẫn thấy tổng khác 0', () => {
    expect(pointsSummary({ pointsBalance: 0, pointsConvertedBalance: 1250 }).total).toBe(1250);
  });

  it('không có điểm quy đổi (phiên cũ chưa có field) → tổng = lô thường, không ghi chú', () => {
    expect(pointsSummary({ pointsBalance: 42 })).toEqual({ standard: 42, converted: 0, marketplace: 0, total: 42, convertedNote: null, marketplaceNote: null });
  });

  it('điểm từ đơn sàn (W42): vào tổng, kèm câu chỉ dùng khi mua hàng', () => {
    expect(pointsSummary({ pointsBalance: 100, pointsMarketplaceBalance: 1250 })).toMatchObject({
      marketplace: 1250,
      total: 1350,
      marketplaceNote: 'trong đó 1.250 điểm từ đơn sàn chỉ dùng khi mua hàng',
    });
  });
});

describe('checkoutPointsOffer với điểm từ đơn sàn (W42)', () => {
  it('điểm sàn dùng được ở thanh toán, cộng vào usable; lô thường bị khoá không kéo theo điểm sàn', () => {
    expect(checkoutPointsOffer({ pointsBalance: 500, redeemablePoints: 200, pointsMarketplaceBalance: 80, redeemableMarketplacePoints: 80 }).usable).toBe(280);
    expect(checkoutPointsOffer({ pointsBalance: 0, pointsMarketplaceBalance: 40 }).usable).toBe(40);
  });

  it('số âm hoặc rác ở lô sàn → 0', () => {
    expect(checkoutPointsOffer({ pointsBalance: 10, pointsMarketplaceBalance: -3, redeemableMarketplacePoints: Number.NaN }).usable).toBe(10);
  });

  it('nhãn khi ô khoá và khi chưa có báo giá tính cả điểm sàn', () => {
    expect(lockedPointsLabel({ pointsBalance: 10, pointsMarketplaceBalance: 1_000 }, { usable: 0 })).toBe('Bạn đang có 1.010 điểm');
    expect(idlePointsLabel({ pointsBalance: 0, pointsMarketplaceBalance: 5 })).toBe('Bạn đang có 5 điểm');
  });
});

describe('marketplacePointsLine (W43, cùng luật với Mini)', () => {
  const LINE = (n: string) => `Gồm ${n} điểm từ đơn mua trên sàn, giảm ngay`;

  it('chưa tick: pointsMaxMarketplace của báo giá (máy chủ kẹp trần chung với lô thường), không phải số dư', () => {
    const quote = { pointsMax: 70_000, pointsMarketplaceBalance: 30_000, redeemableMarketplacePoints: 30_000, pointsMaxMarketplace: 20_000 };
    expect(marketplacePointsLine({ usable: 80_000, disabled: false, quote, applied: false })).toBe(LINE('20.000'));
  });

  it('đã tick: số pointsUsedMarketplace của máy chủ, 0 thì ẩn', () => {
    const quote = { pointsMaxMarketplace: 20_000, pointsUsedMarketplace: 20_000 };
    expect(marketplacePointsLine({ usable: 80_000, disabled: false, quote, applied: true })).toBe(LINE('20.000'));
    expect(marketplacePointsLine({ usable: 80_000, disabled: false, quote: { ...quote, pointsUsedMarketplace: 0 }, applied: true })).toBeNull();
  });

  it('chưa có báo giá, API cũ, ô khoá hoặc usable 0: không hiện', () => {
    expect(marketplacePointsLine({ usable: 500, disabled: false, quote: undefined, applied: false })).toBeNull();
    expect(marketplacePointsLine({ usable: 500, disabled: false, quote: {}, applied: false })).toBeNull();
    expect(marketplacePointsLine({ usable: 500, disabled: true, quote: { pointsMaxMarketplace: 300 }, applied: false })).toBeNull();
    expect(marketplacePointsLine({ usable: 0, disabled: false, quote: { pointsMaxMarketplace: 300 }, applied: false })).toBeNull();
  });
});

describe('zeroTotalNote', () => {
  it('đơn 0đ nhờ điểm → nói rõ đã trả đủ bằng Điểm Xanh', () => {
    expect(zeroTotalNote({ total: 0, pointsDiscount: 50000 })).toBe('Đơn đã được trả đủ bằng Điểm Xanh. Bạn không cần thanh toán thêm.');
  });

  it('đơn 0đ không do điểm (mã giảm giá) → lời trung tính', () => {
    expect(zeroTotalNote({ total: 0, pointsDiscount: 0 })).toBe('Đơn không còn số tiền cần thanh toán.');
  });

  it('còn tiền phải trả → null (vẫn chọn phương thức thanh toán)', () => {
    expect(zeroTotalNote({ total: 1000, pointsDiscount: 0 })).toBeNull();
  });
});

const NOTE = 'Điểm Xanh chỉ dùng cho hàng của Tubu, không dùng cho hàng của gian hàng đối tác';

describe('pointsCapState (Q8 S7, R4-BUYER-2)', () => {
  it('voucher đã dùng một phần trần giảm gộp: câu của máy chủ thay câu chung; trần 0 thì tắt ô kèm câu đó', () => {
    const note = 'Đơn này dùng tối đa 40.000 Điểm Xanh: voucher và Điểm Xanh giảm tối đa 20% tạm tính mỗi đơn.';
    expect(pointsCapState({ pointsMax: 40_000, pointsCapNote: note }, 120_000)).toEqual({ disabled: false, capNote: note, partnerNote: null });
    const used = 'Voucher đã dùng hết mức giảm 20% tạm tính của đơn này, nên chưa dùng thêm được Điểm Xanh.';
    expect(pointsCapState({ pointsMax: 0, pointsCapNote: used }, 120_000)).toEqual({ disabled: true, capNote: used, partnerNote: null });
    expect(pointsCapState({ pointsMax: 40_000, pointsCapNote: null }, 120_000).capNote).toContain('tính theo giá trị hàng của đơn');
  });

  it('báo giá chưa có trần (đang tải, API cũ): không đổi gì', () => {
    expect(pointsCapState(undefined)).toEqual({ disabled: false, capNote: null, partnerNote: null });
    expect(pointsCapState({}, 8000)).toEqual({ disabled: false, capNote: null, partnerNote: null });
    expect(pointsCapState({ pointsPartnerNote: null }, 8000)).toEqual({ disabled: false, capNote: null, partnerNote: null });
  });

  it('giỏ có hàng đối tác: nêu trần điểm của đơn và câu giải thích', () => {
    expect(pointsCapState({ pointsMax: 1250, pointsPartnerNote: NOTE }, 8000)).toEqual({
      disabled: false,
      capNote: 'Đơn này dùng tối đa 1.250 Điểm Xanh',
      partnerNote: NOTE,
    });
  });

  it('giỏ chỉ hàng đối tác: tắt ô Điểm Xanh, giữ câu giải thích', () => {
    expect(pointsCapState({ pointsMax: 0, pointsPartnerNote: NOTE }, 8000)).toEqual({ disabled: true, capNote: null, partnerNote: NOTE });
  });

  it('giỏ chỉ hàng Tubu, trần của đơn thấp hơn số điểm dùng được: nêu trần trước khi tick (khách 8.000 điểm, trần 48)', () => {
    expect(pointsCapState({ pointsMax: 48, pointsPartnerNote: null }, 8000)).toEqual({
      disabled: false,
      capNote: 'Đơn này dùng tối đa 48 Điểm Xanh, tính theo giá trị hàng của đơn',
      partnerNote: null,
    });
  });

  it('giỏ chỉ hàng Tubu, trần không thấp hơn số điểm dùng được: không thêm dòng', () => {
    expect(pointsCapState({ pointsMax: 300, pointsPartnerNote: null }, 300)).toEqual({ disabled: false, capNote: null, partnerNote: null });
    expect(pointsCapState({ pointsMax: 20, pointsPartnerNote: null })).toEqual({ disabled: false, capNote: null, partnerNote: null });
  });

  it('giỏ chỉ hàng Tubu, trần 0 mà khách có điểm: tắt ô kèm lời giải thích; không có điểm thì để nguyên', () => {
    expect(pointsCapState({ pointsMax: 0, pointsPartnerNote: null }, 500)).toEqual({
      disabled: true,
      capNote: 'Đơn này chưa dùng được Điểm Xanh',
      partnerNote: null,
    });
    expect(pointsCapState({ pointsMax: 0, pointsPartnerNote: null }, 0)).toEqual({ disabled: false, capNote: null, partnerNote: null });
  });
});

// R5-CHECKOUT-5: cùng luật với Mini App (R4-BUYER-2): đơn bị trần thì dòng điểm quy đổi không hứa "trả tới 100% giá trị hàng".
describe('convertedPointsLine', () => {
  const offer = checkoutPointsOffer({ pointsBalance: 93, redeemablePoints: 93, pointsConvertedBalance: 300, redeemableConvertedPoints: 300 });
  const NOTE = 'Điểm Xanh chỉ dùng cho hàng của Tubu, không dùng cho hàng của gian hàng đối tác';

  it('không bị trần → giữ câu của offer (trả tới 100% giá trị hàng)', () => {
    expect(convertedPointsLine(offer, { capNote: null, partnerNote: null })).toBe('trong đó 300 điểm không hết hạn, trả tới 100% giá trị hàng');
  });

  it('giỏ có hàng của gian hàng đối tác hoặc bị trần theo giá trị hàng → chỉ nói phần không hết hạn', () => {
    expect(convertedPointsLine(offer, { capNote: 'Đơn này dùng tối đa 393 Điểm Xanh', partnerNote: NOTE })).toBe('trong đó 300 điểm không hết hạn');
    expect(convertedPointsLine(offer, { capNote: 'Đơn này dùng tối đa 50 Điểm Xanh, tính theo giá trị hàng của đơn', partnerNote: null })).toBe(
      'trong đó 300 điểm không hết hạn',
    );
    expect(convertedPointsLine(offer, { capNote: null, partnerNote: NOTE })).toBe('trong đó 300 điểm không hết hạn');
  });

  it('không có điểm quy đổi → không có dòng', () => {
    expect(convertedPointsLine(checkoutPointsOffer({ pointsBalance: 90 }), { capNote: 'x', partnerNote: null })).toBeNull();
  });
});

describe('lockedPointsLabel', () => {
  it('ô khoá theo đơn, một phần điểm bị giữ: chỉ ghi số dư, không "Dùng được X/Y"', () => {
    expect(lockedPointsLabel({ pointsBalance: 500 }, { usable: 300 })).toBe('Bạn đang có 500 điểm');
  });
});

// R-163: bản cũ của hai hàm (viết tại chỗ trước khi luật dời sang app-core) làm chuẩn so đầu ra.
const legacyClamp = (n: number | undefined) => (Number.isFinite(n) ? Math.max(0, n as number) : 0);
const legacyGroup = (n: number) => n.toLocaleString('vi-VN');
function legacyPointsSummary(u: { pointsBalance: number; pointsConvertedBalance?: number }) {
  const standard = legacyClamp(u.pointsBalance);
  const converted = legacyClamp(u.pointsConvertedBalance);
  return { standard, converted, total: standard + converted, convertedNote: converted > 0 ? `trong đó ${legacyGroup(converted)} điểm không hết hạn` : null, marketplace: 0, marketplaceNote: null };
}
const CASES: { pointsBalance: number; pointsConvertedBalance?: number }[] = [
  { pointsBalance: 0 },
  { pointsBalance: 500 },
  { pointsBalance: 1800, pointsConvertedBalance: 0 },
  { pointsBalance: 30, pointsConvertedBalance: 124 },
  { pointsBalance: 0, pointsConvertedBalance: 1250 },
  { pointsBalance: -5, pointsConvertedBalance: -1 },
  { pointsBalance: Number.NaN, pointsConvertedBalance: 7 },
  { pointsBalance: 1_234_567, pointsConvertedBalance: 8_901 },
];

describe('R-163: luật dời sang app-core không đổi đầu ra của web', () => {
  it.each(CASES)('pointsSummary %j', (c) => {
    expect(pointsSummary(c)).toEqual(legacyPointsSummary(c));
  });
  it.each(CASES)('lockedPointsLabel %j (có và không có báo giá)', (c) => {
    expect(lockedPointsLabel(c, { usable: 300 })).toBe(`Bạn đang có ${legacyGroup(legacyPointsSummary(c).total)} điểm`);
  });
  it('không có báo giá thì lấy số dùng được', () => {
    expect(lockedPointsLabel(undefined, { usable: 1800 })).toBe('Bạn đang có 1.800 điểm');
  });
  it.each(CASES)('convertedPointsLine %j', (c) => {
    const offer = checkoutPointsOffer({ ...c });
    const none = { capNote: null, partnerNote: null };
    const note = legacyPointsSummary(c).convertedNote;
    expect(convertedPointsLine(offer, { capNote: 'x', partnerNote: null })).toBe(offer.converted > 0 ? note : null);
    expect(convertedPointsLine(offer, none)).toBe(offer.converted > 0 ? `${note}, trả tới 100% giá trị hàng` : null);
  });
});

describe('idlePointsLabel (chưa có điểm dùng được)', () => {
  it('số dư 0 hoặc chưa biết khách: lời mời tích điểm', () => {
    expect(idlePointsLabel({ pointsBalance: 0 })).toBe('Tích điểm từ đơn đầu tiên nhé');
    expect(idlePointsLabel({ pointsBalance: 0, pointsConvertedBalance: 0 })).toBe('Tích điểm từ đơn đầu tiên nhé');
    expect(idlePointsLabel(null)).toBe('Tích điểm từ đơn đầu tiên nhé');
    expect(idlePointsLabel(undefined)).toBe('Tích điểm từ đơn đầu tiên nhé');
  });

  it('có số dư (dù chưa có báo giá hay toàn bộ đang giữ): ghi số dư như Mini, không mời tích điểm', () => {
    expect(idlePointsLabel({ pointsBalance: 50 })).toBe('Bạn đang có 50 điểm');
    expect(idlePointsLabel({ pointsBalance: 1200, pointsConvertedBalance: 300 })).toBe('Bạn đang có 1.500 điểm');
    expect(idlePointsLabel({ pointsBalance: 0, pointsConvertedBalance: 40 })).toBe('Bạn đang có 40 điểm');
  });

  it('số rác hay âm không thành "NaN điểm"', () => {
    expect(idlePointsLabel({ pointsBalance: Number.NaN })).toBe('Tích điểm từ đơn đầu tiên nhé');
    expect(idlePointsLabel({ pointsBalance: -5 })).toBe('Tích điểm từ đơn đầu tiên nhé');
  });
});

describe('pointsCapState: giỏ có hàng đối tác (W120)', () => {
  it('trần không cắt số điểm dùng được (tối đa >= dùng được): không có dòng trần, vẫn giữ câu đối tác', () => {
    expect(pointsCapState({ pointsMax: 300, pointsPartnerNote: 'Chỉ hàng Tubu' }, 300)).toEqual({ disabled: false, capNote: null, partnerNote: 'Chỉ hàng Tubu' });
  });
  it('trần cắt (tối đa < dùng được): có dòng trần; voucher đã dùng một phần trần thì dùng câu của máy chủ', () => {
    expect(pointsCapState({ pointsMax: 12, pointsPartnerNote: 'Chỉ hàng Tubu' }, 300).capNote).toBe('Đơn này dùng tối đa 12 Điểm Xanh');
    expect(pointsCapState({ pointsMax: 300, pointsPartnerNote: 'Chỉ hàng Tubu', pointsCapNote: 'Voucher đã dùng một phần trần' }, 300).capNote).toBe('Voucher đã dùng một phần trần');
  });
});

