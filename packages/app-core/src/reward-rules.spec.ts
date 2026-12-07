import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS } from './shop-copy';
import {
  GIFT_ATTACH_HINT,
  REWARD_COVERED_PILL,
  REWARD_TABS,
  REWARD_WAREHOUSE_PILL,
  rewardDetailLines,
  rewardPill,
  WAREHOUSE_ONLY_LABEL,
  WAREHOUSE_PICKUP_DONE,
  freeShipCovered,
  rewardFreeShipNote,
  isWarehousePickup,
  lockedPointsNote,
  openingHoursText,
  orderRewards,
  sortRedemptions,
  pointAddress,
  rewardCardState,
  rewardsGuideCopy,
  warehouseConfirmText,
} from './reward-rules';

describe('REWARD_TABS', () => {
  it('ba tab theo loại quà, đúng thứ tự', () => {
    expect(REWARD_TABS.map((t) => t.label)).toEqual(['Mã giảm giá', 'Cây và hạt', 'Quà nhỏ']);
    expect(REWARD_TABS.map((t) => t.kinds)).toEqual([['VOUCHER'], ['TREE', 'SEED_PACK'], ['GIFT']]);
  });
});

describe('openingHoursText / pointAddress', () => {
  it('nhiều ngày, nhiều khung giờ; ngày không có giờ bị bỏ', () => {
    expect(
      openingHoursText({ MON: [{ open: '08:00', close: '12:00' }, { open: '13:00', close: '17:00' }], TUE: [{ open: '08:00', close: '17:00' }], WED: [] }),
    ).toBe('T2 08:00–12:00, 13:00–17:00 · T3 08:00–17:00');
  });
  it('địa chỉ điểm nhận ghép dòng, phường, tỉnh', () => {
    expect(pointAddress({ addressLine: '99 Nguyễn Văn Linh', communeName: 'Phường Tân Phong', provinceName: 'TP.HCM' })).toBe(
      '99 Nguyễn Văn Linh, Phường Tân Phong, TP.HCM',
    );
  });
});

describe('lockedPointsNote', () => {
  const ov = (o: object = {}) => ({ pointsBalance: 0, ...o });
  it('không có điểm khoá / API cũ không trả → null', () => {
    expect(lockedPointsNote(ov())).toBeNull();
    expect(lockedPointsNote(ov({ lockedPoints: 0 }))).toBeNull();
  });
  it('điểm đơn mới giao → số điểm và ngày mở theo giờ VN', () => {
    const note = lockedPointsNote(ov({ pointsBalance: 100, lockedPoints: 60, lockedReturnPoints: 0, lockedUntil: '2026-10-03T17:30:00.000Z', redeemablePoints: 40 }));
    expect(note).toContain('60 điểm từ đơn mới giao sẽ dùng được sau ngày 04/10/2026');
    expect(note).toContain('40');
  });
  it('số nghìn có dấu chấm phân cách', () => {
    const note = lockedPointsNote(ov({ pointsBalance: 5000, lockedPoints: 1250, lockedReturnPoints: 0, lockedUntil: '2026-10-03T17:30:00.000Z', redeemablePoints: 3750 }));
    expect(note).toContain('1.250 điểm từ đơn mới giao');
    expect(note).toContain('dùng được 3.750 điểm');
  });
  it('đơn đang chờ đổi/trả → không hứa ngày', () => {
    const note = lockedPointsNote(ov({ pointsBalance: 100, lockedPoints: 30, lockedReturnPoints: 30, lockedUntil: null, redeemablePoints: 70 }))!;
    expect(note).toContain('30 điểm từ đơn đang chờ xử lý đổi/trả');
    expect(note).not.toMatch(/sau ngày/);
  });
});

