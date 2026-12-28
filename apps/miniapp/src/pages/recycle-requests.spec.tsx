import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeRequestSummary, makeWasteMe } from '../services/waste-test-fixtures';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openSnackbar: vi.fn(),
  keySeq: 0,
  params: {} as Record<string, string>,
  location: { pathname: '/', search: '', state: null as unknown },
  auth: { status: 'authenticated' as 'idle' | 'loading' | 'authenticated' | 'error', error: undefined as string | undefined },
  login: vi.fn(),
  ensurePhone: vi.fn(),
  publicConfig: { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } },
  listWasteRequests: vi.fn(),
  getWasteMe: vi.fn(),
}));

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
vi.mock('../store/auth', () => {
  const read = () => ({ status: mocks.auth.status, error: mocks.auth.error, login: mocks.login, ensurePhoneOrThrow: mocks.ensurePhone });
  return { useAuthStore: Object.assign((sel?: (s: unknown) => unknown) => (sel ? sel(read()) : read()), { getState: read }) };
});
vi.mock('../utils/idempotency', () => ({ newIdempotencyKey: () => `key-${++mocks.keySeq}` }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => mocks.publicConfig }));
vi.mock('../services/waste-api', async (orig) => ({
  ...(await orig<object>()),
  listWasteRequests: mocks.listWasteRequests,
  getWasteMe: mocks.getWasteMe,
}));

import { HttpError } from '../services/http';
import RecycleRequestsPage from './recycle-requests';
import { makeHomePickup } from '../services/waste-home-pickup-fixtures';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={qc}>
      <RecycleRequestsPage />
    </QueryClientProvider>,
  );
  return { ...utils, qc, invalidate };
}

const ROWS = [
  makeRequestSummary({ id: 'r-open', code: 'TR-AAAAA', status: 'OPEN' }),
  makeRequestSummary({ id: 'r-ship', code: 'TR-BBBBB', method: 'MAIL_IN', status: 'IN_TRANSIT', pointName: 'Kho Tubu TP.HCM' }),
  makeRequestSummary({ id: 'r-done', code: 'TR-CCCCC', status: 'COMPLETED', pointsAwarded: 4000 }),
  makeRequestSummary({ id: 'r-exp', code: 'TR-DDDDD', status: 'EXPIRED', closeReason: 'HOLD_EXPIRED' }),
];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.error = undefined;
  mocks.login.mockReset();
  mocks.listWasteRequests.mockResolvedValue(ROWS);
  mocks.getWasteMe.mockResolvedValue(makeWasteMe());
});

