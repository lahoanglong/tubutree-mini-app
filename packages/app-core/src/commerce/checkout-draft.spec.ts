import { describe, expect, it } from 'vitest';
import { GIFT_WRAP_MESSAGE_MAX } from '@tubutree/shared-types';
import { resolveCheckoutAddressId, CHECKOUT_DRAFT_KEY, CHECKOUT_DRAFT_TTL_MS, draftAddressId, peekCheckoutDraft, saveCheckoutDraft, takeCheckoutDraft, type DraftStorageLike } from './checkout-draft';

function memory(): DraftStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
  };
}

const T0 = 1_700_000_000_000;

describe('checkout-draft — giữ lựa chọn thanh toán qua một lần sang giỏ sửa hàng', () => {
  it('ghi rồi đọc lại đúng địa chỉ và ghi chú; đọc xong là xoá (không rò sang lần mua sau)', () => {
    const s = memory();
    saveCheckoutDraft(s, 'u1', { addressId: 'a2', note: 'Giao giờ hành chính' }, T0);
    expect(s.map.has(`${CHECKOUT_DRAFT_KEY}:u1`)).toBe(true);
    expect(takeCheckoutDraft(s, 'u1', T0 + 60_000)).toEqual({ addressId: 'a2', note: 'Giao giờ hành chính' });
    expect(takeCheckoutDraft(s, 'u1', T0 + 61_000)).toBeNull();
    expect(s.map.size).toBe(0);
  });

  it('P-T1-501: giữ thêm gói quà, lời chúc, tick VAT và 4 ô hoá đơn qua một lần sang giỏ', () => {
    const s = memory();
    const invoice = { taxCode: '0312345678', companyName: 'Cty ABC', address: '1 Lê Lợi, Q.1', email: 'ketoan@abc.vn' };
    saveCheckoutDraft(s, 'u1', { addressId: 'a2', note: 'Giao sáng', giftWrap: true, giftMessage: 'Chúc mừng sinh nhật', wantInvoice: true, invoice }, T0);
    expect(takeCheckoutDraft(s, 'u1', T0 + 1000)).toEqual({ addressId: 'a2', note: 'Giao sáng', giftWrap: true, giftMessage: 'Chúc mừng sinh nhật', wantInvoice: true, invoice });
  });

  it('C-T-DRAFT-BYTES: không bật lấy hoá đơn thì 4 ô hoá đơn KHÔNG nằm trong sessionStorage (khi ghi) và bị bỏ (khi đọc nháp cũ)', () => {
    const s = memory();
    const invoice = { taxCode: '0312345678', companyName: 'Cty ABC', address: '1 Lê Lợi', email: 'kt@abc.vn' };
    saveCheckoutDraft(s, 'u1', { addressId: null, note: '', wantInvoice: false, invoice }, T0);
    const raw = s.map.get(`${CHECKOUT_DRAFT_KEY}:u1`)!;
    expect(raw).not.toContain('0312345678');
    expect(raw).not.toContain('kt@abc.vn');
    expect(JSON.parse(raw)).not.toHaveProperty('invoice');
    s.map.set(`${CHECKOUT_DRAFT_KEY}:u1`, JSON.stringify({ addressId: null, note: '', invoice, at: T0 }));
    expect(takeCheckoutDraft(s, 'u1', T0 + 1000)).toEqual({ addressId: null, note: '' });
  });

  it('P-T1-501: lời chúc cắt ở GIFT_WRAP_MESSAGE_MAX khi ghi và khi đọc (nháp sửa tay)', () => {
    const s = memory();
    saveCheckoutDraft(s, 'u1', { addressId: null, note: '', giftWrap: true, giftMessage: 'x'.repeat(GIFT_WRAP_MESSAGE_MAX + 50) }, T0);
    expect(JSON.parse(s.map.get(`${CHECKOUT_DRAFT_KEY}:u1`)!).giftMessage).toHaveLength(GIFT_WRAP_MESSAGE_MAX);
    s.map.set(`${CHECKOUT_DRAFT_KEY}:u1`, JSON.stringify({ addressId: null, note: '', giftWrap: true, giftMessage: 'y'.repeat(999), at: T0 }));
    expect(takeCheckoutDraft(s, 'u1', T0 + 1000)!.giftMessage).toHaveLength(GIFT_WRAP_MESSAGE_MAX);
  });

  it('C-T-DRAFT-BYTES-2: lời chúc chỉ được giữ khi đang bật gói quà (khi ghi và khi đọc)', () => {
    const s = memory();
    saveCheckoutDraft(s, 'u1', { addressId: null, note: '', giftWrap: false, giftMessage: 'chúc mừng' }, T0);
    expect(JSON.parse(s.map.get(`${CHECKOUT_DRAFT_KEY}:u1`)!)).not.toHaveProperty('giftMessage');
    s.map.set(`${CHECKOUT_DRAFT_KEY}:u1`, JSON.stringify({ addressId: null, note: '', giftMessage: 'còn sót', at: T0 }));
    expect(takeCheckoutDraft(s, 'u1', T0 + 1000)).toEqual({ addressId: null, note: '' });
  });

  it('P-T1-501: ô hoá đơn bị cắt theo trần từng ô; nháp cũ không có trường mới vẫn đọc được (không gói quà, không VAT)', () => {
    const s = memory();
    saveCheckoutDraft(s, 'u1', { addressId: null, note: '', wantInvoice: true, invoice: { taxCode: '1'.repeat(60), companyName: 'c'.repeat(400), address: 'a'.repeat(900), email: 'e'.repeat(400) } }, T0);
    const got = takeCheckoutDraft(s, 'u1', T0 + 1000)!;
    expect(got.invoice).toEqual({ taxCode: '1'.repeat(28), companyName: 'c'.repeat(255), address: 'a'.repeat(500), email: 'e'.repeat(254) });
    s.map.set(`${CHECKOUT_DRAFT_KEY}:u1`, JSON.stringify({ addressId: 'a1', note: 'n', at: T0 }));
    expect(takeCheckoutDraft(s, 'u1', T0 + 1000)).toEqual({ addressId: 'a1', note: 'n' });
  });

  it('P-T1-501: trường mới sai kiểu bị bỏ (không ném, không giữ rác); bản nháp vẫn mang địa chỉ và ghi chú', () => {
    const s = memory();
    s.map.set(`${CHECKOUT_DRAFT_KEY}:u1`, JSON.stringify({ addressId: 'a1', note: 'n', giftWrap: 'yes', giftMessage: 5, wantInvoice: 1, invoice: { taxCode: 1, companyName: null }, at: T0 }));
    expect(takeCheckoutDraft(s, 'u1', T0 + 1000)).toEqual({ addressId: 'a1', note: 'n' });
  });

  it('P-T1-501: không lưu SĐT hay địa chỉ giao (chỉ id địa chỉ) trong nháp mở rộng', () => {
    const s = memory();
    saveCheckoutDraft(s, 'u1', { addressId: 'a2', note: '', giftWrap: true, giftMessage: 'hi' }, T0);
    expect(Object.keys(JSON.parse(s.map.get(`${CHECKOUT_DRAFT_KEY}:u1`)!)).sort()).toEqual(['addressId', 'at', 'giftMessage', 'giftWrap', 'note']);
  });

  it('giỏ xem trước (peek, tubu-w75-03): đọc được mà không xoá, màn Thanh toán vẫn nhận đủ; quá hạn, tài khoản khác hay không bộ nhớ thì null', () => {
    const s = memory();
    saveCheckoutDraft(s, 'u1', { addressId: 'a2', note: 'x' }, T0);
    expect(peekCheckoutDraft(s, 'u1', T0 + 1_000)).toEqual({ addressId: 'a2', note: 'x' });
    expect(peekCheckoutDraft(s, 'u1', T0 + 2_000)?.addressId).toBe('a2');
    expect(peekCheckoutDraft(s, 'u2', T0)).toBeNull();
    expect(peekCheckoutDraft(s, 'u1', T0 + CHECKOUT_DRAFT_TTL_MS + 1)).toBeNull();
    expect(peekCheckoutDraft(null, 'u1', T0)).toBeNull();
    expect(s.map.size).toBe(1);
    expect(takeCheckoutDraft(s, 'u1', T0 + 3_000)).toEqual({ addressId: 'a2', note: 'x' });
  });

  it('theo tài khoản: tài khoản khác trên cùng tab không nhận lựa chọn của người trước, và nháp sót đó bị xoá (máy dùng chung)', () => {
    const s = memory();
    saveCheckoutDraft(s, 'u1', { addressId: 'a2', note: 'SĐT bảo vệ 0912345678' }, T0);
    expect(takeCheckoutDraft(s, 'u2', T0)).toBeNull();
    expect(s.map.size).toBe(0);
    saveCheckoutDraft(s, 'u1', { addressId: 'a2', note: '' }, T0);
    s.map.set('tubu_other_key', 'giữ');
    saveCheckoutDraft(s, 'u2', { addressId: 'b1', note: '' }, T0);
    expect([...s.map.keys()].sort()).toEqual([`${CHECKOUT_DRAFT_KEY}:u2`, 'tubu_other_key']);
    expect(takeCheckoutDraft(s, 'u2', T0)).toEqual({ addressId: 'b1', note: '' });
  });

  it('chưa có tài khoản hoặc không có bộ nhớ: không ghi, không đọc, không ném lỗi', () => {
    const s = memory();
    saveCheckoutDraft(s, undefined, { addressId: 'a1', note: '' }, T0);
    saveCheckoutDraft(null, 'u1', { addressId: 'a1', note: '' }, T0);
    expect(s.map.size).toBe(0);
    expect(takeCheckoutDraft(null, 'u1', T0)).toBeNull();
    expect(takeCheckoutDraft(s, null, T0)).toBeNull();
  });

  it('quá hạn 10 phút (hoặc mốc giờ ở tương lai) thì bỏ, và vẫn xoá khỏi bộ nhớ', () => {
    expect(CHECKOUT_DRAFT_TTL_MS).toBe(10 * 60_000);
    const s = memory();
    saveCheckoutDraft(s, 'u1', { addressId: 'a1', note: 'x' }, T0);
    expect(takeCheckoutDraft(s, 'u1', T0 + CHECKOUT_DRAFT_TTL_MS + 1)).toBeNull();
    expect(s.map.size).toBe(0);
    saveCheckoutDraft(s, 'u1', { addressId: 'a1', note: 'x' }, T0 + 5_000);
    expect(takeCheckoutDraft(s, 'u1', T0)).toBeNull();
    saveCheckoutDraft(s, 'u1', { addressId: 'a1', note: 'x' }, T0);
    expect(takeCheckoutDraft(s, 'u1', T0 + CHECKOUT_DRAFT_TTL_MS)).not.toBeNull();
  });

  it('dữ liệu hỏng hay lạ: JSON vỡ thì null; ghi chú cắt ở 500 ký tự; id địa chỉ quá dài bỏ; trường thừa (cách trả tiền) không được đọc lại', () => {
    const s = memory();
    s.map.set(`${CHECKOUT_DRAFT_KEY}:u1`, '{vỡ');
    expect(takeCheckoutDraft(s, 'u1', T0)).toBeNull();
    s.map.set(`${CHECKOUT_DRAFT_KEY}:u1`, JSON.stringify({ addressId: 'x'.repeat(65), note: 'n'.repeat(900), payment: 'ZALOPAY', at: T0 }));
    expect(takeCheckoutDraft(s, 'u1', T0)).toEqual({ addressId: null, note: 'n'.repeat(500) });
    s.map.set(`${CHECKOUT_DRAFT_KEY}:u1`, JSON.stringify({ addressId: 'a1', note: 3, payment: 'WALLET' }));
    expect(takeCheckoutDraft(s, 'u1', T0)).toBeNull();
  });

  it('bộ nhớ ném lỗi (Safari riêng tư): ghi và đọc đều im lặng', () => {
    const broken: DraftStorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    expect(() => saveCheckoutDraft(broken, 'u1', { addressId: 'a1', note: '' }, T0)).not.toThrow();
    expect(takeCheckoutDraft(broken, 'u1', T0)).toBeNull();
  });

  it('draftAddressId: chỉ trả địa chỉ còn trong sổ; đã bị xoá ở nơi khác thì null để dùng địa chỉ mặc định', () => {
    const book = [{ id: 'a1' }, { id: 'a2' }];
    expect(draftAddressId({ addressId: 'a2', note: '' }, book)).toBe('a2');
    expect(draftAddressId({ addressId: 'gone', note: '' }, book)).toBeNull();
    expect(draftAddressId({ addressId: null, note: '' }, book)).toBeNull();
    expect(draftAddressId(null, book)).toBeNull();
  });
});

