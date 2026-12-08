// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { NATURE_COMPARE_COPY } from '@tubutree/app-core/commerce/pdp-nature-compare';
import { render, type Rendered } from '@/test-utils/dom';
import { PdpNatureCompare } from './pdp-nature-compare';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('PdpNatureCompare', () => {
  it('bảng hai cột đủ hàng, tiêu đề và chú thích không nêu nhãn hiệu', () => {
    const r = render(<PdpNatureCompare />);
    mounted.push(r);
    const c = r.container;
    expect(c.querySelector('h2')?.textContent).toBe(NATURE_COMPARE_COPY.title);
    expect(c.querySelectorAll('tbody tr')).toHaveLength(NATURE_COMPARE_COPY.rows.length);
    expect(c.querySelectorAll('thead th')).toHaveLength(2);
    expect(c.textContent).toContain(NATURE_COMPARE_COPY.footnote);
    expect(c.querySelector('[data-pdp-block="nature-compare"]')?.getAttribute('aria-labelledby')).toBe('pdp-nature-compare-title');
  });

  it('khối server tĩnh: không có nút, liên kết hay phần tử tương tác', () => {
    const r = render(<PdpNatureCompare />);
    mounted.push(r);
    expect(r.container.querySelectorAll('button, a, input, [tabindex]')).toHaveLength(0);
  });
});
