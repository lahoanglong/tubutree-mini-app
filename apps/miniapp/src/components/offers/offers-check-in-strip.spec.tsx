import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getDailyCheckInStatus: vi.fn() }));
vi.mock('../../services/account-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getDailyCheckInStatus: mocks.getDailyCheckInStatus,
}));

import { OffersCheckInStrip } from './offers-check-in-strip';

const CHECK_IN = {
  checkedInToday: false,
  streakDays: 2,
  currentCycleDay: 3,
  todayPoints: 3,
  rewards: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, points: day, claimed: day < 3, isToday: day === 3 })),
};

type StripProps = Partial<React.ComponentProps<typeof OffersCheckInStrip>>;

function renderStrip(props: StripProps = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenGarden = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <OffersCheckInStrip authed onOpenGarden={onOpenGarden} {...props} />
    </QueryClientProvider>,
  );
  return { onOpenGarden };
}

const row = () => screen.queryByTestId('offers-garden-row');

beforeEach(() => {
  mocks.getDailyCheckInStatus.mockReset().mockResolvedValue(CHECK_IN);
});

describe('OffersCheckInStrip — dòng Vườn Xanh giữ chỗ (reserve, Điểm Xanh)', () => {
  it('đang tải trạng thái: vẫn vẽ dòng "Vườn Xanh" / "Mở Vườn Xanh", bấm mở được Vườn Xanh', async () => {
    mocks.getDailyCheckInStatus.mockReset().mockReturnValue(new Promise(() => {}));
    const { onOpenGarden } = renderStrip({ reserve: true });
    const held = row();
    expect(held).not.toBeNull();
    expect(held).toHaveAttribute('aria-label', 'Vườn Xanh');
    expect(held).toHaveTextContent('Mở Vườn Xanh');
    expect(held).not.toHaveTextContent('Tưới cây mỗi ngày');
    fireEvent.click(within(held!).getByRole('button'));
    expect(onOpenGarden).toHaveBeenCalledTimes(1);
  });

  it('trạng thái lỗi: giữ dòng chung (không gỡ làm trang nhảy), không báo đã/chưa điểm danh', async () => {
    mocks.getDailyCheckInStatus.mockReset().mockRejectedValue(new Error('boom'));
    renderStrip({ reserve: true });
    await act(async () => {});
    await act(async () => {});
    expect(mocks.getDailyCheckInStatus).toHaveBeenCalled();
    expect(row()).toHaveAttribute('aria-label', 'Vườn Xanh');
    expect(row()).toHaveTextContent('Mở Vườn Xanh');
    expect(screen.queryByText(/Hôm nay bạn (chưa|đã) điểm danh/)).toBeNull();
  });

  it('trạng thái về: đổi chữ tại chỗ, cùng một phần tử', async () => {
    let release!: (v: typeof CHECK_IN) => void;
    mocks.getDailyCheckInStatus.mockReset().mockReturnValue(new Promise((resolve) => { release = resolve; }));
    renderStrip({ reserve: true });
    const held = row();
    expect(held).toHaveAttribute('aria-label', 'Vườn Xanh');
    await act(async () => release(CHECK_IN));
    await waitFor(() => expect(held).toHaveAttribute('aria-label', 'Hôm nay bạn chưa điểm danh'));
    expect(row()).toBe(held);
    expect(held).toHaveTextContent('Mở Vườn Xanh');
  });

  it('không có reserve (Ưu đãi): lúc đang tải không vẽ dòng, như trước', async () => {
    mocks.getDailyCheckInStatus.mockReset().mockReturnValue(new Promise(() => {}));
    renderStrip();
    expect(row()).toBeNull();
  });

  it('không có reserve: trạng thái lỗi cũng không vẽ dòng', async () => {
    mocks.getDailyCheckInStatus.mockReset().mockRejectedValue(new Error('boom'));
    renderStrip();
    await act(async () => {});
    await act(async () => {});
    expect(mocks.getDailyCheckInStatus).toHaveBeenCalled();
    expect(row()).toBeNull();
  });

  it('chưa đăng nhập: reserve không tự vẽ dòng (chỉ showGuest mới vẽ), và không gọi API điểm danh', async () => {
    renderStrip({ authed: false, reserve: true });
    await act(async () => {});
    expect(row()).toBeNull();
    expect(mocks.getDailyCheckInStatus).not.toHaveBeenCalled();
  });

  it('showGuest: khách chưa đăng nhập vẫn thấy dòng với dòng phụ giới thiệu (không đổi)', async () => {
    renderStrip({ authed: false, showGuest: true });
    expect(row()).toHaveTextContent('Tưới cây mỗi ngày, nhận quà thật');
  });
});

describe('OffersCheckInStrip — tiêu đề cao bằng câu dài nhất (reserve, W81-07)', () => {
  it('reserve: hai câu chưa/đã điểm danh nằm ở data-ghost-* (::before/::after của member-polish.css), chữ thật đổi tại chỗ, không chữ ma nào vào DOM', async () => {
    let resolve!: (v: typeof CHECK_IN) => void;
    mocks.getDailyCheckInStatus.mockReset().mockReturnValue(new Promise((r) => { resolve = r; }));
    renderStrip({ reserve: true });
    const box = () => row()?.querySelector<HTMLElement>('.tubu-full-length') ?? null;
    const held = box();
    expect(held?.getAttribute('data-ghost-a')).toBe('Hôm nay bạn chưa điểm danh');
    expect(held?.getAttribute('data-ghost-b')).toBe('Hôm nay bạn đã điểm danh');
    expect(held?.textContent).toBe('Vườn Xanh');
    await act(async () => resolve(CHECK_IN));
    await waitFor(() => expect(box()?.textContent).toBe('Hôm nay bạn chưa điểm danh'));
    expect(box()).toBe(held);
  });

  it('không reserve (Ưu đãi): tiêu đề là chữ thường, không có ô giữ chỗ', async () => {
    renderStrip({ showGuest: true });
    await waitFor(() => expect(row()?.getAttribute('aria-label')).toBe('Hôm nay bạn chưa điểm danh'));
    expect(row()?.querySelector('.tubu-full-length')).toBeNull();
  });
});