describe('resolveCheckoutAddressId (W93)', () => {
  const A = { id: 'a1', isDefault: false };
  const B = { id: 'a2', isDefault: true };
  it('địa chỉ đang chọn còn trong sổ → giữ nguyên (null)', () => {
    expect(resolveCheckoutAddressId([A, B], 'a1', null)).toBeNull();
  });
  it('chưa chọn → địa chỉ mặc định; không có mặc định → địa chỉ đầu', () => {
    expect(resolveCheckoutAddressId([A, B], null, null)).toBe('a2');
    expect(resolveCheckoutAddressId([A, { id: 'a3' }], null, null)).toBe('a1');
  });
  it('địa chỉ đang chọn đã bị xoá → chọn lại mặc định (không kẹt id chết)', () => {
    expect(resolveCheckoutAddressId([A, B], 'gone', null)).toBe('a2');
  });
  it('bản nháp còn địa chỉ trong sổ thì ưu tiên nó; nháp trỏ địa chỉ đã xoá thì dùng mặc định', () => {
    expect(resolveCheckoutAddressId([A, B], null, { addressId: 'a1' } as never)).toBe('a1');
    expect(resolveCheckoutAddressId([A, B], null, { addressId: 'dead' } as never)).toBe('a2');
  });
  it('sổ rỗng → null', () => {
    expect(resolveCheckoutAddressId([], 'gone', null)).toBeNull();
    expect(resolveCheckoutAddressId([], null, null)).toBeNull();
  });
});
