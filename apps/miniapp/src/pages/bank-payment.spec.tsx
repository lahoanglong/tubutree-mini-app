import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { BANK_CHECK_NETWORK, BANK_NOT_RECEIVED } from '@tubutree/app-core/client-copy';
import { BANK_QR_LOAD_FAILED } from '@tubutree/app-core/bank-payment-copy';
import { HttpError } from '../services/http';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openSnackbar: vi.fn(),
  getBankQr: vi.fn(),
  copyText: vi.fn(),
  fetchSupportContact: vi.fn(),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div data-testid="page" className={className}>
      {children}
    </div>
  ),
  useParams: () => ({ code: 'TT001' }),
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/bank-payment/TT001', search: '', state: null }),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('./about-data', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchSupportContact: mocks.fetchSupportContact,
}));
vi.mock('../services/payment-api', () => ({ getBankQr: mocks.getBankQr }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../utils/clipboard', () => ({ copyText: mocks.copyText }));
// Thẻ thật đọc cấu hình công khai, câu chữ cửa hàng và zmp-sdk; ở đây chỉ cần biết trang có vẽ nó không, với mã đơn và nơi bấm nào.
vi.mock('../components/checkout/order-zalo', () => ({
  OrderZaloFriend: ({ code, from }: { code: string; from: string }) => <div data-testid="zalo-friend-stub" data-code={code} data-from={from} />,
}));

import BankPaymentPage from './bank-payment';
import { announce, useAnnouncements } from '../hooks/use-notify';
import { platformBridge } from '../services/platform-bridge';

const QR = {
  orderCode: 'TT001',
  amount: 120_000,
  paymentStatus: 'UNPAID' as const,
  bank: { bin: '970436', name: 'Vietcombank', accountNo: '0123456789', accountName: 'CONG TY TUBU' },
  memo: 'TT001',
  qrString: 'qr',
  qrImageUrl: 'https://example.test/qr.png',
};

// Cùng dải với scripts/uiux/static-scan.mjs, thêm ⌛ ⏳ ⭐.
const EMOJI = /[\u{1F300}-\u{1FAFF}☀-➿⌚⌛⏩-⏿⭐]/u;

// Bản sao vùng aria-live của NotifyRegion (app.tsx): span thường, không phải role="status", để các ca đếm vùng báo của trang không đếm nhầm.
function Announced() {
  const a = useAnnouncements();
  return (
    <>
      <span data-testid="announced-status">{a.status}</span>
      <span data-testid="announced-alert">{a.alert}</span>
    </>
  );
}

// `announced`: gắn bản sao vùng đọc. Chỉ các ca chép bật: vùng đọc là bộ nhớ cấp module, câu của ca trước (vd "đơn đã huỷ") còn trong đó và làm
// `findByText` của ca khác khớp nhầm trong lúc trang còn khung chờ.
function renderPage({ announced = false }: { announced?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BankPaymentPage />
      {announced && <Announced />}
    </QueryClientProvider>,
  );
}

describe('Thanh toán chuyển khoản: không dùng emoji làm icon (C-113)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockResolvedValue(QR);
  });

  it('chờ thanh toán: dòng nhắc giữ nội dung chuyển khoản có icon cảnh báo bằng SVG, không emoji', async () => {
    const { container } = renderPage();
    const note = (await screen.findByText(/Giữ nguyên nội dung/)).closest('div') as HTMLElement;
    expect(note.textContent).toContain('Giữ nguyên nội dung TT001 để hệ thống tự xác nhận.');
    expect(note.querySelector('svg')).not.toBeNull();
    expect(EMOJI.test(container.textContent ?? '')).toBe(false);
  });

  it('ảnh QR không tải được: thay bằng lời dặn chép số tài khoản, ẩn nút Lưu mã QR, không để icon ảnh gãy', async () => {
    renderPage();
    fireEvent.error(await screen.findByAltText('VietQR'));
    expect(await screen.findByTestId('bank-qr-failed')).toHaveTextContent(BANK_QR_LOAD_FAILED);
    expect(screen.queryByAltText('VietQR')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lưu mã QR' })).toBeNull();
    expect(screen.getByText('Số tài khoản')).toBeInTheDocument();
  });

  it('bấm Kiểm tra khi chưa có tiền về: cảnh báo "chưa thấy tiền về", không emoji', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.openSnackbar).toHaveBeenCalledWith({
      text: BANK_NOT_RECEIVED,
      type: 'warning',
      position: 'top',
    });
  });

  it('bấm Kiểm tra khi giao dịch thất bại / hoàn tiền: báo lỗi, không emoji', async () => {
    mocks.getBankQr.mockResolvedValueOnce(QR).mockResolvedValue({ ...QR, paymentStatus: 'FAILED' });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.openSnackbar).toHaveBeenCalledWith({
      text: 'Giao dịch không thành công hoặc đã hoàn lại. Bạn liên hệ Tubu nhé.',
      type: 'error',
      position: 'top',
    });
  });

  it('bấm Kiểm tra khi tiền đã về: báo thành công và trang chuyển sang màn "Đã nhận thanh toán"', async () => {
    mocks.getBankQr.mockResolvedValueOnce(QR).mockResolvedValue({ ...QR, paymentStatus: 'PAID' });
    const { container } = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.openSnackbar).toHaveBeenCalledWith({
      text: 'Đã nhận được thanh toán thành công! Đơn hàng của bạn đã được xác nhận.',
      type: 'success',
      position: 'top',
    });
    expect(await screen.findByText('Đã nhận thanh toán!')).toBeInTheDocument();
    expect(screen.getByText('Đơn TT001 đã được xác nhận. Cảm ơn bạn')).toBeInTheDocument();
    expect(EMOJI.test(container.textContent ?? '')).toBe(false);
  });

  it('bấm Kiểm tra khi trạng thái chưa rõ: báo thông tin "đã làm mới", không emoji', async () => {
    mocks.getBankQr.mockResolvedValueOnce(QR).mockResolvedValue({ ...QR, paymentStatus: 'REFUND_PENDING' });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.openSnackbar).toHaveBeenCalledWith({
      text: 'Đã làm mới trạng thái. Đang chờ hệ thống ngân hàng xác nhận.',
      type: 'info',
      position: 'top',
    });
  });

  it('đã thanh toán sẵn: nút "Xem đơn hàng" mở đơn thay thế lịch sử', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paymentStatus: 'PAID' });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem đơn hàng' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TT001', { replace: true });
  });
});

