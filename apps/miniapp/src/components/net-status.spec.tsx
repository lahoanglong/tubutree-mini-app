import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const snack = vi.hoisted(() => ({ openSnackbar: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useSnackbar: () => snack }));

import { NetStatus } from './net-status';
import { NET_SLOW_MS, reloadApp, resetNetActivity, trackRequest } from '../services/net-activity';
import { vi as copy } from '../i18n/vi';

const setOnline = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);

function mount(onTap: () => void = () => undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <button type="button" onClick={onTap}>
        Bấm
      </button>
      <NetStatus />
    </QueryClientProvider>,
  );
  return client;
}

describe('NetStatus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetNetActivity();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('nút im lặng gọi API: thanh tiến độ hiện trong 0,2 giây, quá 5 giây thì nói mạng chậm đúng một lần', () => {
    mount(() => void trackRequest('/x', undefined, () => new Promise(() => undefined)));
    fireEvent.click(screen.getByText('Bấm'));
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.getByTestId('net-bar')).toBeInTheDocument();
    expect(snack.openSnackbar).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(NET_SLOW_MS * 2));
    expect(snack.openSnackbar).toHaveBeenCalledTimes(1);
    expect(snack.openSnackbar.mock.calls[0]![0].text).toBe(copy.errors.slow);
  });

  it('mất mạng: nói ngay; "Thử lại" lúc chưa có mạng thì nói lại, có mạng rồi thì tải lại phần đang lỗi', () => {
    const client = mount();
    const refetch = vi.spyOn(client, 'refetchQueries').mockResolvedValue();
    setOnline(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    const said = snack.openSnackbar.mock.calls[0]![0];
    expect(said.text).toBe(copy.errors.offline);
    expect(said.action.text).toBe(copy.common.retry);
    said.action.onClick();
    act(() => void vi.advanceTimersByTime(500));
    expect(snack.openSnackbar).toHaveBeenCalledTimes(2);
    expect(refetch).not.toHaveBeenCalled();
    setOnline(true);
    said.action.onClick();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('mở app lúc đã mất mạng: cũng nói ngay', () => {
    setOnline(false);
    mount();
    expect(snack.openSnackbar.mock.calls[0]![0].text).toBe(copy.errors.offline);
  });

  it('tải lại app lúc mất mạng: không nạp lại trang (ra màn trắng), chỉ nói mất mạng', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    mount();
    setOnline(false);
    act(() => reloadApp());
    expect(reload).not.toHaveBeenCalled();
    expect(snack.openSnackbar.mock.calls[0]![0].text).toBe(copy.errors.offline);
    setOnline(true);
    reloadApp();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
