import {
  GOMDON_CANCEL,
  GOMDON_CANCEL_NEEDS_ATTENTION,
  GOMDON_DELIVERED_STATUS,
  GOMDON_IN_TRANSIT_STATUSES,
  GOMDON_MANUAL_HANDLEABLE,
  GOMDON_PROBLEM_STATUSES,
  GOMDON_STATE,
  GOMDON_STATUS_TEXT,
  gomdonCustomerId,
  gomdonOwnsShipping,
  gomdonRank,
  gomdonStatusNumber,
  gomdonStatusText,
  isGomdonGoodsNotWithCarrier,
  isGomdonPickedUp,
  isGomdonTerminal,
  parseGomdonCustomerId,
} from './gomdon-status';

const ALL_CODES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

describe('gomdon-status: bảng mã Gomdon ↔ trạng thái đơn', () => {
  it('đủ 12 mã, mỗi mã có chữ; mã lạ không ném mà ghi rõ số', () => {
    expect(Object.keys(GOMDON_STATUS_TEXT).map(Number).sort((a, b) => a - b)).toEqual(ALL_CODES);
    for (const c of ALL_CODES) expect(gomdonStatusText(c)).toBe(GOMDON_STATUS_TEXT[c]);
    expect(gomdonStatusText(99)).toBe('Trạng thái 99');
    expect(gomdonStatusText(0)).toBe('Trạng thái 0');
  });

  it('mọi mã đều thuộc đúng một nhóm: tạo đơn (1), huỷ/lỗi/hoàn, đang đi, đã giao, hoặc lấy-không-được (10)', () => {
    const groups = (c: number) =>
      [c === 1 || c === 10, GOMDON_IN_TRANSIT_STATUSES.has(c), c === GOMDON_DELIVERED_STATUS, GOMDON_PROBLEM_STATUSES.has(c)].filter(Boolean).length;
    // 10 vừa là "lấy không thành công" vừa nằm trong nhóm lỗi: chỉ 10 được thuộc hai nhóm.
    for (const c of ALL_CODES) expect(groups(c)).toBe(c === 10 ? 2 : 1);
    expect([...GOMDON_IN_TRANSIT_STATUSES].sort()).toEqual([3, 4, 5]);
    expect(GOMDON_DELIVERED_STATUS).toBe(7);
    expect([...GOMDON_PROBLEM_STATUSES].sort((a, b) => a - b)).toEqual([2, 6, 8, 9, 10, 11, 12]);
  });

  it('gomdonStatusNumber: chỉ chuỗi toàn chữ số là mã Gomdon; trạng thái nội bộ, rỗng, số âm, số thập phân, chữ lẫn số → null', () => {
    expect(gomdonStatusNumber('7')).toBe(7);
    expect(gomdonStatusNumber('12')).toBe(12);
    for (const v of [null, undefined, '', 'CREATING', 'NEEDS_MANUAL_CHECK', '-1', '3.5', '7a', ' 7', '7 ', '0x7']) expect(gomdonStatusNumber(v)).toBeNull();
  });

  it('gomdonRank: webhook không bao giờ lùi trạng thái (thứ tự tạo < lấy không được < đã lấy < chở < đi giao < hoàn < mốc cuối)', () => {
    expect(gomdonRank('1')).toBeLessThan(gomdonRank('10'));
    expect(gomdonRank('10')).toBeLessThan(gomdonRank('3'));
    expect(gomdonRank('3')).toBeLessThan(gomdonRank('4'));
    expect(gomdonRank('4')).toBeLessThan(gomdonRank('5'));
    // giao thất bại (11) cùng bậc đi giao (5): có thể giao lại, so tiếp theo thời gian
    expect(gomdonRank('11')).toBe(gomdonRank('5'));
    expect(gomdonRank('5')).toBeLessThan(gomdonRank('6'));
    expect(gomdonRank('6')).toBeLessThan(gomdonRank('12'));
    expect(gomdonRank('12')).toBeLessThan(gomdonRank('7'));
    for (const c of ['2', '7', '8', '9']) expect(gomdonRank(c)).toBe(gomdonRank('7'));
  });

  it('gomdonRank: trạng thái nội bộ, rỗng, mã không có trong bảng → 0 (thấp hơn mọi mã thật, mọi webhook đều ghi đè được)', () => {
    for (const v of [null, undefined, '', 'AWAITING_PAYMENT', 'CREATING', 'FAILED', '0', '13', '99']) expect(gomdonRank(v)).toBe(0);
    for (const c of ALL_CODES) expect(gomdonRank(String(c))).toBeGreaterThan(0);
  });

  it('isGomdonTerminal: chỉ 2/7/8/9 là mốc cuối; 6 (đang hoàn), 10, 11, 12 còn đổi được', () => {
    for (const c of ['2', '7', '8', '9']) expect(isGomdonTerminal(c)).toBe(true);
    for (const c of ['1', '3', '4', '5', '6', '10', '11', '12', 'CREATING', null, undefined, '']) expect(isGomdonTerminal(c)).toBe(false);
  });

  it('isGomdonPickedUp: bưu tá đã cầm hàng = mọi mã số trừ 1, 2, 10; trạng thái nội bộ và rỗng chưa cầm', () => {
    for (const c of ['3', '4', '5', '6', '7', '8', '9', '11', '12']) expect(isGomdonPickedUp(c)).toBe(true);
    for (const c of ['1', '2', '10', 'CREATING', 'FAILED', 'MANUAL_HANDLED', '', null, undefined]) expect(isGomdonPickedUp(c)).toBe(false);
  });

  it('isGomdonGoodsNotWithCarrier: chỉ 8 (đã hoàn kho) và 9 (hỏng/mất)', () => {
    expect(isGomdonGoodsNotWithCarrier('8')).toBe(true);
    expect(isGomdonGoodsNotWithCarrier('9')).toBe(true);
    for (const c of ['6', '7', '12', '2', '08', ' 8', 'CREATING', '', null, undefined]) expect(isGomdonGoodsNotWithCarrier(c)).toBe(false);
  });

  it('GOMDON_MANUAL_HANDLEABLE: gồm lỗi/huỷ/hoàn/hỏng, KHÔNG gồm vận đơn đang chạy bình thường, đang tạo hay chờ trả tiền', () => {
    for (const s of ['FAILED', 'NOT_CONFIGURED', 'NEEDS_MANUAL_CHECK', '2', '6', '8', '9', '10', '11', '12']) expect(GOMDON_MANUAL_HANDLEABLE).toContain(s);
    for (const s of ['1', '3', '4', '5', '7', 'CREATING', 'AWAITING_PAYMENT', 'MANUAL_HANDLED']) expect(GOMDON_MANUAL_HANDLEABLE).not.toContain(s);
  });

  it('GOMDON_CANCEL_NEEDS_ATTENTION: huỷ lỗi và quá muộn cần người; đã huỷ, không cần huỷ, đã xử lý tay thì không', () => {
    expect([...GOMDON_CANCEL_NEEDS_ATTENTION].sort()).toEqual([GOMDON_CANCEL.FAILED, GOMDON_CANCEL.TOO_LATE].sort());
    for (const s of [GOMDON_CANCEL.CANCELLED, GOMDON_CANCEL.NOT_NEEDED, GOMDON_CANCEL.MANUAL_HANDLED]) expect(GOMDON_CANCEL_NEEDS_ATTENTION).not.toContain(s);
  });
});