describe('rewardCardState (dùng số máy chủ trả)', () => {
  const c = { redeemablePoints: 14_000, pointsConvertedBalance: 40_000 };
  it.each([
    [{ kind: 'VOUCHER', pointsCost: 20_000, canRedeem: false, soldOut: true }, { kind: 'soldOut' }],
    [{ kind: 'VOUCHER', pointsCost: 10_000, canRedeem: true, soldOut: false }, { kind: 'redeem' }],
    [{ kind: 'VOUCHER', pointsCost: 20_000, canRedeem: false, soldOut: false }, { kind: 'need', missing: 6000 }],
    [{ kind: 'GIFT', pointsCost: 5_000_000, canRedeem: false, soldOut: false }, { kind: 'need', missing: 4_986_000 }],
    [{ kind: 'VOUCHER', pointsCost: 10_000, canRedeem: false, soldOut: false }, { kind: 'locked' }],
    [{ kind: 'TREE', pointsCost: 50_000, canRedeem: false, soldOut: false }, { kind: 'locked' }],
    [{ kind: 'TREE', pointsCost: 60_000, canRedeem: false, soldOut: false }, { kind: 'need', missing: 6000 }],
  ] as const)('%o → %o', (r, want) => {
    expect(rewardCardState(r, c)).toEqual(want);
  });

  it('W179-C: phoneVerified=false chỉ khoá quà vật lý (SEED_PACK, GIFT) thành needPhoneVerify; VOUCHER và TREE không đổi; soldOut vẫn ưu tiên trước', () => {
    const unverified = { ...c, phoneVerified: false };
    expect(rewardCardState({ kind: 'GIFT', pointsCost: 10_000, canRedeem: false, soldOut: false }, unverified)).toEqual({ kind: 'needPhoneVerify' });
    expect(rewardCardState({ kind: 'SEED_PACK', pointsCost: 10_000, canRedeem: false, soldOut: false }, unverified)).toEqual({ kind: 'needPhoneVerify' });
    expect(rewardCardState({ kind: 'GIFT', pointsCost: 10_000, canRedeem: false, soldOut: true }, unverified)).toEqual({ kind: 'soldOut' });
    expect(rewardCardState({ kind: 'VOUCHER', pointsCost: 10_000, canRedeem: true, soldOut: false }, unverified)).toEqual({ kind: 'redeem' });
    expect(rewardCardState({ kind: 'TREE', pointsCost: 60_000, canRedeem: false, soldOut: false }, unverified)).toEqual({ kind: 'need', missing: 6000 });
  });
});

