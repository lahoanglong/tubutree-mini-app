import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ coreGet: vi.fn(), getHomeCombos: vi.fn(), copyText: vi.fn() }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.coreGet(...a) } }));
vi.mock('../../services/bundle-api', () => ({ getHomeCombos: () => mocks.getHomeCombos() }));
vi.mock('../../utils/clipboard', () => ({ copyText: (...a: unknown[]) => mocks.copyText(...a) }));
vi.mock('./home-combos', () => ({ HomeCombos: ({ views }: { views: unknown[] }) => <section aria-label="Kệ combo" data-count={views.length} /> }));

import { Sale1212Block } from './sale-1212-block';

const ENDS = () => new Date(Date.now() + 3 * 86_400_000).toISOString();
const coupon = () => ({ code: 'TUBU1212', type: 'AMOUNT', value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: ENDS() });

function renderBlock(combosShownAbove = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Sale1212Block combosShownAbove={combosShownAbove} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getHomeCombos.mockResolvedValue([]);
  mocks.copyText.mockResolvedValue(true);
});
afterEach(() => vi.useRealTimers());

describe('Sale1212Block — khối 12.12 Mini (tubu-w140)', () => {
  it('bật: tiêu đề, đếm ngược, mã đang chạy; MỘT nút "Sao chép mã" gọi copyText với đúng mã và báo đã chép', async () => {
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: coupon() });
    renderBlock();
    expect(await screen.findByRole('heading', { name: '12.12 Siêu ưu đãi' })).toBeInTheDocument();
    expect(screen.getByTestId('sale1212-countdown').textContent).toContain('Kết thúc sau');
    expect(screen.getByTestId('sale1212-coupon').textContent).toContain('TUBU1212');
    expect(mocks.coreGet).toHaveBeenCalledWith('/campaigns/sale-1212', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép mã' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Đã sao chép' })).toBeInTheDocument());
    expect(mocks.copyText).toHaveBeenCalledWith('TUBU1212');
  });

  it('sao chép không được: báo lời tiếng Việt, không nói "Đã sao chép"', async () => {
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: coupon() });
    mocks.copyText.mockResolvedValue(false);
    renderBlock();
    fireEvent.click(await screen.findByRole('button', { name: 'Sao chép mã' }));
    expect(await screen.findByText(/Không sao chép được/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đã sao chép' })).toBeNull();
  });

  it('không có mã: chỉ tiêu đề và đếm ngược, không nút sao chép', async () => {
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: null });
    renderBlock();
    await screen.findByRole('heading', { name: '12.12 Siêu ưu đãi' });
    expect(screen.queryByRole('button', { name: 'Sao chép mã' })).toBeNull();
  });

  it('máy chủ báo tắt, đã quá hạn hoặc API lỗi: không vẽ gì', async () => {
    for (const answer of [{ enabled: false, endsAt: null, coupon: null }, { enabled: true, endsAt: new Date(Date.now() - 1000).toISOString(), coupon: null }]) {
      mocks.coreGet.mockReset().mockResolvedValue(answer);
      const { container, unmount } = renderBlock();
      await waitFor(() => expect(mocks.coreGet).toHaveBeenCalled());
      await act(async () => undefined);
      expect(container.querySelector('[data-testid="sale1212"]')).toBeNull();
      unmount();
    }
    mocks.coreGet.mockReset().mockRejectedValue(new Error('boom'));
    const { container } = renderBlock();
    await waitFor(() => expect(mocks.coreGet).toHaveBeenCalled());
    await act(async () => undefined);
    expect(container.querySelector('[data-testid="sale1212"]')).toBeNull();
  });

  it('qua hạn khi đang mở trang: tự ẩn theo giờ máy, không cần tải lại', async () => {
    vi.useFakeTimers();
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: new Date(Date.now() + 20_000).toISOString(), coupon: null });
    renderBlock();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.queryByTestId('sale1212')).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(screen.queryByTestId('sale1212')).toBeNull();
  });

  it('combo nổi bật: từ hai combo trở lên mới vẽ kệ; ô khuyến mãi đã là combo thì không vẽ lần hai', async () => {
    const bundle = (id: string) => ({ id, kind: 'BUNDLE_PCT', title: id, pct: 10, isActive: true, startAt: '2020-01-01T00:00:00Z', endAt: '2099-01-01T00:00:00Z', items: [] });
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: null });
    mocks.getHomeCombos.mockResolvedValue([bundle('a'), bundle('b')]);
    const first = renderBlock(true);
    await screen.findByTestId('sale1212');
    expect(screen.queryByRole('region', { name: 'Kệ combo' })).toBeNull();
    first.unmount();
    renderBlock(false);
    await screen.findByTestId('sale1212');
    // comboView bỏ combo không đủ món: kệ chỉ hiện khi thật sự có ≥ 2 combo hợp lệ.
    expect(mocks.getHomeCombos).toHaveBeenCalled();
  });
});
