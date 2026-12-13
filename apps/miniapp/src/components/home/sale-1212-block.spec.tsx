import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ coreGet: vi.fn(), getHomeCombos: vi.fn(), copyText: vi.fn() }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.coreGet(...a) } }));
vi.mock('../../services/bundle-api', () => ({ getHomeCombos: () => mocks.getHomeCombos() }));
vi.mock('../../utils/clipboard', () => ({ copyText: (...a: unknown[]) => mocks.copyText(...a) }));
vi.mock('./home-combos', () => ({
  HomeCombos: ({ views }: { views: { total: number; comboTotal: number }[] }) => <section aria-label="Kệ combo" data-count={views.length} data-saving={views.map((v) => v.total - v.comboTotal).join()} />,
}));

import { describeNested, findNestedInteractive } from '../ui/nested-interactive';
import { Sale1212Block } from './sale-1212-block';

const PINNED_NOW = new Date('2026-12-11T05:00:00.000Z');
const ENDS = () => new Date(Date.now() + 3 * 86_400_000).toISOString();
const coupon = () => ({ code: 'TUBU1212', type: 'AMOUNT', value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: ENDS() });

function renderBlock(combosShownAbove = false, shell?: { marginTop: string }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Sale1212Block combosShownAbove={combosShownAbove} shell={shell} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(PINNED_NOW);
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
    vi.useRealTimers();
    vi.useFakeTimers({ now: PINNED_NOW });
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

  it('combo nổi bật ghi đúng số giỏ trừ của máy chủ (trần bộ nhân viên), không phải phép % ở máy khách', async () => {
    const product = (id: string) => ({ id, slug: `sp-${id}`, name: id, brand: 'B', thumbnail: null, basePrice: 500_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}` });
    const line = (id: string) => ({ productId: id, variationId: `v-${id}`, maxQty: 1, addonPrice: null, inStock: true, product: product(id) });
    const trio = (id: string, saving?: number) => ({ id, kind: 'BUNDLE_PCT', title: id, pct: 10, endAt: ENDS(), anchorProductId: null, items: ['a', 'b', 'c'].map((k) => line(`${id}${k}`)), saving });
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: null });
    mocks.getHomeCombos.mockResolvedValue([trio('x', 100_000), trio('y')]);
    renderBlock(false);
    expect((await screen.findByRole('region', { name: 'Kệ combo' })).getAttribute('data-saving')).toBe('100000,150000');
  });

  it('đếm ngược là role="timer": tên đọc theo phút (không có giây), chữ nhìn thấy ẩn khỏi trình đọc', async () => {
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: new Date(Date.now() + 2 * 86_400_000 + 5 * 3_600_000 + 30_000).toISOString(), coupon: null });
    renderBlock();
    const timer = await screen.findByRole('timer');
    expect(timer).toHaveAccessibleName('Kết thúc sau 2 ngày 5 giờ');
    expect(screen.getByTestId('sale1212-countdown')).toContainElement(timer);
    expect(timer.textContent).not.toMatch(/giây|\d{2}:\d{2}:\d{2}/);
    expect(timer.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('"Đã sao chép" được thông báo trong vùng role="status" luôn có mặt; lỗi cũng vào đúng vùng đó', async () => {
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: coupon() });
    renderBlock();
    const copyButton = await screen.findByRole('button', { name: 'Sao chép mã' });
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();
    fireEvent.click(copyButton);
    await waitFor(() => expect(status).toHaveTextContent('Đã sao chép'));
    expect(screen.getByRole('status')).toBe(status);
    mocks.copyText.mockResolvedValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Đã sao chép' }));
    await waitFor(() => expect(status).toHaveTextContent(/Không sao chép được/));
    expect(status).not.toHaveTextContent('Đã sao chép');
  });

  it('vỏ khối (shell): có dữ liệu thì tự mang data-home-block="sale1212" và lề; không có gì để vẽ (tắt, quá hạn, API lỗi) thì không có vỏ', async () => {
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: null });
    const shown = renderBlock(false, { marginTop: 'var(--space-block)' });
    const shell = await waitFor(() => {
      const el = shown.container.querySelector<HTMLElement>('[data-home-block="sale1212"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(shell.style.marginTop).toBe('var(--space-block)');
    expect(shell).toContainElement(screen.getByTestId('sale1212'));
    shown.unmount();
    for (const answer of [{ enabled: false, endsAt: null, coupon: null }, { enabled: true, endsAt: new Date(Date.now() - 1000).toISOString(), coupon: null }, new Error('boom')]) {
      mocks.coreGet.mockReset();
      if (answer instanceof Error) mocks.coreGet.mockRejectedValue(answer);
      else mocks.coreGet.mockResolvedValue(answer);
      const { container, unmount } = renderBlock(false, { marginTop: 'var(--space-block)' });
      await waitFor(() => expect(mocks.coreGet).toHaveBeenCalled());
      await act(async () => undefined);
      expect(container.querySelector('[data-home-block="sale1212"]')).toBeNull();
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('không truyền shell (cha đã có vỏ của ô khuyến mãi): không tự thêm vỏ', async () => {
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: null });
    const { container } = renderBlock();
    await screen.findByTestId('sale1212');
    expect(container.querySelector('[data-home-block]')).toBeNull();
  });

  it('truy cập: vùng có tên và heading h2, mọi nút có tên và cao 44px, không lồng phần tử tương tác', async () => {
    mocks.coreGet.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: coupon() });
    const { container } = renderBlock();
    await screen.findByRole('button', { name: 'Sao chép mã' });
    expect(screen.getByRole('region', { name: '12.12 Siêu ưu đãi' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: '12.12 Siêu ưu đãi' })).toBeInTheDocument();
    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(0);
    buttons.forEach((b) => {
      expect(b).toHaveAccessibleName();
      expect(parseFloat(b.style.minHeight)).toBeGreaterThanOrEqual(44);
    });
    expect(findNestedInteractive(container).map(describeNested)).toEqual([]);
  });
});
