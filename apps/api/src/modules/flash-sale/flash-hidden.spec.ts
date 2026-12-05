import { flashHiddenReason, FLASH_NOT_CHEAPER_REASON, FLASH_OUT_OF_BOUNDS_REASON } from './flash-hidden';

const item = (flashPrice: number, retailPrice: number, salePrice: number | null = null) => ({ flashPrice, variation: { retailPrice, salePrice } });
const bounds = { minPct: 0.05, maxPct: 0.9 };

describe('flashHiddenReason', () => {
  it('giá Giờ vàng hợp lệ → không ẩn', () => {
    expect(flashHiddenReason(item(80_000, 100_000), bounds)).toBeNull();
  });
  it('giá Giờ vàng không còn rẻ hơn giá đang bán → ẩn', () => {
    expect(flashHiddenReason(item(100_000, 100_000), bounds)).toBe(FLASH_NOT_CHEAPER_REASON);
    expect(flashHiddenReason(item(90_000, 100_000, 85_000), bounds)).toBe(FLASH_NOT_CHEAPER_REASON);
  });
  it('mức giảm dưới mức tối thiểu → ẩn', () => {
    expect(flashHiddenReason(item(98_000, 100_000), bounds)).toBe(FLASH_OUT_OF_BOUNDS_REASON);
  });
  it('mức giảm vượt mức tối đa (giá nền tăng lên) → ẩn', () => {
    expect(flashHiddenReason(item(8_000, 100_000), bounds)).toBe(FLASH_OUT_OF_BOUNDS_REASON);
  });
  it('đúng mức biên → vẫn hiện', () => {
    expect(flashHiddenReason(item(95_000, 100_000), bounds)).toBeNull();
    expect(flashHiddenReason(item(10_000, 100_000), bounds)).toBeNull();
  });
  it('minPct 0 và maxPct 1 → chỉ còn luật "rẻ hơn"', () => {
    expect(flashHiddenReason(item(1, 100_000), { minPct: 0, maxPct: 1 })).toBeNull();
  });
});
