import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ecoSwapByVariation } from '@tubutree/shared-types';
import { pickEcoSwap } from '@tubutree/app-core/commerce/eco-swap';
import { EcoSwapCard } from './eco-swap-card';

const SRC = 'https://www.pannature.org/bao-cao';
const FACTS = [
  { kind: 'REFILL_PACK', variationId: null, valueGrams: null, baselineText: null, label: null, co2Grams: null, sourceUrl: SRC },
  { kind: 'PLASTIC_AVOIDED', variationId: 'v10l', valueGrams: 1180, baselineText: 'so với 20 chai 500ml cùng loại', label: null, co2Grams: null, sourceUrl: SRC },
];
const INGREDIENTS = [
  { name: 'Nước', benefit: '' },
  { name: 'Chiết xuất bồ hòn', benefit: 'Tạo bọt mịn' },
  { name: 'Glycerin thực vật', benefit: 'Giữ ẩm cho da tay' },
];
/** Như trang thật: API gửi `ProductDetail.ecoSwap` (qua JSON), Mini chỉ chọn dòng của phân loại đang chọn. */
const view = (variationId: string | null, ingredients: typeof INGREDIENTS | null = INGREDIENTS) =>
  pickEcoSwap(JSON.parse(JSON.stringify(ecoSwapByVariation(FACTS, ['v10l', 'v500'], ingredients))), variationId);
const mount = (v: ReturnType<typeof view>) => render(<EcoSwapCard view={v!} />).container.querySelector<HTMLElement>('[data-pdp-block="eco-swap"]')!;
/** Dòng thành phần: đoạn chữ có tên in đậm ngay đầu. */
const ingredientLines = (card: HTMLElement) => Array.from(card.querySelectorAll('p')).filter((p) => p.firstElementChild?.tagName === 'STRONG').map((p) => p.textContent);

describe('EcoSwapCard (Mini)', () => {
  it('một thẻ: lượng nhựa bớt được, số chai tương đương, mốc so sánh kèm nguồn là chữ tên miền (không link, không nút)', () => {
    const card = mount(view('v10l'));
    expect(card.getAttribute('aria-label')).toBe('Đổi xanh');
    expect(card.textContent).toContain('Bớt ~1,2 kg nhựa mỗi món');
    expect(card.textContent).toContain('Thay ~20 chai 500ml');
    expect(card.textContent).toContain('So với 20 chai 500ml cùng loại · Ước tính · Nguồn: pannature.org');
    expect(card.querySelectorAll('a, button')).toHaveLength(0);
  });

  it('tối đa hai thành phần, ghi chú nói tới da tay đứng trước, phần còn lại gom thành "+n"', () => {
    const card = mount(view('v10l'));
    expect(ingredientLines(card)).toEqual(['Glycerin thực vật · Giữ ẩm cho da tay', 'Chiết xuất bồ hòn · Tạo bọt mịn']);
    expect(card.textContent).toContain('Thành phần chính +1');
  });

  it('món chưa nhập thành phần: thẻ chỉ còn phần nhựa, không có nhãn thành phần', () => {
    const card = mount(view('v10l', null));
    expect(ingredientLines(card)).toEqual([]);
    expect(card.textContent).not.toContain('Thành phần chính');
  });

  it('mượn lớp Điểm nổi bật, chỉ thêm khung viền .tubu-eco-swap (Zalo cân tổng dung lượng thô của gói Mini)', () => {
    const card = mount(view('v10l'));
    const classes = new Set(Array.from(card.querySelectorAll('[class]')).flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/)));
    expect([...classes].filter((c) => !c.startsWith('tubu-highlights') && !c.startsWith('lucide')).sort()).toEqual(['tubu-eco-swap']);
  });

  it('phân loại không có sự thật Giảm nhựa đã duyệt, hoặc cờ tắt (API không gửi ecoSwap): không có thẻ', () => {
    expect(view('v500')).toBeNull();
    expect(pickEcoSwap(undefined, 'v10l')).toBeNull();
  });
});