// BUYERMINI-17: header tự dựng căn giữa nên dòng phụ chạy dưới nút Quay lại nổi (fixed, x 12→56) và mất chữ đầu.
describe('Thanh toán chuyển khoản: header chừa chỗ cho nút Quay lại (BUYERMINI-17)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockResolvedValue(QR);
  });

  it('tiêu đề và dòng hướng dẫn nằm chung khối đã chừa 48px bên trái, không chạy dưới nút Quay lại', async () => {
    renderPage();
    const hint = await screen.findByText('Lưu mã QR, mở app ngân hàng quét từ ảnh, hoặc chép số tài khoản.');
    const block = hint.parentElement as HTMLElement;
    expect(block.contains(screen.getByRole('heading', { level: 1 }))).toBe(true);
    expect(block.style.paddingLeft).toBe('48px');
    expect(block.style.textAlign).not.toBe('center');
  });
});

describe('Thanh toán chuyển khoản: mỗi trạng thái có đúng một h1 (axe page-has-heading-one, C-114)', () => {
  beforeEach(() => vi.clearAllMocks());

  const onlyH1 = () => {
    const h1 = screen.getAllByRole('heading', { level: 1 });
    expect(h1).toHaveLength(1);
    return h1[0]!;
  };

  it('chờ thanh toán: tiêu đề "Quét QR để chuyển khoản" là h1', async () => {
    mocks.getBankQr.mockResolvedValue(QR);
    renderPage();
    await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ });
    expect(onlyH1().textContent).toBe('Quét QR để chuyển khoản');
  });

  it('đã thanh toán: "Đã nhận thanh toán!" là h1', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paymentStatus: 'PAID' });
    renderPage();
    await screen.findByRole('button', { name: 'Xem đơn hàng' });
    expect(onlyH1().textContent).toBe('Đã nhận thanh toán!');
  });

  it('đang tải và tải lỗi: h1 ẩn "Thanh toán chuyển khoản" giữ trang có tiêu đề mà không đổi bố cục', async () => {
    mocks.getBankQr.mockReturnValue(new Promise(() => {}));
    const loading = renderPage();
    expect(onlyH1().textContent).toBe('Thanh toán chuyển khoản');
    loading.unmount();

    mocks.getBankQr.mockRejectedValue(new Error('x'));
    renderPage();
    await screen.findByText('Chưa tải được thông tin thanh toán');
    expect(onlyH1().textContent).toBe('Thanh toán chuyển khoản');
  });
});

describe('Thanh toán chuyển khoản: lần dò nền lỗi không làm mất mã QR (R5-BUYER-1)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('đã có mã QR rồi mà bấm Kiểm tra gặp lỗi mạng: vẫn giữ nguyên QR và số tài khoản, chỉ báo lỗi bằng thông báo nhỏ', async () => {
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(new Error('Network Error'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() =>
      expect(mocks.openSnackbar).toHaveBeenCalledWith({
        text: BANK_CHECK_NETWORK,
        type: 'error',
        position: 'top',
      }),
    );
    expect(screen.queryByText('Chưa tải được thông tin thanh toán')).toBeNull();
    expect(screen.getByText('0123456789')).toBeInTheDocument();
  });
});

