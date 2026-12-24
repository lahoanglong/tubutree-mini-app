import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ importWebCart: vi.fn(), notify: vi.fn() }));
vi.mock('../services/web-cart', () => ({ importWebCart: (...a: unknown[]) => mocks.importWebCart(...a) }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: mocks.notify }) }));

import { useAuthStore } from '../store/auth';
import { useWebHandoff } from '../store/web-handoff';
import { WebCartImport } from './web-cart-import';

function mount() {
  const qc = new QueryClient();
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  render(
    <QueryClientProvider client={qc}>
      <WebCartImport />
    </QueryClientProvider>,
  );
  return invalidate;
}

describe('WebCartImport', () => {
  beforeEach(() => {
    mocks.importWebCart.mockReset().mockResolvedValue({ moved: 2, short: 0 });
    mocks.notify.mockReset();
    useAuthStore.setState({ status: 'idle' });
    useWebHandoff.setState({ cart: 'x*v.1' });
  });

  it('chờ khách đăng nhập rồi mới chuyển; xong thì làm mới giỏ, báo số món và quên giỏ đã nhận', async () => {
    const invalidate = mount();
    expect(mocks.importWebCart).not.toHaveBeenCalled();
    act(() => useAuthStore.setState({ status: 'authenticated' }));
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith({ type: 'success', text: 'Đã chuyển 2 món từ giỏ trên web.' }));
    expect(mocks.importWebCart).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['cart'] });
    expect(useWebHandoff.getState().cart).toBeNull();
  });

  it('có món không đủ hàng: nói rõ giỏ trên web vẫn còn', async () => {
    mocks.importWebCart.mockResolvedValue({ moved: 1, short: 2 });
    useAuthStore.setState({ status: 'authenticated' });
    mount();
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith({ type: 'warning', text: '2 món không đủ hàng. Giỏ trên web vẫn còn.' }));
  });

  it('link đã xử lý trước đó: im lặng', async () => {
    mocks.importWebCart.mockResolvedValue(null);
    useAuthStore.setState({ status: 'authenticated' });
    mount();
    await waitFor(() => expect(useWebHandoff.getState().cart).toBeNull());
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('giỏ tài khoản đã có sẵn đủ món: im lặng, không báo "đã chuyển"', async () => {
    mocks.importWebCart.mockResolvedValue({ moved: 0, short: 0 });
    useAuthStore.setState({ status: 'authenticated' });
    mount();
    await waitFor(() => expect(useWebHandoff.getState().cart).toBeNull());
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('mất mạng: tự thử lại, hết lượt mới báo', async () => {
    vi.useFakeTimers();
    mocks.importWebCart.mockRejectedValue(new Error('mạng'));
    useAuthStore.setState({ status: 'authenticated' });
    mount();
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    vi.useRealTimers();
    expect(mocks.importWebCart).toHaveBeenCalledTimes(3);
    expect(mocks.notify).toHaveBeenCalledWith({ type: 'warning', text: 'Chưa chuyển được giỏ. Giỏ trên web vẫn còn.' });
  });
});
