// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CopyButton } from './copy-button';
import { click, flush, render } from '@/test-utils/dom';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CopyButton', () => {
  it('rời trang khi nút còn "Đã chép": hẹn giờ 2 giây được huỷ', async () => {
    vi.stubGlobal('navigator', { ...window.navigator, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const r = render(<CopyButton text="TUBU123" />);
    const set = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    click(r.container.querySelector('button')!);
    await flush();
    expect(r.container.textContent).toContain('Đã chép');
    const at = set.mock.calls.findIndex((call) => call[1] === 2000);
    expect(at).toBeGreaterThanOrEqual(0);
    r.unmount();
    expect(clear).toHaveBeenCalledWith(set.mock.results[at]!.value);
  });
});