describe('Thanh toán chuyển khoản: hạn thanh toán (BUYERMINI-8)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('có hạn → nói rõ chuyển trước giờ nào và quá hạn đơn tự huỷ', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paymentDeadline: new Date(Date.now() + 3_600_000).toISOString() });
    renderPage();
    const note = await screen.findByRole('note');
    expect(note).not.toHaveTextContent(/hoàn/);
    expect(note).toHaveTextContent(/^Chuyển khoản trước \d{2}:\d{2} \d{2}\/\d{2}\/\d{4} — quá hạn đơn sẽ tự huỷ\./);
  });

  it('API bản cũ không trả hạn → không hiện khung hạn', async () => {
    mocks.getBankQr.mockResolvedValue(QR);
    renderPage();
    await screen.findByText(/Giữ nguyên nội dung/);
    expect(screen.queryByRole('note')).toBeNull();
  });
});

describe('Thanh toán chuyển khoản: nút sao chép (D5-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Vùng đọc là bộ nhớ cấp module: xoá câu của ca trước.
    announce('status', '');
    announce('alert', '');
    mocks.getBankQr.mockResolvedValue(QR);
    mocks.copyText.mockResolvedValue(true);
  });

  const COPIES = [
    ['Sao chép số tài khoản', '0123456789', 'Đã sao chép số tài khoản'],
    ['Sao chép số tiền', '120000', 'Đã sao chép số tiền'],
    ['Sao chép nội dung chuyển khoản', 'TT001', 'Đã sao chép nội dung chuyển khoản'],
  ] as const;

  it('mỗi dòng có nút sao chép thật (button) tên rõ ràng, vùng chạm tối thiểu 44px', async () => {
    renderPage();
    for (const [name] of COPIES) {
      const btn = await screen.findByRole('button', { name });
      expect(btn.tagName).toBe('BUTTON');
      expect(btn.style.minWidth).toBe('44px');
      expect(btn.style.minHeight).toBe('44px');
    }
  });

  it.each(COPIES)('"%s" chép đúng giá trị, báo "Đã sao chép" bằng hộp nổi trên đầu và đọc đúng một lần qua useNotify', async (name, value, done) => {
    renderPage({ announced: true });
    fireEvent.click(await screen.findByRole('button', { name }));
    expect(mocks.copyText).toHaveBeenCalledWith(value);
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: done, type: 'success', position: 'top' }));
    await waitFor(() => expect(screen.getByTestId('announced-status')).toHaveTextContent(done));
    // Vùng đọc của useNotify là bản duy nhất: trang không tự gắn thêm vùng status cùng câu (đọc hai lần).
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('chép không được (webview chặn clipboard): báo lỗi bảo chép tay, không hiện "Đã sao chép"', async () => {
    mocks.copyText.mockResolvedValue(false);
    renderPage({ announced: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Sao chép số tài khoản' }));
    await waitFor(() =>
      expect(mocks.openSnackbar).toHaveBeenCalledWith({
        text: 'Không thể sao chép số tài khoản. Bạn chép thủ công nhé.',
        type: 'error',
        position: 'top',
      }),
    );
    expect(screen.queryByText(/Đã sao chép/)).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('announced-alert')).toHaveTextContent('Không thể sao chép số tài khoản. Bạn chép thủ công nhé.'));
  });

  it('xác nhận "Đã sao chép" tự tắt sau vài giây để lần chép sau lại có phản hồi', async () => {
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Sao chép số tiền' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      fireEvent.click(btn);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(btn.querySelector('.lucide-check')).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(2500);
      });
      expect(btn.querySelector('.lucide-check')).toBeNull();
      expect(btn.querySelector('.lucide-copy')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Thanh toán chuyển khoản: đếm ngược hạn thanh toán (D5-02)', () => {
  const NOW = new Date('2026-10-17T10:00:00Z');
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => vi.useRealTimers());

  it('còn hạn: khung nhắc có thêm dòng "Còn 2 giờ 30 phút" bên cạnh giờ hạn tuyệt đối', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paymentDeadline: '2026-10-17T12:30:00Z' });
    renderPage();
    const countdown = await screen.findByTestId('payment-countdown');
    expect(countdown).toHaveTextContent('Còn 2 giờ 30 phút để chuyển khoản');
    const note = countdown.closest('[role="note"]') as HTMLElement;
    expect(note).toHaveTextContent(/^Chuyển khoản trước \d{2}:\d{2} \d{2}\/\d{2}\/\d{4} — quá hạn đơn sẽ tự huỷ\./);
    expect(within(note).getByTestId('payment-countdown')).toBe(countdown);
  });

  it('đồng hồ không phải vùng đọc tự động (không làm trình đọc màn hình đọc lại mỗi 15 giây)', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paymentDeadline: '2026-10-17T12:30:00Z' });
    renderPage();
    const el = await screen.findByTestId('payment-countdown');
    expect(el.closest('[aria-live]')).toBeNull();
    expect(el.closest('[role="status"], [role="alert"]')).toBeNull();
  });

  it('quá hạn: nói thẳng "quá hạn chuyển khoản" thay vì đồng hồ về 0 (và không còn QR, D14-02)', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paymentDeadline: '2026-10-17T09:00:00Z' });
    renderPage();
    expect(
      await screen.findByText('Đơn đã quá hạn chuyển khoản. Nếu bạn chuyển đúng hạn, Tubu đang kiểm tra và sẽ nhận lại đơn; nếu không, Tubu hoàn tiền cho bạn.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('payment-countdown')).toBeNull();
    expect(screen.queryByAltText('VietQR')).toBeNull();
  });

  it('API không trả hạn: giữ nguyên, không có đồng hồ (không bịa hạn)', async () => {
    mocks.getBankQr.mockResolvedValue(QR);
    renderPage();
    await screen.findByText(/Giữ nguyên nội dung/);
    expect(screen.queryByTestId('payment-countdown')).toBeNull();
  });
});

