import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openSnackbar: vi.fn(),
  keySeq: 0,
  params: {} as Record<string, string>,
  location: { pathname: '/rewards/mine', search: '', state: null as unknown },
  auth: { status: 'authenticated' as 'idle' | 'loading' | 'authenticated' | 'error' },
  login: vi.fn(),
  ensurePhone: vi.fn(),
  publicConfig: { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } },
  getMyRedemptions: vi.fn(),
  useCoupon: vi.fn(),
  gifts: vi.fn(),
  post: vi.fn(),
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.gifts, post: mocks.post } }));

vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  Sheet: ({ visible, children }: { visible: boolean; children: ReactNode }) => (visible ? <div data-testid="zaui-sheet">{children}</div> : null),
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
  useParams: () => mocks.params,
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/api', () => ({
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'lỗi'),
  getLoadErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'lỗi'),
  isNotFoundError: (e: unknown) => (e as { status?: number } | null)?.status === 404,
}));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel?: (s: unknown) => unknown) => {
    const state = { status: mocks.auth.status, login: mocks.login, ensurePhone: mocks.ensurePhone };
    return sel ? sel(state) : state;
  },
}));
vi.mock('../utils/idempotency', () => ({ newIdempotencyKey: () => `key-${++mocks.keySeq}` }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => mocks.publicConfig }));
vi.mock('../services/account-api', () => ({ getMyRedemptions: mocks.getMyRedemptions }));
vi.mock('../services/waste-api', async (orig) => ({ ...(await orig<object>()) }));
vi.mock('../hooks/use-coupon-use', () => ({ useCouponUse: () => ({ copy: vi.fn(), apply: mocks.useCoupon }) }));
vi.mock('../components/qr-code', () => ({ QrCode: ({ value }: { value: string }) => <div data-testid="qr">{value}</div> }));

import RewardsMinePage from './rewards-mine';
import { makeGiftRedemption } from '../services/waste-test-fixtures';
import { describeNested, findNestedInteractive } from '../components/ui/nested-interactive';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={qc}>
      <RewardsMinePage />
    </QueryClientProvider>,
  );
  return { ...utils, qc };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.keySeq = 0;
  mocks.auth.status = 'authenticated';
  mocks.gifts.mockResolvedValue({ gifts: [] });
  mocks.post.mockResolvedValue({ ok: true });
});

const GIFT = { id: 'g1', label: 'Bình nước Tubu', status: 'AVAILABLE', expiresAt: '2027-01-10T16:59:59.999Z', live: true, sub: 'Còn 11 ngày' };

