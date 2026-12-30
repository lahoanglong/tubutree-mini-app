// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, render, typeInto, type Rendered } from '@/test-utils/dom';
import { QuantitySelector } from './quantity-selector';

let mounted: Rendered[] = [];
const mount = (ui: React.ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});
const btn = (c: HTMLElement, name: string) => c.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!;

describe('QuantitySelector', () => {
  it('tăng/giảm gọi onChange với giá trị mới, hiện số hiện tại', () => {
    const onChange = vi.fn();
    const { container } = mount(<QuantitySelector value={3} max={5} onChange={onChange} />);
    expect(container.textContent).toBe('3');
    click(btn(container, 'Tăng số lượng'));
    expect(onChange).toHaveBeenLastCalledWith(4);
    click(btn(container, 'Giảm số lượng'));
    expect(onChange).toHaveBeenLastCalledWith(2);
  });

  it('ở min/max: aria-disabled, bấm không gọi onChange, nút vẫn focus được (không có disabled)', () => {
    const onChange = vi.fn();
    const lo = mount(<QuantitySelector value={1} max={5} onChange={onChange} />).container;
    expect(btn(lo, 'Giảm số lượng').getAttribute('aria-disabled')).toBe('true');
    expect(btn(lo, 'Giảm số lượng').hasAttribute('disabled')).toBe(false);
    click(btn(lo, 'Giảm số lượng'));
    const hi = mount(<QuantitySelector value={5} max={5} onChange={onChange} />).container;
    click(btn(hi, 'Tăng số lượng'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('min tuỳ chọn; vùng chạm: md 44px, sm có lớp phủ 44px', () => {
    const onChange = vi.fn();
    const { container } = mount(<QuantitySelector value={0} min={0} max={3} size="sm" onChange={onChange} />);
    click(btn(container, 'Tăng số lượng'));
    expect(onChange).toHaveBeenCalledWith(1);
    expect(btn(container, 'Giảm số lượng').className).toContain('tubu-hit-44-square');
    expect(btn(mount(<QuantitySelector value={2} max={3} onChange={() => {}} />).container, 'Tăng số lượng').className).toContain('h-11 w-11');
  });

  it('vùng chạm >= 44x44 cho mọi nút: − + (md 44px, sm 36px kèm lớp phủ 44px) và nút cộng nhanh (rộng tối thiểu 44px, không còn min-w-9)', () => {
    for (const size of ['md', 'sm'] as const) {
      const { container } = mount(<QuantitySelector value={2} max={20} size={size} onChange={() => {}} quickSteps={[5, 10]} />);
      const buttons = Array.from(container.querySelectorAll<HTMLElement>('button'));
      expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Giảm số lượng', 'Tăng số lượng', 'Thêm 5', 'Thêm 10']);
      for (const b of buttons) {
        const name = `${b.getAttribute('aria-label')} (${size})`;
        const cls = b.className.split(/\s+/);
        const quick = !!b.getAttribute('aria-label')?.startsWith('Thêm');
        // Chiều cao: md 44px thật; sm 36px thật + lớp phủ `.tubu-hit-44-square` 44px.
        expect(size === 'md' ? cls.includes('h-11') : cls.includes('h-9') && cls.includes('tubu-hit-44-square'), `${name}: chiều cao`).toBe(true);
        // Chiều rộng: − và + vuông như chiều cao; nút cộng nhanh rộng theo chữ (`!w-auto`) nhưng không dưới 44px.
        if (quick) expect(cls.includes('min-w-11'), `${name}: rộng tối thiểu 44px`).toBe(true);
        else expect(size === 'md' ? cls.includes('w-11') : cls.includes('w-9') && cls.includes('tubu-hit-44-square'), `${name}: chiều rộng`).toBe(true);
        expect(cls, name).not.toContain('min-w-9');
      }
    }
  });

  it('editable: gõ số vào ô, bỏ ký tự lạ, kẹp vào [min, max]', () => {
    const onChange = vi.fn();
    const { container } = mount(<QuantitySelector value={3} max={20} onChange={onChange} editable />);
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Số lượng"]')!;
    expect(input.value).toBe('3');
    typeInto(input, '12a');
    expect(onChange).toHaveBeenLastCalledWith(12);
    typeInto(input, '999');
    expect(onChange).toHaveBeenLastCalledWith(20);
    typeInto(input, '');
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it('editable: ô gõ cao 44px (h-11) ở cả hai cỡ, ô nhập không có vùng chạm giãn như nút nên h-9 là dưới ngưỡng', () => {
    for (const size of ['sm', 'md'] as const) {
      const { container } = mount(<QuantitySelector value={3} max={20} size={size} onChange={() => {}} editable />);
      const cls = container.querySelector<HTMLInputElement>('input[aria-label="Số lượng"]')!.className;
      expect(cls, size).toContain('h-11');
      expect(cls, size).not.toContain('h-9');
    }
  });

  it('quickSteps: +5 / +10 cộng dồn và kẹp vào max; ở max thì aria-disabled, không gọi onChange', () => {
    const onChange = vi.fn();
    const { container } = mount(<QuantitySelector value={18} max={20} onChange={onChange} quickSteps={[5, 10]} />);
    click(btn(container, 'Thêm 5'));
    expect(onChange).toHaveBeenLastCalledWith(20);
    mounted.pop()!.unmount();
    const onChange2 = vi.fn();
    const r = mount(<QuantitySelector value={20} max={20} onChange={onChange2} quickSteps={[5]} />);
    expect(btn(r.container, 'Thêm 5').getAttribute('aria-disabled')).toBe('true');
    click(btn(r.container, 'Thêm 5'));
    expect(onChange2).not.toHaveBeenCalled();
  });

  it('dừng ở trần 99 thì nói "Tối đa 99 sản phẩm"; dưới trần, trần theo tồn hay dòng khoá thì không', () => {
    const text = (value: number, max: number, disabled?: boolean) =>
      mount(<QuantitySelector capNote value={value} max={max} disabled={disabled} onChange={() => {}} />).container.textContent;
    expect(mount(<QuantitySelector value={99} max={99} onChange={() => {}} />).container.textContent).not.toContain('Tối đa');
    expect(text(99, 99)).toContain('Tối đa 99 sản phẩm');
    expect(text(98, 99)).not.toContain('Tối đa');
    expect(text(20, 20)).not.toContain('Tối đa');
    expect(text(99, 99, true)).not.toContain('Tối đa');
  });
});
