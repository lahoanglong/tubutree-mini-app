import { isWeakPhoneConfirm } from './external-claim.rules';
import {
  orderPhoneMatch,
  parseOrderPhoneForMatch,
  phoneMatchesOrderMask,
  recipientLast4MatchesOrder,
  recipientLast4VerifiedDigits,
  recipientPhoneHint,
  recipientPhoneMatchesOrder,
  recipientPhoneVerifiedDigits,
  visibleDigits,
  type OrderPhoneMatch,
} from './order-phone-match';

const USER = '0981234526';

describe('parseOrderPhoneForMatch + phoneMatchesOrderMask: SĐT che số trên đơn sàn (W42)', () => {
  const rows: [raw: unknown, kind: 'FULL' | 'MASK' | 'NONE', match: OrderPhoneMatch, why: string][] = [
    ['0981234526', 'FULL', 'MATCH', 'số đầy đủ khớp'],
    ['+84981234526', 'FULL', 'MATCH', '+84 chuẩn hoá về 0'],
    ['84981234526', 'FULL', 'MATCH', '84 chuẩn hoá về 0'],
    ['0981 234 526', 'FULL', 'MATCH', 'khoảng trắng bị bỏ'],
    ['0981234527', 'FULL', 'MISMATCH', 'số đầy đủ khác 1 số'],
    ['098*****26', 'MASK', 'MATCH', 'Shopee: 3 đầu + 2 cuối'],
    ['******26', 'MASK', 'MATCH', 'chỉ 2 số cuối'],
    ['+84******26', 'MASK', 'MATCH', '+84 rồi che, chỉ đuôi'],
    ['84******26', 'MASK', 'MATCH', '84 rồi che'],
    ['09*****126', 'MASK', 'MISMATCH', '3 số cuối 126 khác 526'],
    ['098*****27', 'MASK', 'MISMATCH', '2 số cuối khác'],
    ['091*****26', 'MASK', 'MISMATCH', 'đầu số khác theo vị trí'],
    ['0912*26', 'MASK', 'MISMATCH', 'cụm đầu (không đủ 10 ký tự) khác đầu SĐT'],
    ['0981234*26', 'MASK', 'MATCH', 'che 1 số ở giữa, đúng vị trí'],
    ['098xxxxx26', 'MASK', 'MATCH', 'x là dấu che'],
    ['098•••••26', 'MASK', 'MATCH', '• là dấu che'],
    ['098●●●●●26', 'MASK', 'MATCH', '● là dấu che'],
    ['(098) ***-**26', 'MASK', 'MATCH', 'ngoặc, gạch, khoảng trắng bị bỏ'],
    ['981*****26', 'MASK', 'MATCH', 'cụm đầu không bắt đầu bằng 0: chỉ tin đuôi'],
    ['***26', 'MASK', 'MATCH', 'đuôi 2 số, phần che ngắn'],
    ['*******6', 'NONE', 'NO_DATA', 'đuôi 1 số không đủ tin'],
    ['098*****2', 'NONE', 'NO_DATA', 'đuôi 1 số không đủ tin'],
    ['09812345**', 'NONE', 'NO_DATA', 'che đuôi: không có đuôi để so'],
    ['*********', 'NONE', 'NO_DATA', 'che hết'],
    ['', 'NONE', 'NO_DATA', 'rỗng'],
    [null, 'NONE', 'NO_DATA', 'null'],
    [undefined, 'NONE', 'NO_DATA', 'undefined'],
    [981234526, 'NONE', 'NO_DATA', 'không phải chuỗi'],
    ['   ', 'NONE', 'NO_DATA', 'chỉ khoảng trắng'],
    ['09812345*2611', 'NONE', 'NO_DATA', 'cụm đầu + đuôi dài hơn 10 số'],
    ['+1******26', 'NONE', 'NO_DATA', 'mã quốc gia khác 84'],
    ['09*+****26', 'NONE', 'NO_DATA', '+ nằm giữa'],
    ['098*****26abc', 'NONE', 'NO_DATA', 'ký tự lạ'],
    ['0981234526*', 'NONE', 'NO_DATA', 'nhiều ký tự hơn một SĐT, đuôi rỗng'],
    ['123', 'NONE', 'NO_DATA', 'không phải SĐT, không có dấu che'],
  ];

  it.each(rows)('%p → %s / %s (%s)', (raw, kind, match) => {
    const p = parseOrderPhoneForMatch(raw);
    expect(p.kind).toBe(kind);
    expect(phoneMatchesOrderMask(USER, p)).toBe(match);
  });

  it('có ít nhất 25 dòng kiểm', () => {
    expect(rows.length).toBeGreaterThanOrEqual(25);
  });

  it('mẫu che giữ vị trí khi dài đúng 10 ký tự, không thì lưu dạng cụm đầu*đuôi', () => {
    expect(parseOrderPhoneForMatch('098*****26')).toEqual({ kind: 'MASK', lead: '098', tail: '26', positional: '098*****26', mask: '098*****26' });
    expect(parseOrderPhoneForMatch('+84******26')).toEqual({ kind: 'MASK', lead: '0', tail: '26', positional: null, mask: '0*26' });
    expect(parseOrderPhoneForMatch('981*****26')).toEqual({ kind: 'MASK', lead: '', tail: '26', positional: null, mask: '*26' });
  });

  it('84 không có + và ngắn hơn 84 + 9 ký tự: có thể là số nội địa mất số 0 đầu, chỉ tin đuôi; đủ 11 ký tự thì là mã nước', () => {
    expect(parseOrderPhoneForMatch('843****26')).toEqual({ kind: 'MASK', lead: '', tail: '26', positional: null, mask: '*26' });
    expect(phoneMatchesOrderMask('0843123426', parseOrderPhoneForMatch('843****26'))).toBe('MATCH');
    expect(parseOrderPhoneForMatch('84981****26')).toMatchObject({ kind: 'MASK', positional: '0981****26' });
    expect(phoneMatchesOrderMask(USER, parseOrderPhoneForMatch('84981****26'))).toBe('MATCH');
    expect(phoneMatchesOrderMask('0912345626', parseOrderPhoneForMatch('84981****26'))).toBe('MISMATCH');
  });

  it('0084 đầu chuỗi che là mã nước (W44): 0084*****526 thành 0*****526, chỉ tin đuôi; số đầy đủ 0084… vẫn NONE như trước', () => {
    expect(parseOrderPhoneForMatch('0084*****526')).toEqual({ kind: 'MASK', lead: '0', tail: '526', positional: null, mask: '0*526' });
    expect(phoneMatchesOrderMask(USER, parseOrderPhoneForMatch('0084*****526'))).toBe('MATCH');
    expect(phoneMatchesOrderMask('0912345527', parseOrderPhoneForMatch('0084*****526'))).toBe('MISMATCH');
    expect(parseOrderPhoneForMatch('0084981***526')).toMatchObject({ kind: 'MASK', positional: '0981***526' });
    expect(phoneMatchesOrderMask(USER, parseOrderPhoneForMatch('0084 981 *** 526'))).toBe('MATCH');
    expect(parseOrderPhoneForMatch('0084981234526')).toEqual({ kind: 'NONE' });
    expect(parseOrderPhoneForMatch('+0084*****526')).toEqual({ kind: 'NONE' });
  });

  it('SĐT khách thiếu hoặc sai dạng: NO_DATA, không bao giờ MISMATCH', () => {
    for (const u of [null, undefined, '', 'abc', '12345']) {
      expect(phoneMatchesOrderMask(u, parseOrderPhoneForMatch('098*****27'))).toBe('NO_DATA');
    }
    expect(phoneMatchesOrderMask('+84981234526', parseOrderPhoneForMatch('098*****26'))).toBe('MATCH');
  });

  it('mẫu đã lưu ở external_orders.phoneMask đối chiếu lại đúng như lúc ingest', () => {
    for (const raw of ['098*****26', '+84******26', '981*****26', '09*****126']) {
      const p = parseOrderPhoneForMatch(raw);
      if (p.kind !== 'MASK') throw new Error(raw);
      expect(orderPhoneMatch(USER, { phone: null, phoneMask: p.mask })).toBe(phoneMatchesOrderMask(USER, p));
    }
  });

  it('orderPhoneMatch: số đầy đủ thắng mẫu che; không có gì → NO_DATA', () => {
    expect(orderPhoneMatch(USER, { phone: '0981234526', phoneMask: '098*****27' })).toBe('MATCH');
    expect(orderPhoneMatch(USER, { phone: '0911111111', phoneMask: '098*****26' })).toBe('MISMATCH');
    expect(orderPhoneMatch(USER, { phone: null, phoneMask: null })).toBe('NO_DATA');
    expect(orderPhoneMatch(USER, { phone: null })).toBe('NO_DATA');
  });

  it('W44: số đầy đủ trong phoneMask (từ hồ sơ khách) chỉ nâng lên MATCH; lệch thì NO_DATA (REVIEW), không MISMATCH (từ chối, tính khoá)', () => {
    expect(orderPhoneMatch(USER, { phone: null, phoneMask: '0981234526' })).toBe('MATCH');
    expect(orderPhoneMatch(USER, { phone: null, phoneMask: '0911111111' })).toBe('NO_DATA');
    expect(orderPhoneMatch(USER, { phone: null, phoneMask: '098*****27' })).toBe('MISMATCH');
    expect(orderPhoneMatch(USER, { phone: '0911111111', phoneMask: null })).toBe('MISMATCH');
  });

  it('visibleDigits: FULL thắng mọi mẫu che, mẫu nhiều số hơn thắng', () => {
    const full = visibleDigits(parseOrderPhoneForMatch('0981234526'));
    const lead3 = visibleDigits(parseOrderPhoneForMatch('098*****26'));
    const tail2 = visibleDigits(parseOrderPhoneForMatch('******26'));
    expect(full).toBeGreaterThan(lead3);
    expect(lead3).toBe(5);
    expect(tail2).toBe(2);
    expect(visibleDigits(parseOrderPhoneForMatch('*********'))).toBe(0);
  });
});

