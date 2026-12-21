import { describe, expect, it } from 'vitest';
import { flashSoldText } from './flash-sold';

describe('flashSoldText', () => {
  it('chưa bán thì "Vừa mở bán", không in "Đã bán 0%"', () => {
    expect(flashSoldText(0, false)).toBe('Vừa mở bán');
  });
  it('1–89% in phần trăm', () => {
    expect(flashSoldText(1, false)).toBe('Đã bán 1%');
    expect(flashSoldText(68, false)).toBe('Đã bán 68%');
    expect(flashSoldText(89, false)).toBe('Đã bán 89%');
  });
  it('từ 90% là "Sắp hết", kể cả số vượt 100', () => {
    expect(flashSoldText(90, false)).toBe('Sắp hết');
    expect(flashSoldText(92, false)).toBe('Sắp hết');
    expect(flashSoldText(150, false)).toBe('Sắp hết');
  });
  it('hết suất thắng mọi phần trăm', () => {
    expect(flashSoldText(100, true)).toBe('Đã bán hết');
    expect(flashSoldText(0, true)).toBe('Đã bán hết');
  });
  it('số rác coi như chưa bán', () => {
    expect(flashSoldText(Number.NaN, false)).toBe('Vừa mở bán');
    expect(flashSoldText(-5, false)).toBe('Vừa mở bán');
  });
  it('làm tròn trước khi chia khoảng', () => {
    expect(flashSoldText(0.4, false)).toBe('Vừa mở bán');
    expect(flashSoldText(0.6, false)).toBe('Đã bán 1%');
    expect(flashSoldText(89.6, false)).toBe('Sắp hết');
  });
  it('còn 1–5 suất thật thì in đúng số "Còn n sản phẩm", thắng "Sắp hết" và phần trăm', () => {
    expect(flashSoldText(40, false, 5)).toBe('Còn 5 sản phẩm');
    expect(flashSoldText(95, false, 1)).toBe('Còn 1 sản phẩm');
    expect(flashSoldText(0, false, 3)).toBe('Còn 3 sản phẩm');
  });
  it('còn nhiều, không biết, hoặc số rác thì giữ chữ cũ; hết suất thắng số còn', () => {
    expect(flashSoldText(40, false, 6)).toBe('Đã bán 40%');
    expect(flashSoldText(92, false, 20)).toBe('Sắp hết');
    expect(flashSoldText(40, false)).toBe('Đã bán 40%');
    expect(flashSoldText(40, false, 0)).toBe('Đã bán 40%');
    expect(flashSoldText(40, false, Number.NaN)).toBe('Đã bán 40%');
    expect(flashSoldText(40, false, 2.5)).toBe('Đã bán 40%');
    expect(flashSoldText(100, true, 2)).toBe('Đã bán hết');
  });
});
