import { describe, it, expect } from 'vitest';
import * as walletRules from './wallet-rules';
import { GOODWILL_GIFT_LABEL } from '@tubutree/shared-types';
import { GOODWILL_WALLET_LABEL, walletTxLabel, formatWalletTxTime, walletNegativeNote, walletNegativeCheckoutReason } from './wallet-rules';

describe('rút Ví về ngân hàng đã bỏ', () => {
  it('không còn quy tắc rút', () => {
    expect(walletRules).not.toHaveProperty('canWithdraw');
  });
});

describe('đổi Ví sang xu đã ngừng (PD-3)', () => {
  it('không còn quy tắc đổi Ví → xu', () => {
    expect(walletRules).not.toHaveProperty('canConvertToXu');
  });
});

describe('walletTxLabel (sao kê Ví)', () => {
  it('mỗi loại biến động có nhãn tiếng Việt riêng', () => {
    expect(walletTxLabel('OPENING')).toBe('Số dư đầu kỳ');
    expect(walletTxLabel('ORDER_PAY')).toBe('Thanh toán đơn');
    expect(walletTxLabel('ORDER_REFUND')).toBe('Hoàn tiền đơn hàng');
    expect(walletTxLabel('WASTE_FEE_PAY')).toBe('Trả phí lấy tận nơi');
    expect(walletTxLabel('WASTE_FEE_REFUND')).toBe('Hoàn phí lấy tận nơi');
    expect(walletTxLabel('WITHDRAW')).toBe('Rút về ngân hàng');
    expect(walletTxLabel('WITHDRAW_REFUND')).toBe('Hoàn lệnh rút bị từ chối');
    expect(walletTxLabel('PIT_REFUND')).toBe('Hoàn thuế thu nhập cá nhân giữ dư');
    expect(walletTxLabel('COMMISSION_REVERSAL')).toBe('Thu hồi hoa hồng');
    // Dòng sao kê cũ của lần đổi Ví → xu trước khi xu gộp vào Điểm Xanh.
    expect(walletTxLabel('XU_CONVERT')).toBe('Đổi sang xu cũ (nay là Điểm Xanh)');
  });

  it('ORDER_REFUND tách theo nguồn từ lời reason API ghi', () => {
    expect(walletTxLabel('ORDER_REFUND', 'Hoàn tiền trả hàng đơn TT001')).toBe('Hoàn tiền trả hàng');
    expect(walletTxLabel('ORDER_REFUND', 'Hoàn tiền đơn TT002')).toBe('Hoàn tiền đơn hàng');
    expect(walletTxLabel('ORDER_REFUND', 'lý do lạ')).toBe('Hoàn tiền đơn hàng');
    expect(walletTxLabel('ORDER_REFUND', null)).toBe('Hoàn tiền đơn hàng');
    expect(walletTxLabel('ORDER_PAY', 'Thanh toán đơn TT003')).toBe('Thanh toán đơn');
  });

  it('loại mới BE thêm sau mà FE chưa biết → nhãn chung, không vỡ màn', () => {
    expect(walletTxLabel('SOMETHING_NEW')).toBe('Biến động ví');
  });

  it('tặng thiện chí (ADJUST, reason "Quà tặng từ Tubu Tree…") hiện nhãn quà; ADJUST khác giữ "Điều chỉnh"', () => {
    expect(GOODWILL_WALLET_LABEL).toBe(GOODWILL_GIFT_LABEL);
    expect(walletTxLabel('ADJUST', 'Quà tặng từ Tubu Tree')).toBe('Quà tặng từ Tubu Tree');
    expect(walletTxLabel('ADJUST', 'Quà tặng từ Tubu Tree · đơn TB1')).toBe('Quà tặng từ Tubu Tree');
    expect(walletTxLabel('ADJUST', 'Đối soát tay')).toBe('Điều chỉnh');
    expect(walletTxLabel('ADJUST', null)).toBe('Điều chỉnh');
    expect(walletTxLabel('CASHBACK', 'Quà tặng từ Tubu Tree')).toBe('Hoàn tiền sàn ngoài');
  });
});

describe('formatWalletTxTime', () => {
  it('dd/MM HH:mm theo giờ Việt Nam, không theo múi giờ máy', () => {
    const now = Date.parse('2026-11-01T00:00:00.000Z');
    expect(formatWalletTxTime('2026-10-05T01:07:00.000Z', now)).toBe('05/10 08:07');
    expect(formatWalletTxTime('2026-10-05T17:30:00.000Z', now)).toBe('06/10 00:30');
  });

  it('khác năm hiện tại (giờ VN) thì thêm năm', () => {
    const now = Date.parse('2027-01-01T03:00:00.000Z');
    expect(formatWalletTxTime('2026-10-05T01:07:00.000Z', now)).toBe('05/10/2026 08:07');
    expect(formatWalletTxTime('2026-12-31T16:59:00.000Z', now)).toBe('31/12/2026 23:59');
    expect(formatWalletTxTime('2026-12-31T17:00:00.000Z', now)).toBe('01/01 00:00');
  });
});

describe('Ví âm sau khi thu hồi hoa hồng đơn trả hàng', () => {
  it('chỉ giải thích khi số dư âm', () => {
    expect(walletNegativeNote(-50_000)).toContain('đang âm');
    expect(walletNegativeNote(-1)).not.toBeNull();
    expect(walletNegativeNote(0)).toBeNull();
    expect(walletNegativeNote(120_000)).toBeNull();
  });

  it('lời khoá nút trả bằng Ví nói rõ số âm và việc khách làm tiếp', () => {
    expect(walletNegativeCheckoutReason('50.000đ')).toBe(
      'Số dư Ví Tubu đang âm 50.000đ do thu hồi hoa hồng đơn trả hàng. Hãy chọn cách thanh toán khác, hoa hồng mới sẽ bù vào số âm.',
    );
  });
});