describe('recipientLast4MatchesOrder: 4 số cuối SĐT người nhận (W46)', () => {
  const rows: [order: { phone: string | null; phoneMask?: string | null }, last4: string, ok: boolean, why: string][] = [
    [{ phone: null, phoneMask: '0*26' }, '8326', true, 'Shopee 0*26: 2 số đuôi khớp'],
    [{ phone: null, phoneMask: '0*26' }, '8327', false, 'Shopee 0*26: đuôi khác'],
    [{ phone: null, phoneMask: '098*****26' }, '1126', true, 'Shopee 3 đầu + 2 cuối: chỉ so đuôi trong 4 số cuối'],
    [{ phone: null, phoneMask: '******526' }, '4526', true, 'TikTok 3 số đuôi khớp'],
    [{ phone: null, phoneMask: '******526' }, '4527', false, 'TikTok 3 số đuôi: số cuối khác'],
    [{ phone: null, phoneMask: '******526' }, '4626', false, 'TikTok 3 số đuôi: số giữa khác'],
    [{ phone: null, phoneMask: '0981234*26' }, '4926', true, 'mẫu theo vị trí: 4 số cuối là 4*26, số bị che nhận mọi giá trị'],
    [{ phone: null, phoneMask: '0981234*26' }, '5926', false, 'mẫu theo vị trí: số thứ 7 nhìn thấy (4) phải khớp'],
    [{ phone: null, phoneMask: '098123*526' }, '3526', true, 'mẫu theo vị trí: dấu che nằm trong 4 số cuối thì bỏ qua'],
    [{ phone: '0987654321', phoneMask: null }, '4321', true, 'Lazada số đầy đủ khớp 4 số cuối'],
    [{ phone: '0987654321', phoneMask: null }, '9921', false, 'Lazada số đầy đủ: 2 số cuối đúng chưa đủ'],
    [{ phone: '0987654321', phoneMask: '******26' }, '4321', true, 'có số đầy đủ thì không xét mẫu che'],
    [{ phone: null, phoneMask: '*********' }, '1234', false, 'che hết: không có gì để so'],
    [{ phone: null, phoneMask: null }, '1234', false, 'không có SĐT'],
    [{ phone: null, phoneMask: '0*26' }, '826', false, 'không đủ 4 số'],
    [{ phone: null, phoneMask: '0*26' }, '83a6', false, 'có ký tự không phải số'],
    [{ phone: null, phoneMask: '0*26' }, ' 8326', false, 'khoảng trắng không được tự cắt ở đây (DTO đã kiểm)'],
  ];
  it.each(rows)('%j + %s → %s (%s)', (order, last4, ok) => {
    expect(recipientLast4MatchesOrder(last4, order)).toBe(ok);
  });
});

