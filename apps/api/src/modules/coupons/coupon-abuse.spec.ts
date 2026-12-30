import {
  COUPON_ABUSE_DEFAULT_MODE,
  addressKey,
  couponAbuseModeOf,
  markDigest,
  marksOf,
  matchPriorRedemptions,
  phoneTail,
  type PriorRedemption,
} from './coupon-abuse';

const addr = (over: Record<string, unknown> = {}) => ({ recipient: 'A', phone: '0912345678', street: '12 ngõ 34 Cầu Giấy', ward: 'Dịch Vọng', district: 'Cầu Giấy', province: 'Hà Nội', ...over });
const prior = (userId: string, shipping: Record<string, unknown>): PriorRedemption => ({ userId, marks: marksOf(shipping) });

describe('địa chỉ sau khi gộp tỉnh: so theo mã, còn so được dấu cũ', () => {
  const hit = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    matchPriorRedemptions({ userId: 'u1', marks: marksOf(addr({ phone: '', ...a })) }, [prior('u2', addr({ phone: '', ...b }))], 1)?.matchedOn ?? null;

  it('cùng mã tỉnh, khác tên (đơn cũ ghi Bình Dương) vẫn trùng', () => {
    expect(hit({ province: 'Hồ Chí Minh', provinceCode: '84_VN129' }, { province: 'Bình Dương', provinceCode: '84_VN129' })).toBe('address');
  });
  it('đơn cũ mã 79 vẫn trùng theo tên', () => {
    expect(hit({ province: 'Hồ Chí Minh', provinceCode: '84_VN129' }, { province: 'Hồ Chí Minh', provinceCode: '79' })).toBe('address');
  });
  it('mã "00" không làm hai tỉnh khác nhau thành một', () => {
    expect(hit({ province: 'Hà Nội', provinceCode: '00' }, { province: 'Đà Nẵng', provinceCode: '00' })).toBeNull();
  });
});

describe('phoneTail', () => {
  it('mọi dạng gõ của một số ra cùng 9 số cuối', () => {
    for (const v of ['0912345678', '+84912345678', '84912345678', '091 234 5678', '0912.345.678']) expect([v, phoneTail(v)]).toEqual([v, '912345678']);
  });
  it('quá ngắn hoặc rỗng: null', () => {
    expect(phoneTail('')).toBeNull();
    expect(phoneTail(null)).toBeNull();
    expect(phoneTail('0912')).toBeNull();
  });
});

describe('addressKey', () => {
  it('bỏ dấu, hoa thường, khoảng trắng và dấu câu: hai cách viết một địa chỉ ra cùng dấu', () => {
    expect(addressKey(addr())).toBe(addressKey(addr({ street: '12 Ngo 34, Cau Giay', ward: 'DICH VONG', district: 'cầu giấy', province: 'Hà  Nội' })));
  });
  it('thiếu số nhà (hoặc quá ngắn) hay thiếu tỉnh: không đủ để kết luận, null', () => {
    expect(addressKey(addr({ street: '' }))).toBeNull();
    expect(addressKey(addr({ street: '12' }))).toBeNull();
    expect(addressKey(addr({ province: '' }))).toBeNull();
    expect(addressKey(null)).toBeNull();
  });
  it('khác số nhà hoặc khác phường thì khác dấu', () => {
    expect(addressKey(addr())).not.toBe(addressKey(addr({ street: '14 ngõ 34 Cầu Giấy' })));
    expect(addressKey(addr())).not.toBe(addressKey(addr({ ward: 'Mai Dịch' })));
  });
});

describe('matchPriorRedemptions', () => {
  const me = { userId: 'u1', marks: marksOf(addr()) };

  it('cùng SĐT ở tài khoản khác: trùng theo "phone"; mã một lần', () => {
    const m = matchPriorRedemptions(me, [prior('u2', addr({ street: 'khác hẳn 99 Lê Lợi', phone: '+84912345678' }))], 1);
    expect(m).toEqual({ matchedOn: 'phone', otherUsers: ['u2'] });
  });

  it('cùng địa chỉ khác SĐT: trùng theo "address"; cả hai: "both"', () => {
    expect(matchPriorRedemptions(me, [prior('u2', addr({ phone: '0987654321' }))], 1)?.matchedOn).toBe('address');
    expect(matchPriorRedemptions(me, [prior('u2', addr()), prior('u3', addr({ phone: '0987654321' }))], 1)?.matchedOn).toBe('both');
  });

  it('chính tài khoản này không tự trùng; khác SĐT khác địa chỉ: không trùng', () => {
    expect(matchPriorRedemptions(me, [prior('u1', addr())], 1)).toBeNull();
    expect(matchPriorRedemptions(me, [prior('u2', addr({ phone: '0987654321', street: '99 Lê Lợi', ward: 'Bến Nghé', district: 'Quận 1', province: 'Hồ Chí Minh' }))], 1)).toBeNull();
  });

  it('mã cho N lần: cần đủ N LƯỢT dùng của tài khoản khác trùng dấu (một tài khoản dùng đủ N lần cũng tính); danh sách tài khoản không lặp', () => {
    const p = [prior('u2', addr()), prior('u2', addr()), prior('u3', addr())];
    expect(matchPriorRedemptions(me, p.slice(0, 1), 2)).toBeNull();
    expect(matchPriorRedemptions(me, p.slice(0, 2), 2)?.otherUsers).toEqual(['u2']);
    expect(matchPriorRedemptions(me, p, 2)?.otherUsers).toEqual(['u2', 'u3']);
  });

  it('mã không giới hạn (perUserLimit ≤ 0) hoặc người đặt không có dấu nào: không có gì để lạm dụng', () => {
    expect(matchPriorRedemptions(me, [prior('u2', addr())], 0)).toBeNull();
    expect(matchPriorRedemptions({ userId: 'u1', marks: { phone: null, address: null } }, [prior('u2', addr())], 1)).toBeNull();
  });
});

describe('markDigest / mode', () => {
  it('dấu băm có khoá, ổn định, không chứa giá trị gốc, khác loại thì khác', () => {
    const a = markDigest('phone', '912345678', 'k');
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).toBe(markDigest('phone', '912345678', 'k'));
    expect(a).not.toBe(markDigest('address', '912345678', 'k'));
    expect(a).not.toBe(markDigest('phone', '912345678', 'k2'));
    expect(markDigest('phone', null)).toBeNull();
  });
  it('chế độ: chỉ nhận off/report/block; giá trị lạ về report (không tự bật chặn)', () => {
    expect(COUPON_ABUSE_DEFAULT_MODE).toBe('report');
    expect(couponAbuseModeOf('block')).toBe('block');
    expect(couponAbuseModeOf('off')).toBe('off');
    for (const bad of [undefined, null, '', 'BLOCK', true, 1]) expect(couponAbuseModeOf(bad)).toBe('report');
  });
});