// D14-02: đơn bị huỷ/quá hạn khi khách đang ở màn QR.
describe('Thanh toán chuyển khoản: đơn bị huỷ hoặc quá hạn khi đang xem QR (D14-02)', () => {
  const CANCELLED = 'Đơn đã hủy/trả, không thể thanh toán.';
  const apiError = (status: number, message = CANCELLED) =>
    new HttpError('Request failed', 'ERR_BAD_REQUEST', {
      status, data: { message },
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('lần dò sau bị 400 "đơn đã huỷ": ẩn QR, số tài khoản và số tiền, hiện lý do và lối về chi tiết đơn', async () => {
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(apiError(400));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    expect(await screen.findByText(CANCELLED)).toBeInTheDocument();
    expect(screen.queryByAltText('VietQR')).toBeNull();
    expect(screen.queryByText('0123456789')).toBeNull();
    expect(screen.queryByText(/Đang chờ thanh toán/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Tôi đã chuyển khoản/ })).toBeNull();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Xem đơn hàng' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TT001', { replace: true });
  });

  it('bấm Kiểm tra mà máy chủ trả 400 nghiệp vụ: báo đúng lý do của máy chủ, không báo lỗi mạng', async () => {
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(apiError(400));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: CANCELLED, type: 'error', position: 'top' });
  });

  it('409 khi dò nền (tạm dừng nhận chuyển khoản lúc màn đang mở): gỡ QR, hiện lời máy chủ', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const PAUSED = 'Tubu đang tạm dừng nhận chuyển khoản. Bạn đừng chuyển tiền cho đơn này, nhắn Tubu để được hỗ trợ nhé.';
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(apiError(409, PAUSED));
    renderPage();
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await tick(0);
    expect(screen.getByAltText('VietQR')).toBeInTheDocument();
    await tick(4_000);
    await tick(10);
    expect(mocks.getBankQr).toHaveBeenCalledTimes(2);
    expect(screen.queryByAltText('VietQR')).toBeNull();
    expect(screen.getByText(PAUSED)).toBeInTheDocument();
  });

  it('gặp 400 thì dừng dò nền (không gọi máy chủ mỗi 4 giây nữa)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(apiError(400));
    renderPage();
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await tick(0);
    await tick(4_000);
    expect(mocks.getBankQr).toHaveBeenCalledTimes(2);
    await tick(30_000);
    expect(mocks.getBankQr).toHaveBeenCalledTimes(2);
  });

  it('lỗi 5xx hoặc mạng khi dò nền: vẫn giữ QR và tiếp tục dò', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(apiError(503, 'x'));
    renderPage();
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await tick(0);
    await tick(4_000);
    await tick(4_000);
    expect(mocks.getBankQr.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(screen.getByAltText('VietQR')).toBeInTheDocument();
  });

  it('lần dò sau bị 401 (phiên hết hạn, refresh chưa được): vẫn giữ QR và tiếp tục dò, không báo đơn đã đóng', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValueOnce(apiError(401, 'Unauthorized')).mockResolvedValue(QR);
    renderPage();
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await tick(0);
    await tick(4_000);
    expect(screen.getByAltText('VietQR')).toBeInTheDocument();
    expect(screen.queryByText('Unauthorized')).toBeNull();
    expect(screen.queryByText('Đơn không còn chờ chuyển khoản')).toBeNull();
    await tick(4_000);
    expect(mocks.getBankQr).toHaveBeenCalledTimes(3);
  });

  it('mở link của đơn đã huỷ: hiện lý do máy chủ và lối xem đơn, không có nút Thử lại vô ích', async () => {
    mocks.getBankQr.mockRejectedValue(apiError(400));
    renderPage();
    expect(await screen.findByText(CANCELLED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Xem đơn hàng' })).toBeInTheDocument();
  });

  it('quá hạn chuyển khoản theo giờ máy: ẩn QR và số tài khoản, nói rõ đã quá hạn', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paymentDeadline: new Date(Date.now() - 60_000).toISOString() });
    renderPage();
    expect(await screen.findByText(/đã quá hạn/i)).toBeInTheDocument();
    expect(screen.queryByAltText('VietQR')).toBeNull();
    expect(screen.queryByText('0123456789')).toBeNull();
    expect(screen.getByRole('button', { name: 'Xem đơn hàng' })).toBeInTheDocument();
  });
});

