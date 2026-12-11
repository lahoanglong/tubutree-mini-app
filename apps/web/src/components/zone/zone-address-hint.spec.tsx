// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, render, type Rendered } from '@/test-utils/dom';
import { ZoneAddressHint } from './zone-address-hint';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});
const mount = (ui: React.ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
const MSG = 'Thực phẩm Chợ Deli chỉ giao trong TP.HCM, chưa giao tới Bình Dương, Bà Rịa - Vũng Tàu và Côn Đảo.';

describe('ZoneAddressHint', () => {
  it('hiện nguyên lời máy chủ; giỏ có hàng Gia dụng thì có nút một chạm, bấm trả đúng mã dòng Gia dụng (không kèm dòng Thực phẩm/Hoa)', () => {
    const onKeep = vi.fn();
    const r = mount(<ZoneAddressHint message={MSG} onKeepGeneral={onKeep} lines={[{ id: 'a', foodLine: true }, { id: 'b' }, { id: 'c', flowerLine: true }, { id: 'd' }]} />);
    expect(r.container.querySelector('[role="alert"]')!.textContent).toContain(MSG);
    const btn = r.container.querySelector<HTMLButtonElement>('[data-testid="zone-keep-general"]')!;
    expect(btn.textContent).toContain('2 món');
    click(btn);
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onKeep).toHaveBeenCalledWith(['b', 'd']);
  });

  it('giỏ chỉ có hàng khu: chỉ lời báo, không có nút (không có gì để giữ)', () => {
    const r = mount(<ZoneAddressHint message={MSG} onKeepGeneral={vi.fn()} lines={[{ id: 'a', flowerLine: true }]} />);
    expect(r.container.querySelector('[data-testid="zone-keep-general"]')).toBeNull();
    expect(r.container.textContent).toContain('Côn Đảo');
  });

  it('giỏ không có hàng khu: không vẽ gì', () => {
    const r = mount(<ZoneAddressHint message={MSG} onKeepGeneral={vi.fn()} lines={[{ id: 'a' }]} />);
    expect(r.container.innerHTML).toBe('');
  });
});
