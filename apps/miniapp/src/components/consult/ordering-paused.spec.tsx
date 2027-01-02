import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../store/auth';
import { useOrderingPaused } from './ordering-paused';
import { ORDERING_PAUSED_FALLBACK_MS, OrderingPausedProvider } from './ordering-paused-provider';

const getPublicConfig = vi.fn();
vi.mock('../../services/shop-api', () => ({ getPublicConfig: () => getPublicConfig() }));

function Flag() {
  return <p>{useOrderingPaused() ? 'paused' : 'open'}</p>;
}

const mount = (client = new QueryClient()) => {
  render(
    <QueryClientProvider client={client}>
      <OrderingPausedProvider>
        <Flag />
      </OrderingPausedProvider>
    </QueryClientProvider>,
  );
  return client;
};

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('OrderingPausedProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getPublicConfig.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('không tải ngay lúc mở; không màn nào hỏi thì tự tải sau hạn chờ, không để lại observer', async () => {
    getPublicConfig.mockResolvedValue({ orderingPaused: true });
    const client = mount();
    await wait(ORDERING_PAUSED_FALLBACK_MS - 1);
    expect(getPublicConfig).not.toHaveBeenCalled();
    await wait(50);
    expect(screen.getByText('paused')).toBeTruthy();
    expect(client.getQueryCache().find({ queryKey: ['public-config'] })?.getObserversCount()).toBe(0);
  });

  it('màn khác đã tải cấu hình thì chỉ đọc bộ đệm, không gọi thêm', async () => {
    const client = new QueryClient();
    client.setQueryData(['public-config'], { orderingPaused: true });
    mount(client);
    await wait(ORDERING_PAUSED_FALLBACK_MS * 2);
    expect(screen.getByText('paused')).toBeTruthy();
    expect(getPublicConfig).not.toHaveBeenCalled();
  });

  it('observer đang tắt ở gốc đã tạo mục rỗng vẫn tự tải', async () => {
    getPublicConfig.mockResolvedValue({ orderingPaused: true });
    const client = new QueryClient();
    client.getQueryCache().build(client, { queryKey: ['public-config'] });
    mount(client);
    await wait(ORDERING_PAUSED_FALLBACK_MS + 50);
    expect(screen.getByText('paused')).toBeTruthy();
  });

  it('lần tải đầu lỗi thì thử lại sau đó', async () => {
    getPublicConfig.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ orderingPaused: true });
    mount(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    await wait(ORDERING_PAUSED_FALLBACK_MS + 50);
    expect(screen.getByText('open')).toBeTruthy();
    await wait(ORDERING_PAUSED_FALLBACK_MS * 2 + 50);
    expect(screen.getByText('paused')).toBeTruthy();
  });

  it.each([
    ['CUSTOMER', true, 'paused'],
    ['AFFILIATE', true, 'paused'],
    ['DEALER', true, 'paused'],
    ['STAFF', true, 'open'],
    ['ADMIN', true, 'open'],
    ['ADMIN', false, 'open'],
    ['CUSTOMER', false, 'open'],
  ])('vai %s, khoá %s: %s', async (role, orderingPaused, expected) => {
    useAuthStore.setState({ user: { role } as never });
    const client = new QueryClient();
    client.setQueryData(['public-config'], { orderingPaused });
    mount(client);
    expect(screen.getByText(expected)).toBeTruthy();
    expect(screen.queryByTestId('order-test-mode') !== null).toBe(orderingPaused && expected === 'open');
    useAuthStore.setState({ user: null });
  });

  it('khách được cấp đặt thử thì thấy nút mua và dải chế độ thử', () => {
    useAuthStore.setState({ user: { role: 'CUSTOMER', canTestOrder: true } as never });
    const client = new QueryClient();
    client.setQueryData(['public-config'], { orderingPaused: true });
    mount(client);
    expect(screen.getByText('open')).toBeTruthy();
    expect(screen.queryByTestId('order-test-mode')).not.toBeNull();
    useAuthStore.setState({ user: null });
  });

  it('cờ tắt thì đang bán bình thường', async () => {
    getPublicConfig.mockResolvedValue({});
    mount();
    await wait(ORDERING_PAUSED_FALLBACK_MS + 50);
    expect(screen.getByText('open')).toBeTruthy();
  });
});