describe('Thanh toán chuyển khoản: bố cục và hướng dẫn (D6-01, D6-12)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockResolvedValue(QR);
  });
  afterEach(() => document.body.classList.remove('with-back-btn'));

  it('màn QR có PageHeader (đã chừa chỗ nút Quay lại) nên Page không mang class "page": không cộng đệm 48px lần hai', async () => {
    document.body.classList.add('with-back-btn');
    const { container } = renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Quét QR để chuyển khoản' });
    expect(container.querySelector('.page')).toBeNull();
  });

  it('khung chờ tải mô phỏng đúng vị trí tiêu đề (cạnh nút Quay lại), không dùng class "page" nên màn không nhảy khi tải xong', () => {
    mocks.getBankQr.mockReturnValue(new Promise(() => {}));
    document.body.classList.add('with-back-btn');
    const { container } = renderPage();
    expect(container.querySelector('.page')).toBeNull();
  });

  it('"Giữ nguyên nội dung" nằm trong khối lưu ý màu cảnh báo, không dùng chữ đỏ như báo lỗi', async () => {
    renderPage();
    const hint = await screen.findByText(/Giữ nguyên nội dung/);
    const note = hint.closest('[data-testid="memo-note"]') as HTMLElement;
    expect(note).not.toBeNull();
    expect(note.textContent).toContain('Giữ nguyên nội dung TT001 để hệ thống tự xác nhận.');
    expect(note.getAttribute('style')).toContain('--color-status-warning-bg');
    expect(note.innerHTML).not.toContain('--color-text-danger');
    expect(note.innerHTML).not.toContain('color="var(--color-text-danger)"');
  });
});

describe('Thanh toán chuyển khoản: lỗi tải có hướng dẫn và hotline (D6-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockReset();
    mocks.fetchSupportContact.mockResolvedValue({ hotline: '0984606774', email: null, zaloOaName: null });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('máy chủ lỗi: tiêu đề, câu hướng dẫn, nút Thử lại, Xem đơn hàng và hotline, không còn một dòng chữ trơn', async () => {
    mocks.getBankQr.mockRejectedValue(new HttpError('x', 'ERR_BAD_RESPONSE', { status: 503, data: {} }));
    renderPage();
    expect(await screen.findByText('Chưa tải được thông tin thanh toán')).toBeInTheDocument();
    expect(screen.getByText('Máy chủ đang bận, thử lại nhé.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xem đơn hàng' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Gọi 0984 606 774/ })).toBeInTheDocument();
    expect(screen.getByTestId('error-state-icon')).toBeInTheDocument();
  });

  it('503 ngay lần tải đầu kèm lý do (chưa cấu hình tài khoản nhận tiền): hiện lý do máy chủ, có Thử lại, không báo đơn đã đóng', async () => {
    mocks.getBankQr.mockRejectedValue(new HttpError('x', 'ERR_BAD_RESPONSE', { status: 503, data: { message: 'Chưa cấu hình tài khoản nhận tiền.' } }));
    renderPage();
    expect(await screen.findByText('Chưa cấu hình tài khoản nhận tiền.')).toBeInTheDocument();
    expect(screen.queryByText('Đơn không còn chờ chuyển khoản')).toBeNull();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
  });

  it('503 lần đầu rồi cấu hình xong: dò nền tự ra QR không cần thao tác', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    mocks.getBankQr
      .mockRejectedValueOnce(new HttpError('x', 'ERR_BAD_RESPONSE', { status: 503, data: { message: 'Chưa cấu hình tài khoản nhận tiền.' } }))
      .mockResolvedValue(QR);
    renderPage();
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    try {
      await tick(0);
      expect(screen.getByText('Chưa cấu hình tài khoản nhận tiền.')).toBeInTheDocument();
      await tick(4_000);
      await tick(4_000);
      expect(screen.getByAltText('VietQR')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('mất mạng: nói thẳng "mất mạng" thay vì cùng câu với lỗi máy chủ', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    mocks.getBankQr.mockRejectedValue(new HttpError('Network Error', 'ERR_NETWORK'));
    renderPage();
    expect(await screen.findByText(/Có vẻ mất mạng/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Gọi 0984 606 774/ })).toBeInTheDocument();
  });

  it('Thử lại gọi lại máy chủ; Xem đơn hàng mở chi tiết đơn', async () => {
    mocks.getBankQr.mockRejectedValue(new Error('x'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(mocks.getBankQr.mock.calls.length).toBeGreaterThanOrEqual(2));
    fireEvent.click(screen.getByRole('button', { name: 'Xem đơn hàng' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TT001', { replace: true });
  });
});

describe('Thanh toán chuyển khoản: nút Kiểm tra khi phiên hết hạn (P3 miniapp-logic)', () => {
  const status = (s: number) =>
    new HttpError('x', 'ERR_BAD_REQUEST', { status: s, data: { message: 'Unauthorized' } });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockReset();
  });

  it.each([[401], [403]])('gặp %i: báo phiên đăng nhập hết hạn và mời đăng nhập lại, không báo mất mạng', async (code) => {
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(status(code));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    const arg = mocks.openSnackbar.mock.calls[0]![0] as { text: string; type: string };
    expect(arg.type).toBe('error');
    expect(arg.text).toMatch(/phiên đăng nhập/i);
    expect(arg.text).toMatch(/đăng nhập lại/i);
    expect(arg.text).not.toMatch(/kết nối/i);
    expect(screen.getByAltText('VietQR')).toBeInTheDocument();
  });

  it('401 mã SESSION_EXPIRED (lời máy chủ viết tiếng Việt): vẫn là câu của màn này, mời bấm Kiểm tra lại', async () => {
    const expired = new HttpError('x', 'ERR_BAD_REQUEST', {
      status: 401, data: { code: 'SESSION_EXPIRED', message: 'Phiên đăng nhập không còn hợp lệ.' },
    });
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(expired);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect((mocks.openSnackbar.mock.calls[0]![0] as { text: string }).text).toMatch(/rồi bấm Kiểm tra nhé/);
  });

  it('401 kèm lý do cụ thể của máy chủ (tài khoản bị khoá): hiện đúng lý do, không nói chung chung là hết phiên', async () => {
    const blocked = new HttpError('x', 'ERR_BAD_REQUEST', {
      status: 401, data: { message: 'Tài khoản đã bị khoá.' },
    });
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValue(blocked);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect((mocks.openSnackbar.mock.calls[0]![0] as { text: string }).text).toBe('Tài khoản đã bị khoá.');
  });
});

describe('Thanh toán chuyển khoản: đã nhận một phần (U1-B04)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockResolvedValue({ ...QR, amount: 99_000, paidSoFar: 100_000 });
  });

  it('nói rõ đã nhận bao nhiêu và còn thiếu bao nhiêu, số tiền cần chuyển là phần còn thiếu', async () => {
    renderPage();
    const note = await screen.findByTestId('paid-so-far');
    expect(note.textContent).toContain('Đã nhận 100.000đ, còn thiếu 99.000đ');
    expect(screen.getAllByText('99.000đ').length).toBeGreaterThan(0);
    expect(screen.queryByText('199.000đ')).toBeNull();
  });

  it('chưa nhận đồng nào hoặc API bản cũ không trả paidSoFar: không hiện dòng "đã nhận"', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paidSoFar: 0 });
    const { unmount } = renderPage();
    await screen.findByText(/Giữ nguyên nội dung/);
    expect(screen.queryByTestId('paid-so-far')).toBeNull();
    unmount();

    mocks.getBankQr.mockResolvedValue(QR);
    renderPage();
    await screen.findByText(/Giữ nguyên nội dung/);
    expect(screen.queryByTestId('paid-so-far')).toBeNull();
  });
});

