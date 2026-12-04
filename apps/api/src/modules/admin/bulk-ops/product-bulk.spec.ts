import { flashPriceFor, normalizeTag, planHashOf, realDiscountPct, tagKey, type BulkLine } from './product-bulk';

describe('normalizeTag', () => {
  it('gọn khoảng trắng, giữ chữ có dấu, số và . - _ / :', () => {
    expect(normalizeTag('  12.12  ')).toBe('12.12');
    expect(normalizeTag('Tết   2027')).toBe('tết 2027'); // chữ thường: tìm kiếm so `tags @> ARRAY[chữ thường]`
    expect(normalizeTag('sale-12/12_a:b')).toBe('sale-12/12_a:b');
  });
  it.each([['', 'rỗng'], ['   ', 'toàn trắng'], ['a'.repeat(31), 'dài quá 30'], ['<b>x</b>', 'có thẻ'], ['a;b', 'dấu chấm phẩy'], ['x\ny', 'xuống dòng được gộp thành dấu cách nên hợp lệ'], [5, 'không phải chuỗi']])('%j → %s', (v, why) => {
    const out = normalizeTag(v as never);
    if (why.includes('hợp lệ')) expect(out).toBe('x y');
    else expect(out).toBeNull();
  });
  it('tagKey không phân biệt hoa thường', () => {
    expect(tagKey('Tết 2027')).toBe(tagKey('TẾT 2027'));
  });
});

describe('flashPriceFor (làm tròn xuống theo bước rồi kẹp vào luật mức giảm của đợt flash)', () => {
  it('giảm đúng % rồi làm tròn XUỐNG tới 1.000đ (giá từ 20.000đ) hoặc 100đ (thấp hơn)', () => {
    expect(flashPriceFor(100_000, 20)).toBe(80_000);
    expect(flashPriceFor(129_000, 15)).toBe(109_000); // 109.650 → 109.000
    expect(flashPriceFor(15_900, 10)).toBe(14_300); // 14.310 → 14.300
  });
  it('không bao giờ bằng hoặc cao hơn giá đang bán, kể cả mức giảm rất nhỏ', () => {
    for (const standing of [1_500, 15_000, 19_999, 20_000, 55_000, 99_999, 1_234_567]) {
      for (const pct of [1, 2, 5, 10, 50, 90]) {
        const p = flashPriceFor(standing, pct);
        expect(p).not.toBeNull();
        expect(p!).toBeLessThan(standing);
      }
    }
  });
  it('mức giảm tối đa 90% (cấu hình mặc định): giá luôn nằm trên sàn, kể cả khi làm tròn xuống làm tụt dưới sàn (21.000đ giảm 90%)', () => {
    const bounds = { minPct: 0, maxPct: 0.9 };
    expect(flashPriceFor(21_000, 90, bounds)).toBe(3_000); // sàn 2.100 → làm tròn lên 3.000
    let dropped = 0;
    for (let standing = 20_000; standing <= 500_000; standing += 1_000) {
      const p = flashPriceFor(standing, 90, bounds);
      if (p === null) dropped++;
      else expect(p).toBeGreaterThanOrEqual(Math.ceil(standing * 0.1 - 1e-6));
    }
    expect(dropped).toBe(0); // trước đây gần một nửa số dòng bị bỏ vì làm tròn tụt dưới sàn
  });
  it('mức giảm tối thiểu cấu hình: giá không cao hơn standing × (1 − tối thiểu)', () => {
    expect(flashPriceFor(25_400, 10, { minPct: 0.1, maxPct: 0.9 })).toBe(22_000); // trần 22.860 → 22.000
    expect(flashPriceFor(22_800, 50, { minPct: 0, maxPct: 0.5 })).toBe(12_000); // sàn 11.400 → 12.000
  });
  it('luật mâu thuẫn (tối thiểu cao hơn tối đa) → null thay vì giá sai', () => {
    expect(flashPriceFor(100_000, 30, { minPct: 0.6, maxPct: 0.5 })).toBeNull();
  });
  it('realDiscountPct: mức giảm thật một chữ số thập phân', () => {
    expect(realDiscountPct(100_000, 80_000)).toBe(20);
    expect(realDiscountPct(21_000, 3_000)).toBe(85.7);
  });
});

describe('planHashOf', () => {
  const line = (over: Partial<BulkLine> = {}): BulkLine => ({ productId: 'p1', productName: 'A', variationId: 'v1', variationName: 'x', before: '1', after: '2', skip: null, write: { flashPrice: 1000, quota: 3 }, ...over });
  it('ổn định với cùng đầu vào, đổi khi dòng, lý do bỏ qua hoặc thao tác đổi', () => {
    const a = planHashOf('FLASH', { x: 1 }, [line()]);
    expect(planHashOf('FLASH', { x: 1 }, [line()])).toBe(a);
    expect(planHashOf('FLASH', { x: 2 }, [line()])).not.toBe(a);
    expect(planHashOf('FLASH', { x: 1 }, [line({ write: { flashPrice: 2000, quota: 3 } })])).not.toBe(a);
    expect(planHashOf('FLASH', { x: 1 }, [line({ skip: 'hết hàng', write: null })])).not.toBe(a);
    expect(planHashOf('TAGS', { x: 1 }, [line()])).not.toBe(a);
  });
  it('chỉ phụ thuộc phần quyết định việc ghi: chữ trước/sau để hiển thị đổi không làm đổi chữ ký', () => {
    const a = planHashOf('FLASH', {}, [line()]);
    expect(planHashOf('FLASH', {}, [line({ before: 'khác', after: 'khác nữa', productName: 'B' })])).toBe(a);
  });
});

describe('flashPriceFor: khớp luật itemProblem của FlashSaleService trên nhiều giá (W138b)', () => {
  // Cùng công thức kiểm của FlashSaleService.itemProblem (giá < giá đang bán, ≥ sàn theo mức giảm tối đa, ≤ trần theo mức giảm tối thiểu).
  const valid = (standing: number, price: number, b: { minPct: number; maxPct: number }) =>
    price < standing && price >= Math.ceil(standing * (1 - b.maxPct) - 1e-6) && (b.minPct <= 0 || price <= standing * (1 - b.minPct) + 1e-6);

  it('giá trả về luôn hợp lệ; chỉ trả null khi thật sự không có giá nào theo bước', () => {
    for (const b of [{ minPct: 0, maxPct: 0.9 }, { minPct: 0.05, maxPct: 0.9 }, { minPct: 0.3, maxPct: 0.9 }, { minPct: 0, maxPct: 0.5 }, { minPct: 0.1, maxPct: 0.3 }]) {
      for (const pct of [1, 10, 30, 50, 90]) {
        for (let standing = 1_000; standing <= 60_000; standing += 500) {
          const p = flashPriceFor(standing, pct, b);
          if (p !== null) expect(valid(standing, p, b)).toBe(true);
        }
      }
    }
  });
  it('giá 11.000đ, giảm 30%, tối thiểu 30%: trả 7.700đ (đúng 30%), không bị lệch dấu phẩy động', () => {
    expect(flashPriceFor(11_000, 30, { minPct: 0.3, maxPct: 0.9 })).toBe(7_700);
  });
  it('giá 20.500đ, tối đa 3%: còn giá hợp lệ 20.000đ (trần là bội của bước ngay dưới giá), không bị bỏ dòng', () => {
    expect(flashPriceFor(20_500, 90, { minPct: 0, maxPct: 0.03 })).toBe(20_000);
  });
});
