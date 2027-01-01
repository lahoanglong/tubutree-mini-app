// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { byText, click, render } from '@/test-utils/dom';
import { PdpSelectionProvider, usePdpSelection } from '@/components/pdp-selection';
import { PdpSold } from './pdp-extras';

vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => [], useRunningFlash: () => ({ flash: [], now: Date.now() }) }));

const variation = (id: string, sold?: number) => ({ id, retailPrice: 100000, salePrice: null, stock: 5, ...(sold === undefined ? {} : { sold }) });

function Pick({ id }: { id: string }) {
  const sel = usePdpSelection();
  return <button type="button" onClick={() => sel!.setSelectedId(id)}>{`chọn ${id}`}</button>;
}

const show = (total: number, variations: ReturnType<typeof variation>[]) =>
  render(
    <PdpSelectionProvider initialId={variations[0]!.id}>
      <PdpSold sold={total} product={{ variations }} slot="price" />
      {variations.map((v) => (
        <Pick key={v.id} id={v.id} />
      ))}
    </PdpSelectionProvider>,
  );

describe('PdpSold theo phân loại đang chọn', () => {
  it('đổi dung tích thì đổi số; phân loại chưa bán (0) thì ẩn cả cụm', () => {
    const r = show(0, [variation('nho', 212), variation('to', 27), variation('moi', 0)]);
    expect(r.container.textContent).toContain('Đã bán 212');
    click(byText(r.container, 'button', 'chọn to'));
    expect(r.container.textContent).toContain('Đã bán 27');
    expect(r.container.textContent).not.toContain('212');
    click(byText(r.container, 'button', 'chọn moi'));
    expect(r.container.textContent).not.toContain('Đã bán');
  });

  it('API không gửi số theo phân loại thì giữ số của cả món', () => {
    const r = show(914, [variation('nho'), variation('to')]);
    click(byText(r.container, 'button', 'chọn to'));
    expect(r.container.textContent).toContain('Đã bán 914');
  });
});