describe('Thanh toán chuyển khoản: lưu mã QR (R-8) và bố cục (R-96)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockResolvedValue(QR);
  });

  it('bấm Lưu mã QR gọi cầu nối lưu ảnh với URL mã và báo đã lưu', async () => {
    const save = vi.spyOn(platformBridge, 'saveImage').mockResolvedValue('saved');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu mã QR' }));
    expect(await screen.findByText('Đã lưu ảnh QR vào máy.')).toBeInTheDocument();
    expect(save).toHaveBeenCalledWith('https://example.test/qr.png', 'tubu-qr-TT001.png');
  });

  it('lưu không được: hướng dẫn nhấn giữ ảnh hoặc chụp màn hình', async () => {
    vi.spyOn(platformBridge, 'saveImage').mockResolvedValue('failed');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu mã QR' }));
    expect(await screen.findByText(/Chưa lưu được/)).toBeInTheDocument();
  });

  it('số tiền chỉ hiện một lần (kèm nút chép) và nút Kiểm tra nằm trên thanh dính đáy', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'Lưu mã QR' });
    expect(screen.getAllByText(/120\.000/).length).toBe(1);
    expect(screen.getByRole('button', { name: 'Sao chép số tiền' })).toBeInTheDocument();
    expect(within(screen.getByTestId('sticky-bar')).getByRole('button', { name: /Tôi đã chuyển khoản/ })).toBeInTheDocument();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Thanh toán chuyển khoản: chạm đúp cùng nhịp không gọi lặp (W78A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockResolvedValue(QR);
    mocks.copyText.mockResolvedValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('chạm đúp cùng nhịp vào một nút sao chép: chỉ ghi clipboard một lần và báo một thông báo', async () => {
    const d = deferred<boolean>();
    mocks.copyText.mockReturnValue(d.promise);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Sao chép số tài khoản' });
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(mocks.copyText).toHaveBeenCalledTimes(1);
    await act(async () => {
      d.resolve(true);
    });
    expect(mocks.copyText).toHaveBeenCalledTimes(1);
    expect(mocks.openSnackbar).toHaveBeenCalledTimes(1);
    expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: 'Đã sao chép số tài khoản', type: 'success', position: 'top' });
  });

  it('chạm hai dòng sao chép khác nhau cùng nhịp: cả hai dòng đều được chép, mỗi thông báo gọi đúng tên dòng của nó', async () => {
    const account$ = deferred<boolean>();
    const memo$ = deferred<boolean>();
    mocks.copyText.mockReturnValueOnce(account$.promise).mockReturnValueOnce(memo$.promise);
    renderPage();
    const account = await screen.findByRole('button', { name: 'Sao chép số tài khoản' });
    const memo = screen.getByRole('button', { name: 'Sao chép nội dung chuyển khoản' });
    await act(async () => {
      fireEvent.click(account);
      fireEvent.click(memo);
    });
    expect(mocks.copyText).toHaveBeenCalledTimes(2);
    expect(mocks.copyText).toHaveBeenNthCalledWith(1, '0123456789');
    expect(mocks.copyText).toHaveBeenNthCalledWith(2, 'TT001');
    await act(async () => {
      account$.resolve(true);
      memo$.resolve(true);
    });
    expect(mocks.openSnackbar).toHaveBeenCalledTimes(2);
    expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: 'Đã sao chép số tài khoản', type: 'success', position: 'top' });
    expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: 'Đã sao chép nội dung chuyển khoản', type: 'success', position: 'top' });
    // Mỗi dòng tự đổi dấu tích của mình; lời đọc đi qua useNotify (không còn vùng status riêng từng dòng).
    expect(account.querySelector('.lucide-check')).not.toBeNull();
    expect(memo.querySelector('.lucide-check')).not.toBeNull();
  });

  it('chép không được (clipboard từ chối) thì nhả khoá: bấm lại gọi clipboard lần nữa', async () => {
    mocks.copyText.mockResolvedValueOnce(false).mockResolvedValue(true);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Sao chép số tiền' });
    fireEvent.click(btn);
    await waitFor(() =>
      expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: 'Không thể sao chép số tiền. Bạn chép thủ công nhé.', type: 'error', position: 'top' }),
    );
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.copyText).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: 'Đã sao chép số tiền', type: 'success', position: 'top' }));
  });

  it('chạm đúp cùng nhịp vào nút Kiểm tra: chỉ dò trạng thái thêm một lần, nút báo bận tới khi xong', async () => {
    const d = deferred<typeof QR>();
    mocks.getBankQr.mockResolvedValueOnce(QR).mockReturnValueOnce(d.promise);
    renderPage();
    const btn = await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ });
    expect(mocks.getBankQr).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(mocks.getBankQr).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(btn).toHaveAttribute('aria-busy', 'true'));
    await act(async () => {
      d.resolve({ ...QR, paymentStatus: 'UNPAID' });
    });
    await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy'));
    expect(mocks.getBankQr).toHaveBeenCalledTimes(2);
    expect(mocks.openSnackbar).toHaveBeenCalledTimes(1);
    expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: BANK_NOT_RECEIVED, type: 'warning', position: 'top' });
  });

  it('Kiểm tra gặp lỗi mạng thì nhả khoá: bấm lại dò thêm lần nữa', async () => {
    mocks.getBankQr.mockResolvedValueOnce(QR).mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue(QR);
    renderPage();
    const btn = await screen.findByRole('button', { name: /Tôi đã chuyển khoản/ });
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: BANK_CHECK_NETWORK, type: 'error', position: 'top' }));
    await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy'));
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.getBankQr).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: BANK_NOT_RECEIVED, type: 'warning', position: 'top' }));
  });

  it('chạm đúp cùng nhịp vào Lưu mã QR: chỉ gọi cầu nối lưu ảnh một lần', async () => {
    const d = deferred<'saved' | 'failed'>();
    const save = vi.spyOn(platformBridge, 'saveImage').mockReturnValue(d.promise);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Lưu mã QR' });
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => {
      d.resolve('saved');
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Đã lưu ảnh QR vào máy.')).toBeInTheDocument();
  });

  it('Lưu mã QR báo lỗi thì nhả khoá: bấm lại gọi cầu nối lần nữa', async () => {
    const save = vi.spyOn(platformBridge, 'saveImage').mockResolvedValueOnce('failed').mockResolvedValue('saved');
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Lưu mã QR' });
    fireEvent.click(btn);
    expect(await screen.findByText(/Chưa lưu được/)).toBeInTheDocument();
    fireEvent.click(btn);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Đã lưu ảnh QR vào máy.')).toBeInTheDocument();
  });
});