describe('/recycle/requests (§4.6, §16.1)', () => {
  it('mỗi yêu cầu có ảnh món khai bên trái', async () => {
    const me = makeWasteMe();
    const row = makeRequestSummary({ id: 'r-open', status: 'OPEN' });
    mocks.getWasteMe.mockResolvedValue({ ...me, items: [{ ...me.items[0]!, name: 'Món có ảnh', imageUrl: 'https://img.test/mon.jpg' }] });
    mocks.listWasteRequests.mockResolvedValue([{ ...row, lines: [{ ...row.lines[0]!, itemName: 'Món có ảnh' }] }]);
    const { container } = renderPage();
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toContain('mon.jpg'));
  });

  it('hai tab có số đếm; mặc định Đang xử lý', async () => {
    renderPage();
    expect(await screen.findByRole('tab', { name: /Đang xử lý/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Đang xử lý/ })).toHaveTextContent('2');
    expect(screen.getByRole('tab', { name: /Đã đóng/ })).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: /TR-AAAAA/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /TR-CCCCC/ })).toBeNull();
  });
  it('không có yêu cầu đang xử lý mà có yêu cầu đã đóng: mở thẳng tab Đã đóng', async () => {
    mocks.listWasteRequests.mockResolvedValue([ROWS[2]!, ROWS[3]!]);
    renderPage();
    expect(await screen.findByRole('tab', { name: /Đã đóng/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: /TR-CCCCC/ })).toBeInTheDocument();
  });
  it('khách tự chọn tab Đang xử lý còn trống: có chữ và nút sang tab kia', async () => {
    mocks.listWasteRequests.mockResolvedValue([ROWS[2]!]);
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: /Đang xử lý/ }));
    expect(screen.getByText('Không có yêu cầu đang xử lý')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xem yêu cầu đã đóng' }));
    expect(screen.getByRole('button', { name: /TR-CCCCC/ })).toBeInTheDocument();
  });
  it('API trả 403 (khách chưa cho số điện thoại): thẻ xin số điện thoại, không có Thử lại', async () => {
    mocks.listWasteRequests.mockRejectedValue(new HttpError('Forbidden', undefined, { status: 403 } as never));
    renderPage();
    expect(await screen.findByText('Cho Tubu số điện thoại để xem yêu cầu đổi rác của bạn.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cho Tubu số điện thoại' }));
    await waitFor(() => expect(mocks.ensurePhone).toHaveBeenCalled());
  });
  it('yêu cầu đang xử lý → /recycle/r/:id', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /TR-BBBBB/ }));
    expect(mocks.navigate).toHaveBeenCalledWith('/recycle/r/r-ship');
  });
  it('tab Đã đóng: COMPLETED → /recycle/done/:id, trạng thái khác → /recycle/r/:id', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: /Đã đóng/ }));
    expect(screen.getByRole('button', { name: /TR-CCCCC/ })).toHaveTextContent('Đã cộng 4.000 điểm');
    expect(screen.getByRole('button', { name: /TR-DDDDD/ })).toHaveTextContent('Hết hạn giữ chỗ');
    fireEvent.click(screen.getByRole('button', { name: /TR-CCCCC/ }));
    expect(mocks.navigate).toHaveBeenCalledWith('/recycle/done/r-done');
    fireEvent.click(screen.getByRole('button', { name: /TR-DDDDD/ }));
    expect(mocks.navigate).toHaveBeenCalledWith('/recycle/r/r-exp');
  });
  it('tab Đang xử lý: trạng thái theo cách giao, không còn "Đang mở"', async () => {
    renderPage();
    expect(await screen.findByRole('button', { name: /TR-AAAAA/ })).toHaveTextContent('Chờ bạn mang tới');
    expect(screen.getByRole('button', { name: /TR-BBBBB/ })).toHaveTextContent('Đang vận chuyển');
    expect(screen.queryByText(/Đang mở/)).toBeNull();
  });
  it('khách bị khoá: dòng RECEIVED đọc "Đang chờ Tubu xem lại"', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ blocked: true }));
    mocks.listWasteRequests.mockResolvedValue([makeRequestSummary({ id: 'r-rec', code: 'TR-RECVD', method: 'MAIL_IN', status: 'RECEIVED' })]);
    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: /TR-RECVD/ })).toHaveTextContent('Đang chờ Tubu xem lại'));
  });
  it('chương trình tạm dừng: dòng Mang tới đang mở đọc "Đang tạm dừng"', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ programmeEnabled: false }));
    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: /TR-AAAAA/ })).toHaveTextContent('Đang tạm dừng'));
    expect(screen.getByRole('button', { name: /TR-BBBBB/ })).toHaveTextContent('Đang vận chuyển');
  });
  it('chương trình tạm dừng khi cấu hình công khai cũ vẫn bật pickup: Thu kèm đơn chưa gắn đọc "Đang tạm dừng"', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ programmeEnabled: false }));
    mocks.listWasteRequests.mockResolvedValue([makeRequestSummary({ id: 'r-pick', code: 'TR-PICKA', method: 'PICKUP' })]);
    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: /TR-PICKA/ })).toHaveTextContent('Đang tạm dừng'));
  });
  it('/waste/me lỗi: dòng giữ chữ thường, không có trạng thái lỗi', async () => {
    mocks.getWasteMe.mockRejectedValue(new Error('me hỏng'));
    renderPage();
    expect(await screen.findByRole('button', { name: /TR-AAAAA/ })).toHaveTextContent('Chờ bạn mang tới');
    await waitFor(() => expect(mocks.getWasteMe).toHaveBeenCalled());
    expect(screen.queryByText('me hỏng')).toBeNull();
    expect(screen.queryByRole('button', { name: /Thử lại/ })).toBeNull();
  });
  it('COMPLETED 0 điểm: "Chưa đủ để cộng điểm", không "Đã cộng"', async () => {
    mocks.listWasteRequests.mockResolvedValue([makeRequestSummary({ id: 'r-zero', code: 'TR-ZZZZZ', status: 'COMPLETED', pointsAwarded: 0 })]);
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: /Đã đóng/ }));
    const row = screen.getByRole('button', { name: /TR-ZZZZZ/ });
    expect(row).toHaveTextContent('Chưa đủ để cộng điểm');
    expect(row).not.toHaveTextContent('Đã cộng');
  });
  it('ngày tạo theo giờ VN', async () => {
    renderPage();
    expect(await screen.findAllByText(/17\/10\/2026/)).not.toHaveLength(0);
  });
  it('rỗng → EmptyState với "Đổi rác ngay"', async () => {
    mocks.listWasteRequests.mockResolvedValue([]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Đổi rác ngay' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/recycle/new');
  });
  it('không có liên kết "Xem kết quả mẫu" của mockup (§19)', async () => {
    renderPage();
    await screen.findByRole('button', { name: /TR-AAAAA/ });
    expect(screen.queryByText(/Xem kết quả mẫu/)).toBeNull();
  });
  it('khách chưa đăng nhập: lời mời đăng nhập, không gọi API, không hiện màn lỗi', async () => {
    mocks.auth.status = 'idle';
    mocks.login.mockImplementation(async () => {
      mocks.auth.status = 'authenticated';
    });
    mocks.ensurePhone.mockResolvedValue('0901234567');
    renderPage();
    expect(await screen.findByText('Đăng nhập để xem các yêu cầu đổi rác của bạn.')).toBeInTheDocument();
    expect(screen.queryByText(/Chưa tải được/)).toBeNull();
    expect(mocks.listWasteRequests).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    await waitFor(() => expect(mocks.ensurePhone).toHaveBeenCalled());
    expect(mocks.login).toHaveBeenCalled();
  });
  it('chương trình tắt và chưa có yêu cầu nào: không mời tạo yêu cầu mới', async () => {
    mocks.auth.status = 'authenticated';
    mocks.publicConfig.waste = { enabled: false, dropoff: false, mailin: false, pickup: false };
    mocks.listWasteRequests.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('Chưa có yêu cầu nào')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đổi rác ngay' })).toBeNull();
    mocks.publicConfig.waste = { enabled: true, dropoff: true, mailin: true, pickup: true };
  });
  describe('đơn Shipper lấy tận nhà', () => {
    const HOME = (over: object = {}) => makeRequestSummary({ id: 'r-home', code: 'TR-HOME1', method: 'HOME_PICKUP', status: 'OPEN', pointName: 'Kho Tubu HCM', homePickup: makeHomePickup(), ...over });
    it('mã, cách giao, trạng thái vận đơn ngắn và điểm đã dùng trừ phí ship trên một dòng', async () => {
      mocks.listWasteRequests.mockResolvedValue([HOME({ homePickup: makeHomePickup({ gomdonStatus: '3' }), status: 'IN_TRANSIT' })]);
      renderPage();
      const row = await screen.findByRole('button', { name: /TR-HOME1/ });
      expect(row).toHaveTextContent('Shipper lấy tận nhà');
      expect(row).toHaveTextContent('Bưu tá đã lấy đồ');
      expect(row).toHaveTextContent('Đã dùng 25.000 điểm trừ phí ship');
    });
    it('đơn đã huỷ có điểm hoàn: nói số điểm đã hoàn, không nói đã dùng', async () => {
      mocks.listWasteRequests.mockResolvedValue([HOME({ status: 'CANCELLED', closeReason: null, homePickup: makeHomePickup({ shipFeePointsRefunded: 25_000 }) })]);
      renderPage();
      fireEvent.click(await screen.findByRole('tab', { name: /Đã đóng/ }));
      const row = screen.getByRole('button', { name: /TR-HOME1/ });
      expect(row).toHaveTextContent('Đã hoàn 25.000 điểm phí ship');
      expect(row).not.toHaveTextContent('Đã dùng');
    });
    it('đơn hoàn tất: dòng báo điểm đã cộng như các cách khác', async () => {
      mocks.listWasteRequests.mockResolvedValue([HOME({ status: 'COMPLETED', pointsAwarded: 6000, homePickup: makeHomePickup({ gomdonStatus: '7' }) })]);
      renderPage();
      expect(await screen.findByRole('button', { name: /TR-HOME1/ })).toHaveTextContent('Đã cộng 6.000 điểm');
    });
    it('đúng một lối "Đổi điểm lấy quà" về Ưu đãi, không thêm nút thứ hai', async () => {
      renderPage();
      const link = await screen.findByRole('button', { name: 'Đổi điểm lấy quà' });
      expect(screen.getAllByRole('button', { name: /Đổi điểm lấy quà/ })).toHaveLength(1);
      fireEvent.click(link);
      expect(mocks.navigate).toHaveBeenCalledWith('/offers?tab=rewards', expect.anything());
    });
  });
});
