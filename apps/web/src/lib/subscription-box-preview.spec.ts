import { describe, expect, it } from 'vitest';
import { boxPickProblem, estimateBoxCycle, walletChargePreview } from './subscription-box-preview';

describe('boxPickProblem', () => {
  it('2 tới 8 món hợp lệ; ngoài khoảng thì có câu nhắc', () => {
    expect(boxPickProblem(0)).toContain('ít nhất 2');
    expect(boxPickProblem(1)).toContain('ít nhất 2');
    expect(boxPickProblem(2)).toBeNull();
    expect(boxPickProblem(8)).toBeNull();
    expect(boxPickProblem(9)).toContain('tối đa 8');
  });
});

describe('estimateBoxCycle', () => {
  it('cộng đơn giá × số lượng, giảm làm tròn xuống đồng', () => {
    expect(estimateBoxCycle([{ variationId: 'a', unitPrice: 100_000, quantity: 2 }, { variationId: 'b', unitPrice: 33_333, quantity: 1 }], 0.12)).toEqual({ subtotal: 233_333, discount: 27_999, goods: 205_334 });
  });
  it('% âm hay 0 thì không giảm', () => {
    expect(estimateBoxCycle([{ variationId: 'a', unitPrice: 50_000, quantity: 1 }], -1).discount).toBe(0);
    expect(estimateBoxCycle([], 0.1)).toEqual({ subtotal: 0, discount: 0, goods: 0 });
  });
});

describe('walletChargePreview', () => {
  it('đủ Ví: trừ hàng + phí, báo số còn lại', () => {
    expect(walletChargePreview(200_000, 19_000, 500_000)).toEqual({ charge: 219_000, enough: true, remaining: 281_000, shortfall: 0 });
  });
  it('thiếu Ví: báo thiếu bao nhiêu; Ví âm tính thiếu cả phần âm không cộng dồn', () => {
    expect(walletChargePreview(200_000, 19_000, 100_000)).toMatchObject({ enough: false, shortfall: 119_000, remaining: 0 });
    expect(walletChargePreview(200_000, 0, -50_000)).toMatchObject({ enough: false, shortfall: 200_000 });
  });
});
