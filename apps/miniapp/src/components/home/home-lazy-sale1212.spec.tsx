import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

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
});
