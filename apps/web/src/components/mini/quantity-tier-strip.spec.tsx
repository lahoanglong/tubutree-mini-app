// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { QuantityTierStrip } from './quantity-tier-strip';

const css = readFileSync(join(__dirname, 'mini.css'), 'utf8');

const TIERS = [
  { minQty: 2, discountPct: 5 },
  { minQty: 3, discountPct: 10 },
];

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('QuantityTierStrip (web)', () => {
  it('không vẽ khi rỗng hoặc đang Giờ vàng', () => {
    const r1 = render(<QuantityTierStrip tiers={[]} currentQty={1} unitPrice={100_000} />);
    mounted.push(r1);
    expect(r1.container.firstChild).toBeNull();
    const r2 = render(<QuantityTierStrip tiers={TIERS} currentQty={2} unitPrice={100_000} isFlash />);
    mounted.push(r2);
    expect(r2.container.firstChild).toBeNull();
  });

  it('PDP: vẽ các bậc, bấm bậc gọi onSelectQty, hiển thị dòng tiết kiệm khi đạt bậc', () => {
    const onSelect = vi.fn();
    const r = render(<QuantityTierStrip tiers={TIERS} currentQty={2} unitPrice={100_000} maxQty={5} onSelectQty={onSelect} />);
    mounted.push(r);
    expect(r.container.querySelector('[data-testid="qty-tier-pill-2"]')?.getAttribute('data-active')).toBe('true');
    expect(r.container.querySelector('[data-testid="quantity-tier-save"]')?.textContent).toBe('Đang giảm 5% · Tiết kiệm 10.000đ');
    act(() => {
      (r.container.querySelector('[data-testid="qty-tier-pill-3"]') as HTMLButtonElement).click();
    });
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it('PDP: nút dùng một nhãn ngắn ở mọi khổ để ba bậc nằm một hàng; đang giảm thì báo cho CSS để câu tiết kiệm thế chỗ tiêu đề', () => {
    expect(css).toMatch(/\.tubu-pdp-perks \.tubu-qty-tier-pills \{ gap: 6px; \}/);
    expect(css).toMatch(/\.tubu-pdp-perks \.tubu-qty-tier-pill \{ padding-left: 8px; padding-right: 8px; \}/);
    const at = (qty: number) => {
      const r = render(<QuantityTierStrip tiers={TIERS} currentQty={qty} unitPrice={100_000} />);
      mounted.push(r);
      return r.container.querySelector<HTMLElement>('[data-testid="quantity-tier-strip"]')!;
    };
    const idle = at(1);
    const pill = idle.querySelector('[data-testid="qty-tier-pill-2"]')!;
    expect(pill.textContent).toBe('Từ 2 giảm 5%');
    expect(pill.getAttribute('aria-label')).toBe('Chọn số lượng 2 để giảm 5%');
    expect(idle.hasAttribute('data-saving')).toBe(false);
    expect(at(2).getAttribute('data-saving')).toBe('true');
  });

  it('PDP: từ 4 bậc thì báo cho CSS giữ hai dòng ở mọi khổ máy tính, để đạt bậc không làm dải cao thêm dưới con trỏ', () => {
    const many = [2, 3, 5, 10].map((minQty, i) => ({ minQty, discountPct: 3 + i }));
    const strip = (tiers: typeof many) => {
      const r = render(<QuantityTierStrip tiers={tiers} currentQty={1} unitPrice={100_000} />);
      mounted.push(r);
      return r.container.querySelector('[data-testid="quantity-tier-strip"]')!;
    };
    expect(strip(many).getAttribute('data-many')).toBe('true');
    expect(strip(many.slice(0, 3)).hasAttribute('data-many')).toBe(false);
    expect(css).toMatch(/@media \(min-width: 1280px\) \{\s*\.tubu-qty-tier:not\(\[data-many\]\) \{ display: flex;/);
  });

  it('máy tính: dòng Điểm Xanh ngay dưới dải thấp lại, không lề âm nên không nuốt cú bấm ở mép dưới các nút bậc', () => {
    expect(css).toMatch(/@media \(min-width: 768px\) \{[^@]*\.tubu-pdp-perks > \.tubu-qty-tier \+ \.tubu-points-earn \{ position: relative; min-height: 28px; \}/);
    expect(css, 'vùng bấm 44px: dôi lên qua viền 1px và đúng phần đệm 4px của dải, còn lại dôi xuống').toMatch(/\.tubu-pdp-perks > \.tubu-qty-tier \+ \.tubu-points-earn::after \{ content: ''; position: absolute; inset: -5px 0 -12px; \}/);
  });

  it('compact (Giỏ hàng): vẽ dòng nhắc bấm được và nhãn đã giảm khi ở bậc cao nhất', () => {
    const onSelect = vi.fn();
    const r1 = render(<QuantityTierStrip tiers={TIERS} currentQty={1} unitPrice={100_000} compact onSelectQty={onSelect} />);
    mounted.push(r1);
    const btn = r1.container.querySelector('[data-testid="quantity-tier-nudge"]') as HTMLButtonElement;
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.textContent).toBe('Thêm 1 giảm 5%');
    act(() => {
      btn.click();
    });
    expect(onSelect).toHaveBeenCalledWith(2);

    const r2 = render(<QuantityTierStrip tiers={TIERS} currentQty={3} unitPrice={100_000} compact onSelectQty={onSelect} />);
    mounted.push(r2);
    const span = r2.container.querySelector('[data-testid="quantity-tier-nudge"]')!;
    expect(span.tagName).toBe('SPAN');
    expect(span.textContent).toBe('Đã giảm 10% mua nhiều');
  });
});
