import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ecoSwapEntries } from '@tubutree/shared-types';
import { pickEcoSwap } from '@tubutree/app-core/commerce/eco-swap';
import { EcoSwapCard } from './eco-swap-card';

const SRC = 'https://www.pannature.org/bao-cao';
const FACTS = [
  { kind: 'REFILL_PACK', variationId: null, valueGrams: null, baselineText: null, label: null, co2Grams: null, sourceUrl: SRC },
  { kind: 'PLASTIC_AVOIDED', variationId: 'v10l', valueGrams: 1180, baselineText: 'so với 20 chai 500ml cùng loại', label: null, co2Grams: null, sourceUrl: SRC },
];
const INGREDIENTS = [
  { name: 'Nước', benefit: '' },
  { name: 'Chiết xuất bồ hòn', benefit: 'Tạo bọt tự nhiên' },
  { name: 'Glycerin thực vật', benefit: 'Giữ ẩm cho da tay' },
];
/** Như trang thật: API gửi `ProductDetail.ecoSwap` (qua JSON), Mini chỉ chọn dòng của phân loại đang chọn. */
const view = (variationId: string | null, ingredients: typeof INGREDIENTS | null = INGREDIENTS) =>
  pickEcoSwap(JSON.parse(JSON.stringify(ecoSwapEntries(FACTS, ['v10l', 'v500'], ingredients))), variationId);

describe('EcoSwapCard (Mini)', () => {
  it('một thẻ: lượng nhựa bớt được, số chai tương đương, mốc so sánh kèm nguồn là chữ tên miền (không link, không nút)', () => {
    const { container } = render(<EcoSwapCard view={view('v10l')!} />);
    const card = screen.getByTestId('eco-swap');
    expect(card.getAttribute('aria-label')).toBe('Đổi xanh');
    expect(card.textContent).toContain('Bớt ~1,2 kg nhựa mỗi món');
    expect(card.textContent).toContain('≈ 20 chai nhựa');
    expect(card.textContent).toContain('So với 20 chai 500ml cùng loại · Ước tính · Nguồn: pannature.org');
    expect(container.querySelectorAll('a, button')).toHaveLength(0);
  });

  it('tối đa hai thành phần, ghi chú nói tới da tay đứng trước, phần còn lại gom thành "+n"', () => {
    render(<EcoSwapCard view={view('v10l')!} />);
    const items = Array.from(screen.getByTestId('eco-swap').querySelectorAll('li')).map((li) => li.textContent);
    expect(items).toEqual(['Glycerin thực vật · Giữ ẩm cho da tay', 'Chiết xuất bồ hòn · Tạo bọt tự nhiên']);
    expect(screen.getByTestId('eco-swap').textContent).toContain('Thành phần chính +1');
  });

  it('món chưa nhập thành phần: thẻ chỉ còn phần nhựa, không có danh sách rỗng', () => {
    const { container } = render(<EcoSwapCard view={view('v10l', null)!} />);
    expect(container.querySelector('ul')).toBeNull();
    expect(container.textContent).not.toContain('Thành phần chính');
  });

  it('mượn lớp Điểm nổi bật, chỉ thêm khung viền .tubu-eco-swap (Zalo cân tổng dung lượng thô của gói Mini)', () => {
    const { container } = render(<EcoSwapCard view={view('v10l')!} />);
    const classes = new Set(Array.from(container.querySelectorAll('[class]')).flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/)));
    expect([...classes].filter((c) => !c.startsWith('tubu-highlights') && !c.startsWith('lucide')).sort()).toEqual(['tubu-eco-swap']);
  });

  it('phân loại không có sự thật Giảm nhựa đã duyệt, hoặc cờ tắt (API không gửi ecoSwap): không có thẻ', () => {
    expect(view('v500')).toBeNull();
    expect(pickEcoSwap(undefined, 'v10l')).toBeNull();
  });
});
