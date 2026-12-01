import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orderActionPlan, orderHeadline, orderTrack, type TrackOrder } from '@tubutree/app-core/commerce/order-tracking';

const mocks = vi.hoisted(() => ({ openSnackbar: vi.fn(), copyText: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../../utils/clipboard', () => ({ copyText: mocks.copyText }));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

import { OrderActionBar } from './order-action-bar';
import { OrderShipping } from './order-shipping';
import { OrderTrackingPill } from './order-tracking-pill';
import { OrderStatusHero } from './order-status-hero';
import { OrderTrack } from './order-track';

const NOW = Date.parse('2026-11-05T05:00:00Z');
const order = (over: Partial<TrackOrder> = {}): TrackOrder => ({
  status: 'SHIPPING',
  createdAt: '2026-11-03T05:00:00Z',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  statusTimes: { CONFIRMED: '2026-11-03T06:00:00Z', PACKED: '2026-11-03T09:00:00Z', SHIPPING: '2026-11-04T02:00:00Z' },
  shippingHistory: [
    { at: '2026-11-04T02:00:00Z', status: 'Đã lấy hàng' },
    { at: '2026-11-05T01:00:00Z', status: 'Đang giao hàng' },
  ],
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe('OrderTrack', () => {
  it('một bước aria-current, giờ ngắn theo giờ Việt Nam, mốc hãng mới nhất trên cùng dưới bước Đang giao', () => {
    const track = orderTrack(order(), { etaLabel: '06/11 – 08/11' })!;
    render(<OrderTrack track={track} now={NOW} />);
    const list = screen.getByRole('list', { name: 'Hành trình đơn hàng' });
    const current = list.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]!.textContent).toContain('Đang giao');
    expect(screen.getByText('13:00 03/11')).toBeInTheDocument();
    const events = within(screen.getByRole('list', { name: 'Mốc vận chuyển' })).getAllByRole('listitem');
    expect(events.map((e) => e.querySelector('div')?.textContent)).toEqual(['Đang giao hàng', 'Đã lấy hàng']);
    expect(events[0]!.getAttribute('data-latest')).toBe('true');
    expect(screen.getByText('Dự kiến giao 06/11 – 08/11')).toBeInTheDocument();
  });

  it('đã giao: mọi bước "đã xong", không bước nào "đang diễn ra" và không có aria-current', () => {
    const track = orderTrack(order({ status: 'DELIVERED', statusTimes: { CONFIRMED: '2026-11-03T06:00:00Z', PACKED: '2026-11-03T09:00:00Z', SHIPPING: '2026-11-04T02:00:00Z', DELIVERED: '2026-11-05T02:00:00Z' } }))!;
    render(<OrderTrack track={track} now={NOW} />);
    const list = screen.getByRole('list', { name: 'Hành trình đơn hàng' });
    expect(list.querySelectorAll('[aria-current]')).toHaveLength(0);
    expect(list.querySelectorAll('[data-state="done"]')).toHaveLength(4);
    expect(list.textContent).toContain('Giao thành công, đã xong');
    expect(list.textContent).not.toContain('đang diễn ra');
  });

  it('bước chưa tới không có giờ', () => {
    const track = orderTrack(order({ status: 'CONFIRMED', shippingHistory: [] }))!;
    render(<OrderTrack track={track} now={NOW} />);
    const upcoming = screen.getByRole('list').querySelectorAll('[data-state="upcoming"]');
    expect(upcoming.length).toBe(3);
    for (const li of Array.from(upcoming)) expect(li.textContent).not.toMatch(/\d\d:\d\d/);
  });

  describe('mốc vận chuyển dài (W50B)', () => {
    const hops = [
      { at: '2026-11-04T02:00:00Z', status: 'Chờ lấy hàng' },
      { at: '2026-11-04T05:00:00Z', status: 'Đã lấy hàng' },
      { at: '2026-11-04T09:00:00Z', status: 'Nhập kho trung chuyển' },
      { at: '2026-11-05T01:00:00Z', status: 'Đang vận chuyển' },
      { at: '2026-11-05T03:00:00Z', status: 'Đang giao hàng' },
    ];
    const labels = () => within(screen.getByRole('list', { name: 'Mốc vận chuyển' })).getAllByRole('listitem').map((i) => i.querySelector('div')?.textContent);

    it('đúng 3 mốc hoặc ít hơn: hiện đủ, không có nút mở rộng', () => {
      for (const n of [1, 2, 3]) {
        const track = orderTrack(order({ shippingHistory: hops.slice(5 - n) }))!;
        const { unmount } = render(<OrderTrack track={track} now={NOW} />);
        expect(labels()).toHaveLength(n);
        expect(screen.queryByTestId('track-events-toggle')).toBeNull();
        unmount();
      }
    });

    it('5 mốc: mặc định 3 mốc mới nhất, nút "Xem thêm 2 mốc vận chuyển" mở đủ 5 rồi thu về 3', () => {
      const track = orderTrack(order({ shippingHistory: hops }))!;
      render(<OrderTrack track={track} now={NOW} />);
      expect(labels()).toEqual(['Đang giao hàng', 'Đang vận chuyển', 'Nhập kho trung chuyển']);
      const toggle = screen.getByTestId('track-events-toggle');
      expect(toggle).toHaveTextContent('Xem thêm 2 mốc vận chuyển');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).toHaveAttribute('aria-controls', screen.getByRole('list', { name: 'Mốc vận chuyển' }).id);
      expect(toggle.style.fontVariantNumeric).toBe('tabular-nums');
      expect(toggle.className).toContain('min-h-11');
      fireEvent.click(toggle);
      expect(labels()).toEqual(['Đang giao hàng', 'Đang vận chuyển', 'Nhập kho trung chuyển', 'Đã lấy hàng', 'Chờ lấy hàng']);
      expect(screen.getByTestId('track-events-toggle')).toHaveTextContent('Thu gọn mốc vận chuyển');
      expect(screen.getByTestId('track-events-toggle')).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(screen.getByTestId('track-events-toggle'));
      expect(labels()).toHaveLength(3);
      expect(screen.getByTestId('track-events-toggle')).toHaveTextContent('Xem thêm 2 mốc vận chuyển');
      expect(screen.getByTestId('track-events-toggle')).toHaveAttribute('aria-expanded', 'false');
    });

    it('mốc mới nhất giữ data-latest khi thu gọn và mở', () => {
      const track = orderTrack(order({ shippingHistory: hops }))!;
      render(<OrderTrack track={track} now={NOW} />);
      const latest = () => within(screen.getByRole('list', { name: 'Mốc vận chuyển' })).getAllByRole('listitem').filter((i) => i.getAttribute('data-latest') === 'true').map((i) => i.querySelector('div')?.textContent);
      expect(latest()).toEqual(['Đang giao hàng']);
      fireEvent.click(screen.getByTestId('track-events-toggle'));
      expect(latest()).toEqual(['Đang giao hàng']);
    });
  });
});

describe('OrderShipping', () => {
  const trail = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ label: `Mốc ${n - i}`, at: `2026-11-0${Math.min(9, n - i)}T02:00:00Z`, latest: i === 0 }));
  const items = () => within(screen.getByRole('list', { name: 'Mốc vận chuyển' })).getAllByRole('listitem');

  it('không có hãng, mã, mốc nào thì không dựng gì', () => {
    const { container } = render(<OrderShipping />);
    expect(container).toBeEmptyDOMElement();
  });

  it('có mã: mã nằm trên viên chép mã trong thẻ (số đều), đó là nút DUY NHẤT của thẻ; dòng "Đơn vị vận chuyển" riêng không lặp vì viên đã in hãng', () => {
    render(<OrderShipping partner="Giao Hàng Nhanh" code="GHN123" />);
    const pill = within(screen.getByTestId('order-shipping')).getByTestId('order-tracking-pill');
    expect(within(pill).getByText('GHN123').getAttribute('style')).toContain('tabular-nums');
    expect(within(screen.getByTestId('order-shipping')).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByText('Đơn vị vận chuyển')).toBeNull();
  });

  it('chưa có mã mà đã có hãng: dòng "Đơn vị vận chuyển" và không có nút chép', () => {
    render(<OrderShipping partner="Giao Hàng Nhanh" />);
    expect(screen.getByText('Đơn vị vận chuyển')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('thẻ gộp (W47): tiêu đề, viên mã (trên hành trình, thấy không phải cuộn), hành trình (children), trạng thái hãng, rồi địa chỉ nhận cuối thẻ sau vạch ngăn', () => {
    render(
      <OrderShipping partner="GHN" code="GHN123" status="Đang giao hàng" address={<div data-testid="addr">Nguyễn A · 0901</div>}>
        <div data-testid="journey">hành trình</div>
      </OrderShipping>,
    );
    const card = screen.getByTestId('order-shipping');
    const order = [...card.querySelectorAll('h2, [data-testid="journey"], [data-testid="order-tracking-pill"], [data-testid="order-shipping-address"]')].map(
      (el) => el.getAttribute('data-testid') ?? el.tagName,
    );
    expect(order).toEqual(['H2', 'order-tracking-pill', 'journey', 'order-shipping-address']);
    expect(screen.getByTestId('order-shipping-address').style.borderTop).toContain('1px solid');
    expect(within(screen.getByTestId('order-shipping-address')).getByTestId('addr')).toBeInTheDocument();
  });

  it('chỉ có hành trình hay chỉ có địa chỉ vẫn dựng thẻ', () => {
    const { unmount } = render(<OrderShipping><div>hành trình</div></OrderShipping>);
    expect(screen.getByTestId('order-shipping')).toBeInTheDocument();
    unmount();
    render(<OrderShipping address={<div>địa chỉ</div>} />);
    expect(screen.getByTestId('order-shipping')).toBeInTheDocument();
  });

  it('mốc mới nhất có data-latest="true", các mốc còn lại không có', () => {
    render(<OrderShipping code="GHN123" events={trail(3)} />);
    expect(items().map((li) => li.getAttribute('data-latest'))).toEqual(['true', null, null]);
  });

  it('5 mốc: mặc định 3 mốc đầu, nút "Xem thêm 2 mốc vận chuyển" mở đủ 5 rồi thu về 3; 3 mốc thì không có nút', () => {
    const { unmount } = render(<OrderShipping code="GHN123" events={trail(5)} />);
    expect(items()).toHaveLength(3);
    expect(screen.getByTestId('track-events-toggle')).toHaveTextContent('Xem thêm 2 mốc vận chuyển');
    expect(screen.getByTestId('track-events-toggle')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByTestId('track-events-toggle'));
    expect(items()).toHaveLength(5);
    expect(screen.getByTestId('track-events-toggle')).toHaveTextContent('Thu gọn mốc vận chuyển');
    expect(screen.getByTestId('track-events-toggle')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByTestId('track-events-toggle'));
    expect(items()).toHaveLength(3);
    unmount();
    render(<OrderShipping code="GHN123" events={trail(3)} />);
    expect(screen.queryByTestId('track-events-toggle')).toBeNull();
    expect(items()).toHaveLength(3);
  });

  it('hiện hãng, mã và trạng thái hãng', () => {
    render(<OrderShipping partner="Giao Hàng Nhanh" code="GHN123" status="Đang giao hàng" />);
    expect(screen.getByTestId('order-tracking-pill')).toHaveTextContent('GHN123 · Giao Hàng Nhanh');
    expect(screen.getByText('Đang giao hàng')).toBeInTheDocument();
  });

  it('có mốc truyền riêng (đơn đã hoàn) thì liệt kê mới nhất trên cùng', () => {
    render(
      <OrderShipping
        events={[
          { label: 'Giao hàng thành công', at: '2026-11-04T02:00:00Z', latest: true },
          { label: 'Đã lấy hàng', at: '2026-11-03T02:00:00Z', latest: false },
        ]}
      />,
    );
    const items = within(screen.getByRole('list', { name: 'Mốc vận chuyển' })).getAllByRole('listitem');
    expect(items.map((i) => i.querySelector('div')?.textContent)).toEqual(['Giao hàng thành công', 'Đã lấy hàng']);
  });
});

describe('OrderShipping: chép mã ở mọi trạng thái đơn (W47, viên trong thẻ là nút chép duy nhất)', () => {
  const copyButtons = () => screen.queryAllByRole('button', { name: /^Sao chép mã vận đơn/ });

  it('chép đúng mã và báo tại chỗ, lỗi thì nhắc chép tay; tên đọc nêu mã kèm hãng', async () => {
    mocks.copyText.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    render(<OrderShipping partner="Giao Hàng Nhanh" code="GHN123" />);
    const button = screen.getByRole('button', { name: 'Sao chép mã vận đơn GHN123 (Giao Hàng Nhanh)' });
    expect(button).toHaveTextContent('Chép mã');
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    fireEvent.click(button);
    expect(mocks.copyText).toHaveBeenCalledWith('GHN123');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Đã sao chép mã vận đơn'));
    expect(mocks.openSnackbar).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Không sao chép được — hãy chép mã thủ công.'));
  });

  it.each(['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED', 'CANCELLED', 'RETURNED'] as const)(
    'đơn %s có mã: đúng MỘT nút chép, nằm trong thẻ Vận chuyển',
    (status) => {
      const o = order({ status, shippingCode: 'GHN123' });
      render(<OrderShipping code={o.shippingCode} partner="GHN" />);
      expect(copyButtons()).toHaveLength(1);
      expect(within(screen.getByTestId('order-shipping')).getAllByRole('button')).toHaveLength(1);
    },
  );
});

describe('OrderTrackingPill: viên vận đơn chạm để chép mã (Mini không mở trang hãng)', () => {
  it('in mã và hãng, tên truy cập nêu mã kèm hãng (PO A3), chữ hiện "Chép mã"; không có liên kết ra trang hãng', () => {
    render(<OrderTrackingPill code="GHN123" partner="Giao Hàng Nhanh" />);
    const button = screen.getByRole('button', { name: 'Sao chép mã vận đơn GHN123 (Giao Hàng Nhanh)' });
    expect(button).toHaveTextContent('GHN123 · Giao Hàng NhanhChép mã');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each([undefined, null, ''])('không có hãng (%s): in và đọc chỉ mã, không có cặp ngoặc rỗng', (partner) => {
    render(<OrderTrackingPill code="GHN123" partner={partner} />);
    expect(screen.getByRole('button', { name: 'Sao chép mã vận đơn GHN123' })).toHaveTextContent('GHN123Chép mã');
  });

  it('chép đúng mã và báo thành công tại chỗ, lỗi thì nhắc chép tay', async () => {
    mocks.copyText.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    render(<OrderTrackingPill code="GHN123" partner="Giao Hàng Nhanh" />);
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép mã vận đơn GHN123 (Giao Hàng Nhanh)' }));
    expect(mocks.copyText).toHaveBeenCalledWith('GHN123');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Đã sao chép mã vận đơn'));
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép mã vận đơn GHN123 (Giao Hàng Nhanh)' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Không sao chép được — hãy chép mã thủ công.'));
  });
});

describe('OrderTrackingPill: chép mã khoá chạm đúp, báo tại chỗ, số đều (W69A)', () => {
  const copyButton = () => screen.getByRole('button', { name: 'Sao chép mã vận đơn GHN123' });
  const deferred = () => {
    let resolve!: (ok: boolean) => void;
    const promise = new Promise<boolean>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  afterEach(() => vi.useRealTimers());

  it('vùng báo role=status có sẵn và rỗng trước khi bấm', () => {
    render(<OrderTrackingPill code="GHN123" />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('chạm đúp "Chép mã" trong cùng một khung hình chỉ chép một lần', async () => {
    const d = deferred();
    mocks.copyText.mockReturnValueOnce(d.promise);
    render(<OrderTrackingPill code="GHN123" />);
    act(() => {
      fireEvent.click(copyButton());
      fireEvent.click(copyButton());
    });
    expect(mocks.copyText).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve(true));
  });

  it('khoá nhả sau khi chép xong: lần bấm sau chép lại', async () => {
    mocks.copyText.mockResolvedValue(true);
    render(<OrderTrackingPill code="GHN123" />);
    await act(async () => {
      fireEvent.click(copyButton());
    });
    await act(async () => {
      fireEvent.click(copyButton());
    });
    expect(mocks.copyText).toHaveBeenCalledTimes(2);
  });

  it('chép được: báo "Đã sao chép mã vận đơn" ngay dưới mã (không bắn snackbar) rồi tự tắt sau 2 giây', async () => {
    vi.useFakeTimers();
    mocks.copyText.mockResolvedValue(true);
    render(<OrderTrackingPill code="GHN123" />);
    await act(async () => {
      fireEvent.click(copyButton());
    });
    expect(screen.getByRole('status')).toHaveTextContent('Đã sao chép mã vận đơn');
    expect(screen.getByText('Đã sao chép mã vận đơn').getAttribute('style')).toContain('--color-text-success');
    expect(mocks.openSnackbar).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1999));
    expect(screen.getByRole('status')).toHaveTextContent('Đã sao chép mã vận đơn');
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('chép lỗi: nhắc chép tay bằng chữ đỏ, giữ 4 giây rồi tự tắt', async () => {
    vi.useFakeTimers();
    mocks.copyText.mockResolvedValue(false);
    render(<OrderTrackingPill code="GHN123" />);
    await act(async () => {
      fireEvent.click(copyButton());
    });
    expect(screen.getByRole('status')).toHaveTextContent('Không sao chép được — hãy chép mã thủ công.');
    expect(screen.getByText(/Không sao chép được/).getAttribute('style')).toContain('--color-text-danger');
    expect(mocks.openSnackbar).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(3999));
    expect(screen.getByRole('status')).toHaveTextContent('Không sao chép được');
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('chép lần hai khi báo cũ còn hiện: đếm lại đủ 2 giây, báo không tắt sớm', async () => {
    vi.useFakeTimers();
    mocks.copyText.mockResolvedValue(true);
    render(<OrderTrackingPill code="GHN123" />);
    await act(async () => {
      fireEvent.click(copyButton());
    });
    act(() => vi.advanceTimersByTime(1500));
    await act(async () => {
      fireEvent.click(copyButton());
    });
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.getByRole('status')).toHaveTextContent('Đã sao chép mã vận đơn');
    act(() => vi.advanceTimersByTime(500));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('chép lần hai khi báo cũ còn hiện: dòng báo dựng lại để trình đọc màn hình đọc lại', async () => {
    mocks.copyText.mockResolvedValue(true);
    render(<OrderTrackingPill code="GHN123" />);
    await act(async () => {
      fireEvent.click(copyButton());
    });
    const first = screen.getByText('Đã sao chép mã vận đơn');
    await act(async () => {
      fireEvent.click(copyButton());
    });
    const second = screen.getByText('Đã sao chép mã vận đơn');
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
  });

  it('tháo màn khi báo còn hiện: không còn hẹn giờ treo', async () => {
    vi.useFakeTimers();
    mocks.copyText.mockResolvedValue(true);
    const { unmount } = render(<OrderTrackingPill code="GHN123" />);
    await act(async () => {
      fireEvent.click(copyButton());
    });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('mã vận đơn số đều (tabular-nums) và viên chạm cao ít nhất 44px (lớp touch-target)', () => {
    render(<OrderTrackingPill code="GHN123" />);
    expect(screen.getByText('GHN123').getAttribute('style')).toContain('tabular-nums');
    expect(copyButton().className).toContain('touch-target');
  });
});

describe('OrderStatusHero', () => {
  const tone = { bg: 'var(--color-status-info-bg)', fg: 'var(--color-status-info-fg)' };
  // Mốc "Đặt lúc" đọc năm theo giờ thật (khác năm thì thêm "/yyyy"): ghim đồng hồ ở NOW như dữ liệu đơn, kẻo từ 01/01/2027 chữ thành "12:00 03/11/2026".
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const parts = () => [...screen.getByTestId('status-hero').children];

  it('tối đa ba phần tử (W47): mốc ngày, trạng thái, MỘT câu; đơn đang giao có ngày dự kiến thì câu đó là ngày giao', () => {
    const headline = orderHeadline(order(), { now: NOW, etaLabel: '06/11 – 08/11', returnDays: 7 });
    render(<OrderStatusHero headline={headline} statusLabel="Đang giao" stamp={{ label: 'Đặt lúc', at: '2026-11-03T05:00:00Z' }} tone={tone} />);
    expect(screen.getByRole('heading', { name: 'Đang giao' })).toBeInTheDocument();
    expect(screen.getByTestId('order-milestone')).toHaveTextContent('Dự kiến giao 06/11 – 08/11');
    expect(screen.getByText('12:00 03/11')).toBeInTheDocument();
    expect(parts()).toHaveLength(3);
    expect(screen.queryByText('Đơn đang trên đường giao đến bạn.')).toBeNull();
    expect(screen.queryByTestId('order-next')).toBeNull();
  });

  it('đơn đang đi chưa có ngày giao dự kiến: câu là bước kế (vì sao không huỷ được), không lặp câu trạng thái', () => {
    const headline = orderHeadline(order(), { now: NOW, returnDays: 7 });
    render(<OrderStatusHero headline={headline} statusLabel="Đang giao" stamp={{ label: 'Đặt lúc', at: '2026-11-03T05:00:00Z' }} tone={tone} />);
    expect(screen.getByTestId('order-next')).toHaveTextContent('không huỷ được');
    expect(screen.queryByText('Đơn đang trên đường giao đến bạn.')).toBeNull();
    expect(parts()).toHaveLength(3);
  });

  it('đơn huỷ không lý do: câu là bước kế (mua lại), không có mốc', () => {
    const headline = orderHeadline(order({ status: 'CANCELLED' }), { now: NOW });
    render(<OrderStatusHero headline={headline} statusLabel="Đã huỷ" stamp={{ label: 'Huỷ lúc', at: '2026-11-03T05:00:00Z' }} tone={tone} />);
    expect(screen.queryByTestId('order-milestone')).toBeNull();
    expect(screen.queryByTestId('order-cancel-reason')).toBeNull();
    expect(screen.getByTestId('order-next')).toBeInTheDocument();
    expect(parts()).toHaveLength(3);
  });

  it('đơn huỷ có lý do từ API: lý do là câu duy nhất', () => {
    const headline = orderHeadline(order({ status: 'CANCELLED', cancelReason: 'Bạn đã huỷ: Đổi ý, không muốn mua nữa' }), { now: NOW });
    render(<OrderStatusHero headline={headline} statusLabel="Đã huỷ" stamp={{ label: 'Huỷ lúc', at: '2026-11-03T05:00:00Z' }} tone={tone} />);
    expect(screen.getByTestId('order-cancel-reason')).toHaveTextContent('Bạn đã huỷ: Đổi ý, không muốn mua nữa');
    expect(screen.queryByTestId('order-next')).toBeNull();
    expect(parts()).toHaveLength(3);
  });

  it('lý do huỷ là chuỗi dài không dấu cách (link, số tài khoản): được ngắt dòng, không đẩy trang cuộn ngang', () => {
    const long = `Bạn đã huỷ: Lý do khác. https://example.com/${'a'.repeat(80)}`;
    const headline = orderHeadline(order({ status: 'CANCELLED', cancelReason: long }), { now: NOW });
    render(<OrderStatusHero headline={headline} statusLabel="Đã huỷ" stamp={{ label: 'Huỷ lúc', at: '2026-11-03T05:00:00Z' }} tone={tone} />);
    expect(screen.getByTestId('order-cancel-reason').style.overflowWrap).toBe('anywhere');
  });
});

describe('OrderActionBar', () => {
  it('nút chính gọi onAction; menu liệt kê nút phụ và đóng sau khi chọn', () => {
    const onAction = vi.fn();
    const plan = orderActionPlan(order({ status: 'DELIVERED', deliveredAt: '2026-11-04T05:00:00Z', items: [{ id: 'l1', productSlug: 'a' }] }), { now: NOW });
    render(<OrderActionBar plan={plan} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mua lại đơn này' }));
    expect(onAction).toHaveBeenLastCalledWith('reorder');
    fireEvent.click(screen.getByRole('button', { name: 'Thêm thao tác' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yêu cầu đổi/trả' }));
    expect(onAction).toHaveBeenLastCalledWith('return');
  });

  it('không có nút phụ thì không có nút "Thêm thao tác"; ghi chú hiện trên nút chính', () => {
    const plan = orderActionPlan(order(), { now: NOW });
    render(<OrderActionBar plan={plan} note="Còn 2 giờ để thanh toán" onAction={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Thêm thao tác' })).toBeNull();
    expect(screen.getByTestId('order-action-note')).toHaveTextContent('Còn 2 giờ để thanh toán');
  });
});