describe('gomdon-status: order_customer_id (Gomdon kiểm trùng cả với vận đơn đã huỷ)', () => {
  it('lần đầu giữ nguyên mã đơn; lần tạo lại thứ n thêm hậu tố -R<n>; số lần null/0/âm/undefined coi như lần đầu', () => {
    expect(gomdonCustomerId('TUBU-1', 0)).toBe('TUBU-1');
    expect(gomdonCustomerId('TUBU-1', null)).toBe('TUBU-1');
    expect(gomdonCustomerId('TUBU-1', undefined)).toBe('TUBU-1');
    expect(gomdonCustomerId('TUBU-1', -2)).toBe('TUBU-1');
    expect(gomdonCustomerId('TUBU-1', 1)).toBe('TUBU-1-R1');
    expect(gomdonCustomerId('TUBU-1', 12)).toBe('TUBU-1-R12');
  });

  it('parse là ngược của gomdonCustomerId với mọi số lần 0..9999', () => {
    for (const n of [0, 1, 2, 9, 10, 99, 100, 9999]) {
      expect(parseGomdonCustomerId(gomdonCustomerId('TUBU-ABC', n))).toEqual({ code: 'TUBU-ABC', attempt: n });
    }
  });

  it('mã đơn tự có dấu gạch và chữ R vẫn tách đúng: chỉ hậu tố -R<1-4 số> ở CUỐI mới là số lần tạo lại', () => {
    expect(parseGomdonCustomerId('TUBU-R7-R2')).toEqual({ code: 'TUBU-R7', attempt: 2 });
    expect(parseGomdonCustomerId('TUBU-R7')).toEqual({ code: 'TUBU', attempt: 7 });
    expect(parseGomdonCustomerId('TUBU-R12345')).toEqual({ code: 'TUBU-R12345', attempt: 0 });
    expect(parseGomdonCustomerId('TUBU-Rx')).toEqual({ code: 'TUBU-Rx', attempt: 0 });
    expect(parseGomdonCustomerId('TUBU-R')).toEqual({ code: 'TUBU-R', attempt: 0 });
    expect(parseGomdonCustomerId('-R1')).toEqual({ code: '-R1', attempt: 0 });
    expect(parseGomdonCustomerId('')).toEqual({ code: '', attempt: 0 });
  });
});