const cod = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: vi.fn(), post: cod.post, put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));

describe('Thanh toán chuyển khoản: đổi sang trả tiền khi nhận (COD)', () => {
  const CTA = 'Đổi sang trả tiền khi nhận (COD)';

  beforeEach(() => {
    vi.clearAllMocks();
    cod.post.mockReset();
    mocks.getBankQr.mockReset();
  });

  it('máy chủ không mời đổi (API cũ, đơn không đủ điều kiện): không có nút', async () => {
    mocks.getBankQr.mockResolvedValue(QR);
    renderPage();
    await screen.findByAltText('VietQR');
    expect(screen.queryByRole('button', { name: CTA })).toBeNull();
  });

  it('đổi được: nút cao tối thiểu 44px, mở tấm xác nhận nêu số tiền, xác nhận thì gọi API rồi mở chi tiết đơn', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, codSwitchable: true });
    cod.post.mockResolvedValue({ code: 'TT001', status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID', total: 120_000 });
    renderPage();
    const cta = await screen.findByRole('button', { name: CTA });
    expect(Number.parseInt(cta.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
    fireEvent.click(cta);
    expect(await screen.findByText(/Trả 120\.000/)).toBeInTheDocument();
    expect(cod.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Đổi sang COD' }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/order/TT001', { replace: true }));
    expect(cod.post).toHaveBeenCalledTimes(1);
    expect(cod.post).toHaveBeenCalledWith('/orders/TT001/switch-to-cod', {});
    expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
  });

  it('"Giữ chuyển khoản": đóng tấm, không gọi API', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, codSwitchable: true });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: CTA }));
    fireEvent.click(await screen.findByRole('button', { name: 'Giữ chuyển khoản' }));
    expect(cod.post).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('máy chủ từ chối (409: tiền vừa về): báo đúng câu của máy chủ, ở lại trang', async () => {
    const PAID = 'Tubu đã nhận thanh toán của đơn này, bạn không cần đổi cách trả nữa.';
    mocks.getBankQr.mockResolvedValue({ ...QR, codSwitchable: true });
    cod.post.mockRejectedValue(new HttpError('Request failed', 'ERR_BAD_REQUEST', { status: 409, data: { message: PAID, code: 'COD_SWITCH_REFUSED' } }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: CTA }));
    fireEvent.click(await screen.findByRole('button', { name: 'Đổi sang COD' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: PAID, type: 'error', position: 'top' }));
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe('Thanh toán chuyển khoản: thẻ kết bạn Zalo (w39-02)', () => {
  // Nạp sẵn chunk thẻ: ca "không có thẻ" phải chứng minh trang không dựng thẻ, không phải lazy() chưa kịp nạp xong lúc đếm.
  beforeAll(() => import('../components/checkout/order-zalo'));
  const settle = async () => {
    for (let i = 0; i < 5; i++) await act(async () => {});
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBankQr.mockResolvedValue(QR);
  });
  const card = () => document.querySelector('[data-testid="bank-zalo-friend"]');

  it('máy chủ bảo hiện: thẻ nằm sau nút "Để sau / Xem đơn hàng", mang mã đơn và nơi bấm bank_transfer', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, zaloFriendCard: true });
    renderPage();
    const stub = await screen.findByTestId('zalo-friend-stub');
    expect(stub.getAttribute('data-code')).toBe('TT001');
    expect(stub.getAttribute('data-from')).toBe('bank_transfer');
    const section = card()!;
    expect(section.getAttribute('aria-label')).toBe('Zalo Tubu Tree');
    expect(section.getAttribute('style')).toContain('--color-bg-surface');
    const later = screen.getByRole('button', { name: 'Để sau / Xem đơn hàng' });
    expect(later.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mocks.getBankQr).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Record<string, unknown>]>([
    ['máy chủ bảo ẩn', { zaloFriendCard: false }],
    ['API cũ không trả trường', {}],
  ])('%s: không có thẻ', async (_n, extra) => {
    mocks.getBankQr.mockResolvedValue({ ...QR, ...extra });
    renderPage();
    await screen.findByRole('button', { name: 'Để sau / Xem đơn hàng' });
    await settle();
    expect(card()).toBeNull();
  });

  it('chốt lần hiện đầu: bấm Kiểm tra ra false (MSS vừa nhắn được như bạn bè) thì thẻ vẫn ở yên', async () => {
    mocks.getBankQr.mockResolvedValueOnce({ ...QR, zaloFriendCard: true }).mockResolvedValue({ ...QR, zaloFriendCard: false });
    renderPage();
    await screen.findByTestId('zalo-friend-stub');
    fireEvent.click(screen.getByRole('button', { name: /Tôi đã chuyển khoản/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.getBankQr).toHaveBeenCalledTimes(2);
    expect(card()).not.toBeNull();
  });

  it('đã nhận tiền (PAID): thẻ vẫn hiện, sau nút "Về trang chủ"', async () => {
    mocks.getBankQr.mockResolvedValue({ ...QR, paymentStatus: 'PAID', zaloFriendCard: true });
    renderPage();
    await screen.findByText('Đã nhận thanh toán!');
    await screen.findByTestId('zalo-friend-stub');
    const home = screen.getByRole('button', { name: 'Về trang chủ' });
    expect(home.compareDocumentPosition(card()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('lỗi tải: không có thẻ', async () => {
    mocks.getBankQr.mockRejectedValue(new Error('Network Error'));
    renderPage();
    await screen.findByText('Chưa tải được thông tin thanh toán');
    await settle();
    expect(card()).toBeNull();
  });
});