describe('quà miễn phí giao hàng và hạng đã có quyền lợi này (B-22)', () => {
  const freeship = (minOrder: number | null, sortOrder = 1) => ({
    kind: 'VOUCHER' as const,
    voucher: { type: 'FREESHIP' as const, value: 0, minOrder, maxDiscount: null, validDays: 30 },
    sortOrder,
  });
  const locBiec = { tierName: 'Lộc Biếc', freeFrom: 99_000 };

  it('ngưỡng hạng bằng hoặc thấp hơn ngưỡng của mã → thừa; cao hơn → không', () => {
    expect(freeShipCovered(freeship(99_000), locBiec)).toBe(true);
    expect(freeShipCovered(freeship(199_000), locBiec)).toBe(true);
    expect(freeShipCovered(freeship(49_000), locBiec)).toBe(false);
    expect(freeShipCovered(freeship(99_000), { tierName: 'Mầm Xanh', freeFrom: 199_000 })).toBe(false);
  });

  it('mã không đặt đơn tối thiểu: chỉ hạng freeship mọi đơn mới thừa', () => {
    expect(freeShipCovered(freeship(null), locBiec)).toBe(false);
    expect(freeShipCovered(freeship(null), { tierName: 'Đại Thụ', freeFrom: 0 })).toBe(true);
  });

  it('chỉ áp cho voucher FREESHIP; thiếu thông tin hạng (API cũ, chưa có hạng) thì không đụng tới quà', () => {
    expect(freeShipCovered({ kind: 'VOUCHER', voucher: { type: 'AMOUNT', value: 30_000, minOrder: null, maxDiscount: null, validDays: 30 } }, locBiec)).toBe(false);
    expect(freeShipCovered({ kind: 'GIFT', voucher: null }, locBiec)).toBe(false);
    expect(freeShipCovered(freeship(99_000), null)).toBe(false);
    expect(freeShipCovered(freeship(99_000), undefined)).toBe(false);
  });

  it('orderRewards: quà thừa xuống cuối nhóm, còn lại giữ thứ tự sortOrder', () => {
    const ok = { canRedeem: true, soldOut: false };
    const list = [{ id: 'a', ...ok, ...freeship(99_000, 1) }, { id: 'b', ...ok, ...freeship(49_000, 2) }, { id: 'c', ...ok, kind: 'VOUCHER' as const, voucher: null, sortOrder: 3 }];
    expect(orderRewards(list, { tierFreeShip: locBiec }).map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(orderRewards(list, {}).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('orderRewards: quà đủ điểm lên trước, quà chưa đủ điểm hoặc hết hàng xuống sau, vẫn theo sortOrder trong từng nhóm', () => {
    const v = (id: string, sortOrder: number, canRedeem: boolean, soldOut = false) => ({ id, kind: 'VOUCHER' as const, voucher: null, sortOrder, canRedeem, soldOut });
    const list = [v('a', 1, false), v('b', 2, false), v('c', 3, false), v('freeship', 4, true), v('hết', 5, true, true)];
    expect(orderRewards(list, {}).map((r) => r.id)).toEqual(['freeship', 'a', 'b', 'c', 'hết']);
    // Món duy nhất đủ điểm là freeship thừa với hạng: vẫn nằm đầu vì nó là món duy nhất đổi được.
    const covered = [v('a', 1, false), { id: 'fs', ...freeship(99_000, 4), canRedeem: true, soldOut: false }];
    expect(orderRewards(covered, { tierFreeShip: locBiec }).map((r) => r.id)).toEqual(['fs', 'a']);
  });

  it('quà thừa với hạng vẫn đổi được (ngưỡng mã tính cả hàng đối tác); chỉ thêm ghi chú kèm ngưỡng hạng cho đơn Tubu', () => {
    const base = { pointsCost: 20_000, canRedeem: true, soldOut: false, ...freeship(99_000) };
    const c = { redeemablePoints: 50_000, pointsConvertedBalance: 0, tierFreeShip: locBiec };
    const money = (n: number) => `${n / 1000}k`;
    expect(rewardCardState(base, c)).toEqual({ kind: 'redeem' });
    expect(rewardCardState({ ...base, soldOut: true }, c)).toEqual({ kind: 'soldOut' });
    expect(rewardFreeShipNote(base, c, money)).toBe('Hạng Lộc Biếc đã được miễn phí giao hàng cho đơn Tubu từ 99k');
    expect(rewardFreeShipNote(base, { tierFreeShip: { tierName: 'Đại Thụ', freeFrom: 0 } }, money)).toBe('Hạng Đại Thụ đã được miễn phí giao hàng cho mọi đơn Tubu');
    expect(rewardFreeShipNote(base, { tierFreeShip: null }, money)).toBeNull();
    expect(rewardFreeShipNote({ ...base, voucher: { ...base.voucher!, minOrder: 49_000 } }, c, money)).toBeNull();
  });
});

describe('quà nhận tại kho (B-60)', () => {
  it('hạt giống và quà nhỏ nhận tại kho; mã giảm giá và cây góp quỹ thì không', () => {
    expect(isWarehousePickup({ kind: 'SEED_PACK' })).toBe(true);
    expect(isWarehousePickup({ kind: 'GIFT' })).toBe(true);
    expect(isWarehousePickup({ kind: 'VOUCHER' })).toBe(false);
    expect(isWarehousePickup({ kind: 'TREE' })).toBe(false);
    expect(WAREHOUSE_ONLY_LABEL).toBe('Tự động gửi kèm đơn hàng kế tiếp (0đ) hoặc nhận tại kho');
    expect(WAREHOUSE_ONLY_LABEL).not.toContain('Chỉ nhận tại kho');
  });

  it('câu hỏi lại trỏ xuống khối kho ngay dưới (không in lại tên và địa chỉ), không có điểm nhận thì tự nêu kho mặc định', () => {
    const point = { name: 'Kho Tubu', addressLine: '99 Nguyễn Văn Linh', communeName: 'Phường Tân Phong', provinceName: 'TP.HCM' };
    const withPoint = warehouseConfirmText(point);
    expect(withPoint).toBe('Quà này sẽ tự động thêm (0đ) vào đơn mua hàng kế tiếp của bạn, hoặc bạn nhận tại kho (địa chỉ ở dưới). Bạn vẫn muốn đổi?');
    expect(withPoint).not.toContain(point.name);
    expect(withPoint).not.toContain(point.addressLine);
    expect(warehouseConfirmText(null)).toBe('Quà này sẽ tự động thêm (0đ) vào đơn mua hàng kế tiếp của bạn, hoặc bạn nhận tại kho: kho Tubu TP.HCM. Bạn vẫn muốn đổi?');
  });

  it('hướng dẫn sau khi đổi và dòng nhắc trong Quà của tôi nói quà tự thêm 0đ vào đơn kế tiếp, mã QG- dùng khi ghé kho', () => {
    expect(WAREHOUSE_PICKUP_DONE).toBe('Quà đã lưu ở Quà của tôi, sẽ tự động thêm (0đ) vào đơn mua hàng kế tiếp của bạn, hoặc đọc mã ở trên khi ghé kho Tubu');
    expect(GIFT_ATTACH_HINT).toContain('Tự động thêm (0đ) vào đơn mua hàng kế tiếp');
    for (const t of [WAREHOUSE_ONLY_LABEL, WAREHOUSE_PICKUP_DONE, GIFT_ATTACH_HINT, warehouseConfirmText(null)]) expect(t).not.toMatch(/chỉ nhận tại kho|không giao tận nhà/i);
  });
});

describe('sortRedemptions', () => {
  const r = (id: string, status: string, createdAt: string, couponCode: string | null = null) => ({ id, status, createdAt, couponCode });
  const list = [r('old', 'FULFILLED', '2026-10-01'), r('new', 'FULFILLED', '2026-10-05', 'REWARD-X'), r('mid', 'FULFILLED', '2026-10-09'), r('ready', 'READY', '2026-09-01')];
  it('chờ nhận trước, rồi mới nhất trước', () => {
    expect(sortRedemptions(list).map((x) => x.id)).toEqual(['ready', 'mid', 'new', 'old']);
  });
  it('mã vừa đổi lên đầu nhóm còn lại', () => {
    expect(sortRedemptions(list, 'REWARD-X').map((x) => x.id)).toEqual(['ready', 'new', 'mid', 'old']);
    expect(sortRedemptions(list, 'KHÔNG-CÓ').map((x) => x.id)).toEqual(['ready', 'mid', 'new', 'old']);
  });
});

describe('rewardsGuideCopy.earnItems', () => {
  it('điểm danh và nhiệm vụ nói rõ cần đăng nhập Zalo (khách vãng lai không nhận Điểm Xanh từ hai nguồn này)', () => {
    const [purchase, checkIn, garden] = rewardsGuideCopy.earnItems;
    expect(purchase).not.toContain('Zalo');
    expect(checkIn).toContain('đăng nhập Zalo');
    expect(garden).toContain('đăng nhập Zalo');
  });
});

describe('thẻ quà gọn: một viên ngắn, câu dài vào sheet chi tiết', () => {
  const n = (x: number) => x.toLocaleString('vi-VN');
  const base = { kind: 'VOUCHER' as const, label: null, stockRemaining: null, soldOut: false, description: null, claimInstructions: null };

  it('viên theo thứ tự: trùng quyền lợi hạng → tồn kho → quà hiện vật → nhãn admin; hết hàng thì không có viên', () => {
    expect(rewardPill({ ...base, stockRemaining: 3, label: 'Mới' }, { covered: true, formatNumber: n })).toBe(REWARD_COVERED_PILL);
    expect(rewardPill({ ...base, kind: 'SEED_PACK', stockRemaining: 1200 }, { covered: false, formatNumber: n })).toBe('Còn 1.200');
    expect(rewardPill({ ...base, kind: 'GIFT' }, { covered: false, formatNumber: n })).toBe(REWARD_WAREHOUSE_PILL);
    expect(rewardPill({ ...base, label: 'Phổ biến' }, { covered: false, formatNumber: n })).toBe('Phổ biến');
    expect(rewardPill(base, { covered: false, formatNumber: n })).toBeNull();
    expect(rewardPill({ ...base, soldOut: true, stockRemaining: 0 }, { covered: true, formatNumber: n })).toBeNull();
  });

  it('dòng chi tiết: mô tả, ghi chú hạng, cách nhận quà hiện vật, hướng dẫn, tồn kho; bỏ dòng rỗng', () => {
    expect(
      rewardDetailLines(
        { ...base, kind: 'SEED_PACK', description: 'Hạt rau mầm', claimInstructions: 'Mang mã tới quầy', stockRemaining: 3 },
        { freeNote: null, formatNumber: n },
      ),
    ).toEqual(['Hạt rau mầm', WAREHOUSE_ONLY_LABEL, 'Mang mã tới quầy', 'Còn 3 phần quà']);
    expect(rewardDetailLines({ ...base, description: '  ' }, { freeNote: null, formatNumber: n })).toEqual([]);
    expect(rewardDetailLines(base, { freeNote: 'Hạng X đã được miễn phí giao hàng', formatNumber: n })).toEqual(['Hạng X đã được miễn phí giao hàng']);
  });

  it('nhãn admin không mất: viên trên thẻ là tồn kho, quà hiện vật hay trùng hạng thì nhãn thành dòng đầu của sheet; nhãn đang là viên thì không lặp', () => {
    type R = Parameters<typeof rewardDetailLines>[0] & Parameters<typeof rewardPill>[0];
    const pillOf = (r: R, freeNote: string | null) => rewardPill(r, { covered: freeNote !== null, formatNumber: n });
    const cases: Array<[R, string | null]> = [
      [{ ...base, label: 'Mới', stockRemaining: 5 }, null],
      [{ ...base, kind: 'GIFT', label: 'Mới' }, null],
      [{ ...base, label: 'Mới' }, 'Hạng X đã được miễn phí giao hàng'],
      [{ ...base, label: 'Mới' }, null],
    ];
    for (const [r, freeNote] of cases) {
      const shown = [pillOf(r, freeNote), ...rewardDetailLines(r, { freeNote, formatNumber: n })].filter((x) => x === 'Mới');
      expect(shown, JSON.stringify(r)).toEqual(['Mới']);
    }
    expect(rewardDetailLines({ ...base, label: 'Mới', stockRemaining: 5 }, { freeNote: null, formatNumber: n })[0]).toBe('Mới');
  });

  it('chữ ngắn không dùng thuật ngữ cấm', () => {
    for (const t of FORBIDDEN_TERMS) for (const s of [REWARD_COVERED_PILL, REWARD_WAREHOUSE_PILL]) expect(s).not.toMatch(t.pattern);
  });
});