describe('gomdon-status: gomdonOwnsShipping (Gomdon là nguồn duy nhất của vận chuyển khi vận đơn còn sống)', () => {
  const live = { gomdonOrderId: 'g-1', gomdonPartnerCode: null, gomdonStatus: '3', gomdonCancelStatus: null };

  it('có mã Gomdon (id hoặc mã đối tác) và chưa huỷ → Gomdon sở hữu', () => {
    expect(gomdonOwnsShipping(live)).toBe(true);
    expect(gomdonOwnsShipping({ ...live, gomdonOrderId: null, gomdonPartnerCode: 'P-1' })).toBe(true);
    expect(gomdonOwnsShipping({ ...live, gomdonStatus: '7' })).toBe(true);
  });

  it('không có mã nào (null, rỗng, thiếu trường) → không sở hữu dù trạng thái là mã số', () => {
    expect(gomdonOwnsShipping({ ...live, gomdonOrderId: null })).toBe(false);
    expect(gomdonOwnsShipping({ ...live, gomdonOrderId: '' })).toBe(false);
    expect(gomdonOwnsShipping({ gomdonStatus: '3' })).toBe(false);
    expect(gomdonOwnsShipping({})).toBe(false);
  });

  it('Gomdon báo huỷ (2), admin đã xử lý tay, hay huỷ vận đơn xong → hết sở hữu', () => {
    expect(gomdonOwnsShipping({ ...live, gomdonStatus: '2' })).toBe(false);
    expect(gomdonOwnsShipping({ ...live, gomdonStatus: GOMDON_STATE.MANUAL_HANDLED })).toBe(false);
    expect(gomdonOwnsShipping({ ...live, gomdonCancelStatus: GOMDON_CANCEL.CANCELLED })).toBe(false);
  });

  it('huỷ lỗi/quá muộn/không cần huỷ (vận đơn còn sống hoặc chưa có) không làm mất quyền sở hữu', () => {
    for (const s of [GOMDON_CANCEL.FAILED, GOMDON_CANCEL.TOO_LATE, GOMDON_CANCEL.NOT_NEEDED]) {
      expect(gomdonOwnsShipping({ ...live, gomdonCancelStatus: s })).toBe(true);
    }
  });
});
