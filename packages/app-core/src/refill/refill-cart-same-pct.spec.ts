import { describe, expect, it } from 'vitest';
import { refillCartEducation, refillLandingIntro, refillLandingRows, type RefillLandingDTO } from './refill-landing';

const refill = { productId: 'p-r', slug: 'refill', name: 'Refill Nước rửa chén Fuwa3e 10L', thumbnail: null, variationId: 'v-r', price: 890_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true };
const pairOf = (id: string, size: string, price: number) => ({ bottle: { productId: id, slug: id, name: `Nước rửa chén Fuwa3e ${size}`, thumbnail: null, price, compareAt: null, sizeLabel: size, inStock: true }, refill, savingPct: null });
const dto: RefillLandingDTO = { enabled: true, pairs: [pairOf('a', '500ml', 68_000), pairOf('b', '3,8L', 385_000)] };
const pageSays = (compact: boolean) => /tới (\d+)%/.exec(refillLandingIntro(refillLandingRows(dto), compact))![1];

describe('Giỏ và trang Tiết kiệm với Refill nói cùng một mức', () => {
  it.each([true, false])('compact=%s: câu ở giỏ cùng số với câu mở đầu trang', (compact) => {
    for (const slug of ['a', 'b']) {
      expect(refillCartEducation(dto, [slug], new Set(), compact)?.text).toBe(`Đã có chai sẵn? Xem gói Refill tiết kiệm tới ${pageSays(compact)}%`);
    }
  });

  it('trang không nêu số thì giỏ cũng không nêu', () => {
    const noLargest: RefillLandingDTO = { enabled: true, pairs: [pairOf('a', '500ml', 68_000), pairOf('c', '5L', 400_000)] };
    expect(refillCartEducation(noLargest, ['a'], new Set(), true)).toEqual({ pct: null, text: 'Đã có chai sẵn? Xem gói Refill tiết kiệm' });
  });
});
