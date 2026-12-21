import { flashStockLeft, publicFlashQuota, publicSoldPct } from './flash-active';

const it3 = (quota: number, soldCount: number, stock: number | undefined) => ({ quota, soldCount, variation: { stock } });

describe('publicFlashQuota: kẹp suất công khai theo tồn kho thật, không lộ tồn trên 20', () => {
  it('tồn ≤ 20 và thấp hơn suất còn: quota = đã bán + tồn', () => {
    expect(publicFlashQuota(it3(10, 3, 4))).toBe(7);
    expect(publicFlashQuota(it3(100, 10, 20))).toBe(30);
  });
  it('tồn trên 20: giữ suất gốc, quota - soldCount không suy ra được tồn', () => {
    expect(publicFlashQuota(it3(500, 10, 137))).toBe(500);
    expect(publicFlashQuota(it3(100, 10, 21))).toBe(100);
  });
  it('tồn đủ cho suất còn: giữ suất gốc', () => {
    expect(publicFlashQuota(it3(10, 3, 15))).toBe(10);
  });
  it('hết kho hoặc tồn âm: quota bằng số đã bán (hết); bán vượt suất không vượt suất gốc; thiếu tồn giữ gốc', () => {
    expect(publicFlashQuota(it3(10, 3, 0))).toBe(3);
    expect(publicFlashQuota(it3(10, 3, -2))).toBe(3);
    expect(publicFlashQuota(it3(10, 12, 9))).toBe(10);
    expect(publicFlashQuota(it3(10, 3, undefined))).toBe(10);
  });
});

describe('flashStockLeft: chỉ báo số khi chính tồn kho thật (≤ 20) là giới hạn', () => {
  it('tồn 1–20 và không vượt suất còn: trả tồn', () => {
    expect(flashStockLeft(it3(10, 3, 4))).toBe(4);
    expect(flashStockLeft(it3(10, 3, 7))).toBe(7);
  });
  it('suất là giới hạn (tồn dư), tồn trên 20, hết kho, thiếu tồn: không có số', () => {
    expect(flashStockLeft(it3(10, 7, 15))).toBeUndefined();
    expect(flashStockLeft(it3(500, 10, 137))).toBeUndefined();
    expect(flashStockLeft(it3(10, 3, 0))).toBeUndefined();
    expect(flashStockLeft(it3(10, 3, undefined))).toBeUndefined();
  });
});

describe('publicSoldPct: giỏ dùng cùng mẫu số với thẻ', () => {
  it('cùng quota công khai, làm tròn, suất 0 thì 0', () => {
    expect(publicSoldPct(it3(100, 10, 10))).toBe(50);
    expect(publicSoldPct(it3(100, 10, 500))).toBe(10);
    expect(publicSoldPct(it3(0, 0, 5))).toBe(0);
  });
});