describe('/rewards/mine — quà trúng ở vòng quay', () => {
  it('chỉ có quà vòng quay: hiện Túi quà, không báo chưa đổi quà; "Nhận quà ngay" bỏ quà vào giỏ rồi mở giỏ', async () => {
    mocks.getMyRedemptions.mockResolvedValue([]);
    mocks.gifts.mockResolvedValue({ gifts: [GIFT] });
    renderPage();
    const take = await screen.findByText('Nhận quà ngay');
    expect(screen.queryByText('Bạn chưa đổi quà nào')).toBeNull();
    fireEvent.click(take);
    await vi.waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
    expect(mocks.gifts).toHaveBeenCalledWith('/event-wheel/gifts');
    expect(mocks.post).toHaveBeenCalledWith('/event-wheel/gifts/g1/cart', { platform: 'miniapp', on: true });
    expect(mocks.navigate.mock.calls[0]![0]).toBe('/cart');
  });
  it('quà tạm hết hàng: báo lời máy chủ, không sang giỏ; bấm dồn chỉ gửi một lần', async () => {
    mocks.getMyRedemptions.mockResolvedValue([makeGiftRedemption()]);
    mocks.gifts.mockResolvedValue({ gifts: [GIFT] });
    mocks.post.mockRejectedValue(new Error('Quà tạm hết hàng.'));
    renderPage();
    const take = await screen.findByText('Nhận quà ngay');
    fireEvent.click(take);
    fireEvent.click(take);
    await vi.waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Quà tạm hết hàng.' })));
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.getByText('Gói hạt giống Tubu')).toBeInTheDocument();
  });
  it('không tải được Túi quà và không có quà đổi: không được báo chưa có quà', async () => {
    mocks.getMyRedemptions.mockResolvedValue([]);
    mocks.gifts.mockRejectedValue(new Error('mất mạng'));
    renderPage();
    expect(await screen.findByText('mất mạng')).toBeInTheDocument();
    expect(screen.queryByText('Bạn chưa đổi quà nào')).toBeNull();
  });
  it('túi quà chưa trả lời thì còn khung chờ: danh sách không hiện trước rồi bị túi quà đẩy xuống', async () => {
    let open = (_: unknown) => {};
    mocks.getMyRedemptions.mockResolvedValue([makeGiftRedemption()]);
    mocks.gifts.mockReturnValue(new Promise((r) => (open = r)));
    renderPage();
    await vi.waitFor(() => expect(mocks.getMyRedemptions).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Gói hạt giống Tubu')).toBeNull();
    open({ gifts: [GIFT] });
    expect(await screen.findByText('Gói hạt giống Tubu')).toBeInTheDocument();
    expect(screen.getByText('Bình nước Tubu')).toBeInTheDocument();
  });
  it('tải túi quà lỗi khi đã có quà đổi: vẫn hiện quà đổi, có Thử lại, thử lại thì thấy quà vòng quay', async () => {
    mocks.getMyRedemptions.mockResolvedValue([makeGiftRedemption()]);
    mocks.gifts.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue({ gifts: [GIFT] });
    renderPage();
    expect(await screen.findByText('Gói hạt giống Tubu')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Thử lại'));
    expect(await screen.findByText('Bình nước Tubu')).toBeInTheDocument();
    expect(screen.queryByText('Thử lại')).toBeNull();
  });
  it('bấm Thử lại: khối lỗi giữ chỗ trong lúc chờ; quà về thì chèn dưới danh sách', async () => {
    let open = (_: unknown) => {};
    mocks.getMyRedemptions.mockResolvedValue([makeGiftRedemption()]);
    mocks.gifts.mockRejectedValueOnce(new Error('mất mạng')).mockReturnValue(new Promise((r) => (open = r)));
    renderPage();
    fireEvent.click(await screen.findByText('Thử lại'));
    await vi.waitFor(() => expect(mocks.gifts).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText('Thử lại')).toBeInTheDocument();
    expect(screen.getByText('mất mạng')).toBeInTheDocument();
    open({ gifts: [GIFT] });
    const gift = await screen.findByText('Bình nước Tubu');
    expect(screen.queryByText('Thử lại')).toBeNull();
    expect(screen.getByText('Gói hạt giống Tubu').compareDocumentPosition(gift) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('túi quà treo quá 3 giây: hiện mã đổi quà trước, quà về sau nằm dưới danh sách', async () => {
    let open = (_: unknown) => {};
    mocks.getMyRedemptions.mockResolvedValue([makeGiftRedemption()]);
    mocks.gifts.mockReturnValue(new Promise((r) => (open = r)));
    renderPage();
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.queryByText('Gói hạt giống Tubu')).toBeNull();
    const first = await screen.findByText('Gói hạt giống Tubu', undefined, { timeout: 4000 });
    open({ gifts: [GIFT] });
    const gift = await screen.findByText('Bình nước Tubu');
    expect(first.compareDocumentPosition(gift) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }, 10_000);
  it('túi trống còn trong bộ nhớ đệm, không có quà đổi, hỏi lại quá 3 giây: vẫn không báo chưa có quà', async () => {
    mocks.getMyRedemptions.mockResolvedValue([]);
    mocks.gifts.mockReturnValue(new Promise(() => {}));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['event-wheel', 'gifts'], { gifts: [] });
    render(
      <QueryClientProvider client={qc}>
        <RewardsMinePage />
      </QueryClientProvider>,
    );
    await new Promise((r) => setTimeout(r, 3100));
    expect(screen.queryByText('Bạn chưa đổi quà nào')).toBeNull();
  }, 10_000);
  it('túi trống còn trong bộ nhớ đệm: hỏi lại khi vào trang, chưa có trả lời thì không báo chưa có quà', async () => {
    let open = (_: unknown) => {};
    mocks.getMyRedemptions.mockResolvedValue([]);
    mocks.gifts.mockReturnValue(new Promise((r) => (open = r)));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
    qc.setQueryData(['event-wheel', 'gifts'], { gifts: [] });
    render(
      <QueryClientProvider client={qc}>
        <RewardsMinePage />
      </QueryClientProvider>,
    );
    await vi.waitFor(() => expect(mocks.getMyRedemptions).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Bạn chưa đổi quà nào')).toBeNull();
    open({ gifts: [GIFT] });
    expect(await screen.findByText('Bình nước Tubu')).toBeInTheDocument();
  });
});

describe('/rewards/mine (§4.8)', () => {
  it('READY: mã QG- cỡ lớn + QR, nơi nhận kèm địa chỉ và giờ, hạn nhận theo giờ VN', async () => {
    mocks.getMyRedemptions.mockResolvedValue([makeGiftRedemption()]);
    renderPage();
    const row = (await screen.findByText('Gói hạt giống Tubu')).closest('[data-redemption]') as HTMLElement;
    expect(within(row).getByText('QG-8K2M9P4T', { selector: 'p' })).toBeInTheDocument();
    expect(within(row).getByTestId('qr')).toHaveTextContent('QG-8K2M9P4T');
    expect(within(row).getByText('Tự động thêm (0đ) vào đơn mua hàng kế tiếp của bạn, hoặc đọc mã này khi ghé kho Tubu')).toBeInTheDocument();
    expect(within(row).getByText('Nhận tại Kho Tubu TP.HCM')).toBeInTheDocument();
    expect(within(row).getByText('99 Nguyễn Văn Linh, Phường Tân Phong, TP.HCM')).toBeInTheDocument();
    expect(within(row).getByText('T2 08:00–17:00')).toBeInTheDocument();
    expect(within(row).getByText('Hạn nhận 17/12/2026')).toBeInTheDocument();
    expect(within(row).getByText('Chờ nhận')).toBeInTheDocument();
    expect(within(row).getByTestId('qr-center')).toHaveStyle({ justifyContent: 'center' });
    expect(within(row).getByTestId('qr-center')).toContainElement(within(row).getByTestId('qr'));
  });
  it('mã giảm giá vẽ bằng phiếu mã; lượt đã nhận hoặc đã huỷ không có nhãn Chờ nhận', async () => {
    mocks.getMyRedemptions.mockResolvedValue([
      makeGiftRedemption({ id: 'v', giftKind: 'VOUCHER', giftName: 'Miễn phí vận chuyển', status: 'FULFILLED', code: null, couponCode: 'FS-E2E1', claimPoint: null, fulfilledAt: '2026-10-17T03:00:00.000Z' }),
      makeGiftRedemption({ id: 'f', giftName: 'Túi vải Tubu', status: 'FULFILLED', claimPoint: null, fulfilledAt: '2026-10-25T17:30:00.000Z' }),
    ]);
    renderPage();
    const voucher = (await screen.findByText('Miễn phí vận chuyển')).closest('[data-redemption]') as HTMLElement;
    expect(voucher.querySelector('[data-testid="voucher-stub"]')).not.toBeNull();
    expect(screen.queryByText('Chờ nhận')).toBeNull();
  });
  it('CANCELLED: lý do và số điểm đã hoàn (kể cả 0)', async () => {
    mocks.getMyRedemptions.mockResolvedValue([
      makeGiftRedemption({ id: 'a', status: 'CANCELLED', code: 'QG-AAAAAAAA', claimPoint: null, cancelledAt: '2026-10-20T03:00:00.000Z', cancelReason: 'Quá hạn nhận', refundedPoints: 25_000 }),
      makeGiftRedemption({ id: 'b', giftName: 'Túi vải Tubu', status: 'CANCELLED', code: 'QG-BBBBBBBB', claimPoint: null, cancelReason: 'Gian lận', refundedPoints: 0 }),
    ]);
    renderPage();
    expect(await screen.findByText('Đã huỷ: Quá hạn nhận')).toBeInTheDocument();
    expect(screen.getByText('Đã hoàn 25.000 điểm')).toBeInTheDocument();
    expect(screen.getByText('Đã hoàn 0 điểm')).toBeInTheDocument();
    expect(screen.queryByText('QG-AAAAAAAA')).toBeNull();
  });
  it('FULFILLED: ngày nhận', async () => {
    mocks.getMyRedemptions.mockResolvedValue([makeGiftRedemption({ status: 'FULFILLED', claimPoint: null, fulfilledAt: '2026-10-25T17:30:00.000Z' })]);
    renderPage();
    expect(await screen.findByText('Đã nhận ngày 26/10/2026')).toBeInTheDocument();
  });
  describe('lượt mã giảm giá: hạn dùng và đã dùng chưa', () => {
    const voucher = (over: Partial<Parameters<typeof makeGiftRedemption>[0]> = {}) =>
      makeGiftRedemption({ giftKind: 'VOUCHER', giftName: 'Miễn phí vận chuyển', status: 'FULFILLED', code: null, couponCode: 'FREESHIP-ABC', claimPoint: null, fulfilledAt: '2026-10-17T03:00:00.000Z', ...over });

    it('còn hạn, chưa dùng: phiếu mã như ở Ưu đãi, nút "Dùng ngay" dùng mã (không đi trang khác)', async () => {
      mocks.getMyRedemptions.mockResolvedValue([voucher({ couponEndAt: '2099-11-16T05:00:00.000Z', couponUsed: false })]);
      renderPage();
      expect((await screen.findByTestId('voucher-code')).textContent).toBe('FREESHIP-ABC');
      expect(screen.getByTestId('voucher-expiry').textContent).toContain('16/11');
      fireEvent.click(screen.getByRole('button', { name: 'Dùng ngay' }));
      expect(mocks.useCoupon).toHaveBeenCalledWith('FREESHIP-ABC');
      expect(mocks.navigate).not.toHaveBeenCalled();
    });

    it.each([
      ['đã dùng', { couponEndAt: '2099-11-16T05:00:00.000Z', couponUsed: true }, 'Đã dùng'],
      ['hết hạn', { couponEndAt: '2020-01-01T00:00:00.000Z', couponUsed: false }, 'Đã hết hạn'],
      ['đã bị dọn khỏi hệ thống', { couponCode: null }, 'Đã hết hạn'],
    ])('mã %s: đóng dấu trên phiếu, không có nút', async (_name, over, stamp) => {
      mocks.getMyRedemptions.mockResolvedValue([voucher(over)]);
      renderPage();
      expect((await screen.findByTestId('voucher-stamp')).textContent).toBe(stamp);
      expect(screen.queryByRole('button', { name: 'Dùng ngay' })).toBeNull();
    });
  });
  it('rỗng → EmptyState dẫn về tab Đổi quà', async () => {
    mocks.getMyRedemptions.mockResolvedValue([]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Đổi quà' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/offers?tab=rewards');
  });
  it('một PageHeader, không lồng nút', async () => {
    mocks.getMyRedemptions.mockResolvedValue([makeGiftRedemption()]);
    const { container } = renderPage();
    await screen.findByText('Gói hạt giống Tubu');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(findNestedInteractive(container).map(describeNested)).toEqual([]);
  });
});
