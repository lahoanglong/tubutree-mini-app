import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('../../services/analytics', () => ({ trackEvent: track }));

// Khối 12.12 nằm trong chunk "dưới màn đầu": một lỗi render của riêng khối này không được kéo sập cả Trang chủ (ErrorBoundary toàn app hiện màn lỗi cả trang).
vi.mock('./home-below', () => ({
  Sale1212Block: () => {
    throw new Error('lỗi render khối 12.12');
  },
}));

import { HomeSale1212, loadHomeBelow } from './home-lazy';

describe('HomeSale1212: lỗi render của khối không làm sập Trang chủ', () => {
  it('khối ném lỗi lúc vẽ: khối biến mất, phần còn lại của trang vẫn hiện', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await loadHomeBelow();
    render(
      <main>
        <HomeSale1212 combosShownAbove={false} />
        <p>kệ bên dưới vẫn còn</p>
      </main>,
    );
    await waitFor(() => expect(screen.getByText('kệ bên dưới vẫn còn')).toBeTruthy());
    spy.mockRestore();
  });

  it('R10-LOWS-POST-FIX: lỗi bị nuốt vẫn để lại dấu vết: console.error và sự kiện client_error (kind render) như ErrorBoundary toàn app', async () => {
    track.mockClear();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await loadHomeBelow();
    render(<HomeSale1212 combosShownAbove={false} />);
    await waitFor(() => expect(track).toHaveBeenCalled());
    expect(track).toHaveBeenCalledWith('client_error', 'miniapp', expect.objectContaining({ kind: 'render', messageHash: expect.any(String) }));
    expect(spy.mock.calls.some((c) => String(c[0]).includes('QuietBoundary'))).toBe(true);
    spy.mockRestore();
  });
});