describe('recipientLast4VerifiedDigits: bao nhiêu số trong 4 số cuối khách TỰ chứng minh (số được so trừ 2 số cuối gợi ý đã lộ, W66)', () => {
  const mask = (phoneMask: string | null, phone: string | null = null) => ({ phone, phoneMask });
  it.each([
    ['số đầy đủ (Lazada, TikTok có số): so 4, gợi ý đã lộ 2', mask(null, '0987654321'), 2],
    ['mẫu che chỉ có đuôi 2 số (Shopee 0*26): gợi ý lộ cả 2', mask('0*26'), 0],
    ['mẫu che chỉ có đuôi 2 số, nhiều dấu * (******26): gợi ý lộ cả 2', mask('******26'), 0],
    ['mẫu che chỉ có đuôi 3 số (TikTok ******526): gợi ý lộ 26, còn 1', mask('******526'), 1],
    ['mẫu che chỉ có đuôi 4 số (******4526): gợi ý lộ 26, còn 2', mask('******4526'), 2],
    ['mẫu vị trí 098*****11: chỉ 2 số nằm trong 4 vị trí cuối, gợi ý lộ cả 2', mask('098*****11'), 0],
    ['mẫu vị trí 0981234*26: 3 số nằm trong 4 vị trí cuối, gợi ý lộ 26, còn 1', mask('0981234*26'), 1],
    ['mẫu vị trí 09*****526: gợi ý lộ 26 nên nhập x526 chỉ chứng minh 1 số', mask('09*****526'), 1],
    ['mẫu vị trí lộ đủ 4 số cuối (098123**** không có đuôi → không so được)', mask('098123****'), 0],
    ['mẫu vị trí lộ đủ 4 số cuối (09812*4526): gợi ý lộ 26, còn 2', mask('09812*4526'), 2],
    ['không có SĐT nào', mask(null), 0],
    ['che hết', mask('**********'), 0],
    ['đuôi 1 số: dưới ngưỡng so', mask('*********6'), 0],
  ])('%s → %i', (_label, order, expected) => {
    expect(recipientLast4VerifiedDigits(order)).toBe(expected);
  });
  it('số đầy đủ (phone) thắng mẫu che (phoneMask) như recipientLast4MatchesOrder', () => {
    expect(recipientLast4VerifiedDigits({ phone: '0987654321', phoneMask: '0*26' })).toBe(2);
  });
  it('chỉ khi so được ít nhất 1 số thì mới có thể khớp: 0 số → recipientLast4MatchesOrder luôn false', () => {
    expect(recipientLast4VerifiedDigits(mask(null))).toBe(0);
    expect(recipientLast4MatchesOrder('1234', mask(null))).toBe(false);
  });
});

