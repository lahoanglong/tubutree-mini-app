import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuantityTierStrip } from './quantity-tier-strip';

const TIERS = [
  { minQty: 2, discountPct: 5 },
  { minQty: 3, discountPct: 10 },
];

describe('QuantityTierStrip (Mini App)', () => {
  it('không vẽ khi rỗng hoặc đang Giờ vàng', () => {
    const empty = render(<QuantityTierStrip tiers={[]} currentQty={1} unitPrice={100_000} />);
    expect(empty.container.firstChild).toBeNull();
    const flash = render(<QuantityTierStrip tiers={TIERS} currentQty={2} unitPrice={100_000} isFlash />);
    expect(flash.container.firstChild).toBeNull();
  });

  it('PDP: vẽ các bậc, bấm bậc gọi onSelectQty, hiển thị dòng tiết kiệm khi đạt bậc', () => {
    const onSelect = vi.fn();
    render(<QuantityTierStrip tiers={TIERS} currentQty={2} unitPrice={100_000} maxQty={5} onSelectQty={onSelect} />);
    expect(screen.getByTestId('quantity-tier-strip')).toBeTruthy();
    expect(screen.getByTestId('qty-tier-pill-2').getAttribute('data-active')).toBe('true');
    expect(screen.getByTestId('quantity-tier-save').textContent).toBe('Đang giảm 5% · Tiết kiệm 10.000đ');
    fireEvent.click(screen.getByTestId('qty-tier-pill-3'));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it('compact (Giỏ hàng): vẽ dòng nhắc nâng bậc bấm được và nhãn đã giảm khi ở bậc cao nhất', () => {
    const onSelect = vi.fn();
    const r1 = render(<QuantityTierStrip tiers={TIERS} currentQty={1} unitPrice={100_000} compact onSelectQty={onSelect} />);
    const btn = screen.getByTestId('quantity-tier-nudge');
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.textContent).toBe('Thêm 1 giảm 5%');
    fireEvent.click(btn);
    expect(onSelect).toHaveBeenCalledWith(2);
    r1.unmount();

    render(<QuantityTierStrip tiers={TIERS} currentQty={3} unitPrice={100_000} compact onSelectQty={onSelect} />);
    const applied = screen.getByTestId('quantity-tier-nudge');
    expect(applied.tagName).toBe('SPAN');
    expect(applied.textContent).toBe('Đã giảm 10% mua nhiều');
  });
});