describe('R52: nhập đủ 10 số SĐT người nhận + gợi ý đã che', () => {
  const full = { phone: '0981234526', phoneMask: null };
  const shopee = { phone: null, phoneMask: '******26' };
  const lead = { phone: null, phoneMask: '098*****26' };

  it('khớp khi 10 số đúng mọi số đơn có; sai một số nhìn thấy là không khớp', () => {
    expect(recipientPhoneMatchesOrder('0981234526', full)).toBe(true);
    expect(recipientPhoneMatchesOrder('0981234527', full)).toBe(false);
    // Shopee chỉ 2 số cuối: số nào đúng 2 số cuối cũng khớp (chủ chốt tự cộng, chặn chiếm mã bằng tranh chấp).
    expect(recipientPhoneMatchesOrder('0912000026', shopee)).toBe(true);
    expect(recipientPhoneMatchesOrder('0912000027', shopee)).toBe(false);
    expect(recipientPhoneMatchesOrder('0981111126', lead)).toBe(true);
    expect(recipientPhoneMatchesOrder('0971111126', lead)).toBe(false);
  });
  it('chuỗi không phải SĐT 10 số thì không khớp', () => {
    expect(recipientPhoneMatchesOrder('4526', full)).toBe(false);
    expect(recipientPhoneMatchesOrder('abc', shopee)).toBe(false);
  });
  it('số chữ số khách tự chứng minh = số được so trừ số gợi ý đã lộ: đầy đủ 6, Shopee 0, đầu số + 2 số cuối chỉ còn 1', () => {
    expect(recipientPhoneVerifiedDigits(full)).toBe(6);
    expect(recipientPhoneVerifiedDigits(shopee)).toBe(0);
    // `098*****26`: gợi ý `09•• ••• •26` đã cho 4 trong 5 số được so, người chỉ có mã đơn đoán số thứ ba trúng 1/10.
    expect(recipientPhoneVerifiedDigits(lead)).toBe(1);
    expect(recipientPhoneVerifiedDigits({ phone: null, phoneMask: null })).toBe(0);
  });
  it('đơn che `098*****26`: nhập đủ 10 số đúng vẫn là xác nhận yếu (chờ CSKH), số đầy đủ thì không', () => {
    expect(isWeakPhoneConfirm(recipientPhoneVerifiedDigits(lead))).toBe(true);
    expect(isWeakPhoneConfirm(recipientPhoneVerifiedDigits(shopee))).toBe(true);
    expect(isWeakPhoneConfirm(recipientPhoneVerifiedDigits(full))).toBe(false);
  });
  it('gợi ý chỉ lộ tối đa 2 số đầu + 2 số cuối, không bao giờ cả số', () => {
    expect(recipientPhoneHint(full)).toBe('09•• ••• •26');
    expect(recipientPhoneHint(shopee)).toBe('•••• ••• •26');
    expect(recipientPhoneHint(lead)).toBe('09•• ••• •26');
    for (const o of [full, shopee, lead]) {
      const digits = (recipientPhoneHint(o) ?? '').replace(/\D/g, '');
      expect(digits.length).toBeLessThanOrEqual(4);
    }
  });
  it('đơn không có số đủ tin thì không gợi ý', () => {
    expect(recipientPhoneHint({ phone: null, phoneMask: null })).toBeNull();
    expect(recipientPhoneHint({ phone: null, phoneMask: '*******' })).toBeNull();
  });
});
