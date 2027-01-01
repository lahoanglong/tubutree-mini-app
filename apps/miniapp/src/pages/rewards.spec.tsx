import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openSnackbar: vi.fn(),
  keySeq: 0,
  paused: false,
  params: {} as Record<string, string>,
  location: { pathname: '/rewards', search: '', state: null as unknown },
  auth: { status: 'authenticated' as 'idle' | 'loading' | 'authenticated' | 'error' },
  login: vi.fn(),
  ensurePhone: vi.fn(),
  publicConfig: { isLoaded: true, loyalty: undefined as undefined | { maxRedeemPct?: number; pointExpireMonths?: number }, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } },
  getLoyaltyRewards: vi.fn(),
  redeemLoyaltyReward: vi.fn(),
  getLoyalty: vi.fn(),
  buyTree: vi.fn(),
  invalidate: vi.fn(),
  getCart: vi.fn(),
  applyCoupon: vi.fn(),
  coreGet: vi.fn(),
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
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'lỗi'),
  getLoadErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'lỗi'),
  isNotFoundError: (e: unknown) => (e as { status?: number } | null)?.status === 404,
}));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel?: (s: unknown) => unknown) => {
    const state = { status: mocks.auth.status, login: mocks.login, ensurePhone: mocks.ensurePhone, ensurePhoneOrThrow: mocks.ensurePhone };
    return sel ? sel(state) : state;
  },
}));
vi.mock('../utils/idempotency', () => ({ newIdempotencyKey: () => `key-${++mocks.keySeq}` }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => mocks.publicConfig }));
vi.mock('../services/account-api', async (importOriginal) => {
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    getLoyaltyRewards: mocks.getLoyaltyRewards,
    redeemLoyaltyReward: mocks.redeemLoyaltyReward,
    getLoyalty: mocks.getLoyalty,
  };
});
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.coreGet } }));
vi.mock('../services/game-api', () => ({ buyTree: mocks.buyTree }));
vi.mock('../services/shop-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getCart: mocks.getCart,
  applyCoupon: mocks.applyCoupon,
}));
vi.mock('../services/waste-api', async (orig) => ({
  ...(await orig<object>()),
  invalidateAfterRedeem: mocks.invalidate,
}));

import { openingHoursText, RewardsView } from './rewards';
import { OrderingPausedContext } from '../components/consult/ordering-paused';
import { ORDERING_PAUSED_NOTICE_MINI } from '@tubutree/app-core/commerce/ordering-pause';
import { makeGiftRedemption, makeRewardCatalog, makeRewardItem } from '../services/waste-test-fixtures';
import { describeNested, findNestedInteractive } from '../components/ui/nested-interactive';
import { HttpError } from '../services/http';
import { LOCK_REFRESH_WAIT_MS } from '../utils/settle-within';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={qc}>
      <OrderingPausedContext.Provider value={mocks.paused}>
        <RewardsView />
      </OrderingPausedContext.Provider>
    </QueryClientProvider>,
  );
  return { ...utils, qc, invalidate };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.keySeq = 0;
  mocks.paused = false;
  mocks.getLoyaltyRewards.mockResolvedValue(makeRewardCatalog());
  mocks.getCart.mockResolvedValue({ itemCount: 0 });
  mocks.applyCoupon.mockResolvedValue({ couponCode: 'FREESHIP-ABC', discount: 0, freeship: true });
  mocks.getLoyalty.mockResolvedValue({ pointsBalance: 30_000, pointsConvertedBalance: 5000, lockedPoints: 0, redeemablePoints: 30_000 });
});
const card = (name: string) => screen.getByText(name).closest('[data-reward]') as HTMLElement;
/** Chạm tên quà mở sheet chi tiết (câu dài không còn nằm trên thẻ gọn). */
const openDetail = async (name: string) => {
  fireEvent.click(within(card(name)).getByRole('button', { name: new RegExp(name) }));
  return screen.findByTestId('reward-detail');
};

describe('/rewards khi tạm ngưng đặt hàng', () => {
  const voucherCard = () => waitFor(() => card('Miễn phí vận chuyển'));

  it('khoá bật: quà mã giảm giá không còn nút Đổi (cả trong sheet chi tiết), có câu tạm ngưng', async () => {
    mocks.paused = true;
    renderPage();
    const voucher = await voucherCard();
    expect(within(voucher).queryByRole('button', { name: 'Đổi' })).toBeNull();
    expect(screen.getByText(ORDERING_PAUSED_NOTICE_MINI)).toBeInTheDocument();
    await openDetail('Miễn phí vận chuyển');
    expect(screen.queryByRole('button', { name: /^Đổi ·/ })).toBeNull();
  });

  it('khoá tắt: quà mã giảm giá có nút Đổi, không có câu tạm ngưng', async () => {
    renderPage();
    const voucher = await voucherCard();
    expect(within(voucher).getByRole('button', { name: 'Đổi' })).toBeEnabled();
    expect(screen.queryByText(ORDERING_PAUSED_NOTICE_MINI)).toBeNull();
  });
});

describe('/rewards Kho quà (§4.8)', () => {
  it('số dư tổng hai lô, ghi chú luật, liên kết "Quà của tôi"', async () => {
    renderPage();
    expect(await screen.findByText('35.000 điểm')).toBeInTheDocument();
    expect(screen.getByText('Đổi quà dùng được 30.000 điểm')).toBeInTheDocument();
    expect(screen.queryByText(/Điểm không hết hạn chỉ dùng/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Thể lệ/ }));
    expect(screen.getByText('Điểm không hết hạn chỉ dùng khi thanh toán và góp quỹ trồng cây, không dùng để đổi mã giảm giá hay quà.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Quà của tôi/ }));
    expect(mocks.navigate).toHaveBeenCalledWith('/rewards/mine');
  });
  it('ghi chú luật dùng điểm từ cấu hình công khai; không hiện khi cấu hình chưa tải', async () => {
    mocks.publicConfig.loyalty = { maxRedeemPct: 0.2, pointExpireMonths: 12 };
    try {
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /Thể lệ/ }));
      expect(await screen.findByText('Điểm Xanh thường dùng tối đa 20% giá trị hàng Tubu, không trừ phí ship. Điểm Xanh thường có hạn 12 tháng kể từ ngày nhận, điểm cũ được dùng trước.')).toBeInTheDocument();
    } finally {
      mocks.publicConfig.loyalty = undefined;
    }
  });
  it('số dư 0: có thẻ "Cách kiếm Điểm Xanh" dẫn tới trang Điểm Xanh; có điểm thì không', async () => {
    mocks.getLoyaltyRewards.mockResolvedValue(makeRewardCatalog({ pointsBalance: 0, pointsConvertedBalance: 0, lockedPoints: 0, redeemablePoints: 0, rewards: [makeRewardItem({ canRedeem: false })] }));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Cách kiếm Điểm Xanh' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xem cách kiếm điểm' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/loyalty');
  });
  it('không lặp số dư: dòng "Đổi quà dùng được" chỉ hiện khi khác tổng', async () => {
    mocks.getLoyaltyRewards.mockResolvedValue(makeRewardCatalog({ pointsBalance: 42_000, pointsConvertedBalance: 0, lockedPoints: 0, redeemablePoints: 42_000 }));
    renderPage();
    expect(await screen.findByText('42.000 điểm')).toBeInTheDocument();
    expect(screen.queryByText(/Đổi quà dùng được/)).toBeNull();
  });
  it('ba tab theo loại quà', async () => {
    renderPage();
    const chips = await screen.findAllByRole('button', { name: /^(Mã giảm giá|Cây và hạt|Quà nhỏ)$/ });
    expect(chips.map((t) => t.textContent)).toEqual(['Mã giảm giá', 'Cây và hạt', 'Quà nhỏ']);
    // Ưu đãi đã có một hàng tab: loại quà lọc bằng chip, không chồng hàng tab thứ hai.
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByText('Miễn phí vận chuyển')).toBeInTheDocument();
    expect(screen.queryByText('Gói hạt giống Tubu')).toBeNull();
    fireEvent.click(screen.getByRole('button',{ name: 'Cây và hạt' }));
    expect(screen.getByText('Gói hạt giống Tubu')).toBeInTheDocument();
    expect(screen.getByText('Góp quỹ trồng cây')).toBeInTheDocument();
  });
  it('đủ điểm → nút "Đổi"; thiếu → "Cần thêm N điểm" + thanh tiến độ', async () => {
    renderPage();
    expect(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' })).toBeEnabled();
    const c50 = card('Giảm 50.000đ');
    expect(within(c50).getByText('Cần thêm 20.000 điểm')).toBeInTheDocument();
    expect(within(c50).getByTestId('progress-fill')).toHaveStyle({ width: '60%' });
    expect(within(c50).queryByRole('button', { name: 'Đổi' })).toBeNull();
  });
  it('quà là mã giảm giá vẽ bằng phiếu mã (giá điểm, nút Đổi); quà khác giữ biểu tượng theo loại', async () => {
    renderPage();
    const voucher = await waitFor(() => card('Miễn phí vận chuyển'));
    expect(within(voucher).getByTestId('voucher-stub')).toBeInTheDocument();
    expect(within(voucher).getByTestId('voucher-meta').textContent).toMatch(/điểm/);
    expect(within(voucher).getByRole('button', { name: 'Đổi' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cây và hạt' }));
    expect(within(card('Gói hạt giống Tubu')).getByTestId('reward-icon').querySelector('svg.lucide-leaf')).not.toBeNull();
    expect(within(card('Góp quỹ trồng cây')).getByTestId('reward-icon').querySelector('svg.lucide-sprout')).not.toBeNull();
    fireEvent.click(screen.getByRole('button',{ name: 'Quà nhỏ' }));
    expect(within(card('Túi vải Tubu')).getByTestId('reward-icon').querySelector('svg.lucide-gift')).not.toBeNull();
  });
  it('"Đã hết" theo soldOut của máy chủ: không có thanh tiến độ, không "Cần thêm"', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button',{ name: 'Quà nhỏ' }));
    const bag = card('Túi vải Tubu');
    expect(within(bag).getByText('Đã hết')).toBeInTheDocument();
    expect(within(bag).queryByTestId('progress-fill')).toBeNull();
    expect(within(bag).queryByText(/Cần thêm/)).toBeNull();
  });
  it('tồn kho là viên ngắn trên thẻ gói hạt; cách nhận chỉ ở sheet chi tiết (chạm tên quà), sheet có nút Đổi', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button',{ name: 'Cây và hạt' }));
    const seeds = card('Gói hạt giống Tubu');
    expect(within(seeds).getByTestId('reward-pill').textContent).toBe('Còn 3');
    expect(within(seeds).queryByText('Nhận tại kho Tubu TP.HCM')).toBeNull();
    const detail = await openDetail('Gói hạt giống Tubu');
    expect(within(detail).getByText('Nhận tại kho Tubu TP.HCM')).toBeInTheDocument();
    expect(within(detail).getByText('Còn 3 phần quà')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Đổi · / })).toBeEnabled();
  });
  it('W179-C: phoneVerified=false hiện đúng 1 thẻ thông báo xác minh SĐT trên tab quà vật lý (1 nút), khoá nút Đổi trên thẻ quà vật lý, không ảnh hưởng Mã giảm giá', async () => {
    const base = makeRewardCatalog();
    mocks.getLoyaltyRewards.mockResolvedValue({
      ...base,
      phoneVerified: false,
      rewards: base.rewards.map((r) => (r.kind === 'SEED_PACK' || r.kind === 'GIFT' ? { ...r, canRedeem: false } : r)),
    });
    mocks.ensurePhone.mockResolvedValue('0901234567');
    renderPage();
    await waitFor(() => card('Miễn phí vận chuyển'));
    expect(screen.queryByTestId('rewards-phone-verify-banner')).toBeNull();
    expect(within(card('Miễn phí vận chuyển')).getByRole('button', { name: 'Đổi' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button',{ name: 'Cây và hạt' }));
    const banner = await screen.findByTestId('rewards-phone-verify-banner');
    expect(banner).toHaveTextContent('Xác minh số điện thoại qua Zalo để đổi quà hiện vật');
    expect(within(card('Gói hạt giống Tubu')).getByRole('button', { name: 'Đổi' })).toBeDisabled();
    expect(screen.getAllByRole('button', { name: 'Xác minh số điện thoại' })).toHaveLength(1);
    fireEvent.click(within(banner).getByRole('button', { name: 'Xác minh số điện thoại' }));
    await waitFor(() => expect(mocks.ensurePhone).toHaveBeenCalledTimes(1));
    // Tài khoản đã có số mà chưa xác minh: không xin lại thì store trả ngay số cũ và nút bấm không làm gì.
    expect(mocks.ensurePhone).toHaveBeenCalledWith({ reverify: true });
  });
  it('xác nhận: điểm còn lại sau đổi; quà nhận ở kho kèm địa chỉ, giờ mở, hạn nhận 60 ngày', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button',{ name: 'Cây và hạt' }));
    fireEvent.click(within(card('Gói hạt giống Tubu')).getByRole('button', { name: 'Đổi' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('-25.000 điểm')).toBeInTheDocument();
    expect(within(sheet).getByText('10.000 điểm')).toBeInTheDocument();
    expect(within(sheet).getByText('Kho Tubu TP.HCM')).toBeInTheDocument();
    expect(within(sheet).getByText('99 Nguyễn Văn Linh, Phường Tân Phong, TP.HCM')).toBeInTheDocument();
    expect(within(sheet).getByText('T2 08:00–17:00')).toBeInTheDocument();
    expect(within(sheet).getByText('Hạn nhận 60 ngày')).toBeInTheDocument();
    expect(mocks.redeemLoyaltyReward).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/hoặc điểm nhận/);
  });
  it('đổi mã giảm giá: một lần dù chạm đúp, có Idempotency-Key, mã vào ví, làm mới khoá', async () => {
    let resolve!: (v: unknown) => void;
    mocks.redeemLoyaltyReward.mockReturnValue(new Promise((r) => { resolve = r; }));
    renderPage();
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    const ok = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' });
    fireEvent.click(ok); fireEvent.click(ok);
    resolve({ success: true, message: 'ok', pointsSpent: 20_000, remainingPoints: 10_000, redemption: makeGiftRedemption({ giftKind: 'VOUCHER', status: 'FULFILLED', code: null, couponCode: 'FREESHIP-ABC' }), coupon: { code: 'FREESHIP-ABC', type: 'FREESHIP', value: 0, minOrder: 99000, maxDiscount: null, endAt: '2026-11-16T16:59:59.000Z' } });
    expect(await screen.findByText('Mã FREESHIP-ABC đã vào ví mã giảm giá')).toBeInTheDocument();
    expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(1);
    expect(mocks.redeemLoyaltyReward).toHaveBeenCalledWith('reward-freeship', 'key-2');
    expect(mocks.invalidate).toHaveBeenCalledTimes(1);
  });
  it('lỗi mạng: báo câu máy chủ, đổi lại CÙNG quà dùng CÙNG khoá', async () => {
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(new Error('Quà này đã hết hoặc đã ngừng đổi')).mockResolvedValue({ success: true, message: 'ok', pointsSpent: 20_000, remainingPoints: 10_000, redemption: makeGiftRedemption({ giftKind: 'VOUCHER' }), coupon: { code: 'X', type: 'FREESHIP', value: 0, minOrder: null, maxDiscount: null, endAt: '2026-11-16T16:59:59.000Z' } });
    renderPage();
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Quà này đã hết hoặc đã ngừng đổi', type: 'error' })));
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' })).not.toHaveAttribute('aria-busy'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(2));
    expect(mocks.redeemLoyaltyReward.mock.calls.map((c) => c[1])).toEqual(['key-2', 'key-2']);
  });
  it('đổi lỗi: làm mới danh sách quà để số dư và tồn hiện đúng', async () => {
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(new Error('Quà này đã hết hoặc đã ngừng đổi'));
    const { invalidate } = renderPage();
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['loyalty-rewards'] });
  });
  it('lỗi mạng, đóng khung rồi mở lại CÙNG quà → vẫn CÙNG khoá (§16.1)', async () => {
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ success: true, message: 'ok', pointsSpent: 20_000, remainingPoints: 10_000, redemption: makeGiftRedemption({ giftKind: 'VOUCHER' }), coupon: { code: 'X', type: 'FREESHIP', value: 0, minOrder: null, maxDiscount: null, endAt: '2026-11-16T16:59:59.000Z' } });
    renderPage();
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalled());
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' })).not.toHaveAttribute('aria-busy'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(within(card('Miễn phí vận chuyển')).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(2));
    const [k1, k2] = mocks.redeemLoyaltyReward.mock.calls.map((c) => c[1]);
    expect(k2).toBe(k1);
  });
  it('gói hạt: kết quả là mã QG- cỡ lớn, hạn nhận, dẫn tới Quà của tôi', async () => {
    mocks.redeemLoyaltyReward.mockResolvedValue({ success: true, message: 'ok', pointsSpent: 25_000, remainingPoints: 5000, redemption: makeGiftRedemption(), coupon: null });
    renderPage();
    fireEvent.click(await screen.findByRole('button',{ name: 'Cây và hạt' }));
    fireEvent.click(within(card('Gói hạt giống Tubu')).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    expect(await screen.findByText('QG-8K2M9P4T')).toBeInTheDocument();
    expect(screen.getByText('Hạn nhận 17/12/2026')).toBeInTheDocument();
    expect(screen.getByText('Quà đã lưu ở Quà của tôi, sẽ tự động thêm (0đ) vào đơn mua hàng kế tiếp của bạn, hoặc đọc mã ở trên khi ghé kho Tubu')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/hoặc điểm nhận/);
  });
  it('làm mới danh mục sau khi đổi lỗi → vẫn hiện mã QG- (điểm đã trừ), không thay cả trang bằng ErrorState', async () => {
    mocks.redeemLoyaltyReward.mockResolvedValue({ success: true, message: 'ok', pointsSpent: 25_000, remainingPoints: 5000, redemption: makeGiftRedemption(), coupon: null });
    renderPage();
    fireEvent.click(await screen.findByRole('button',{ name: 'Cây và hạt' }));
    fireEvent.click(within(card('Gói hạt giống Tubu')).getByRole('button', { name: 'Đổi' }));
    mocks.getLoyaltyRewards.mockRejectedValue(new Error('mất mạng'));
    mocks.invalidate.mockImplementationOnce((qc: QueryClient) => qc.invalidateQueries({ queryKey: ['loyalty-rewards'] }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    expect(await screen.findByText('QG-8K2M9P4T')).toBeInTheDocument();
    expect(mocks.getLoyaltyRewards).toHaveBeenCalledTimes(2);
  });
  it('góp quỹ trồng cây đi qua POST /game/tree/buy, không qua đường đổi quà; không hứa cây cụ thể, không mã chứng nhận', async () => {
    mocks.getLoyaltyRewards.mockResolvedValue(makeRewardCatalog({ rewards: [makeRewardItem({ id: 'gift-tree', kind: 'TREE', name: 'Góp quỹ trồng cây', pointsCost: 30_000, canRedeem: true, voucher: null })] }));
    mocks.buyTree.mockResolvedValue({ certificateCode: 'CERT-123', treeType: 'Sao đen', cost: 30_000, pointsUsed: 30_000, pointsUsedConverted: 0 });
    const { container } = renderPage();
    fireEvent.click(await screen.findByRole('button',{ name: 'Cây và hạt' }));
    fireEvent.click(within(card('Góp quỹ trồng cây')).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    expect(await screen.findByText('Bạn đã góp một cây vào quỹ trồng cây của Tubu')).toBeInTheDocument();
    expect(mocks.buyTree).toHaveBeenCalledWith('key-2');
    expect(mocks.redeemLoyaltyReward).not.toHaveBeenCalled();
    expect(container.textContent).not.toMatch(/CERT-123|Sao đen/);
  });
  it('đủ điểm nhưng phần đổi được đang khoá → nút "Chờ mở khoá điểm" bị tắt', async () => {
    mocks.getLoyaltyRewards.mockResolvedValue(makeRewardCatalog({ redeemablePoints: 14_000, rewards: [makeRewardItem({ canRedeem: false, pointsCost: 10_000 })] }));
    renderPage();
    const c = await waitFor(() => card('Miễn phí vận chuyển'));
    expect(within(c).getByRole('button', { name: 'Chờ mở khoá điểm' })).toHaveAttribute('aria-disabled', 'true');
    expect(within(c).queryByText(/Cần thêm/)).toBeNull();
  });
  it('hạng đã được freeship: quà freeship xuống cuối, ghi rõ hạng và ngưỡng, KHÔNG tắt nút Đổi, không còn nhãn "Phổ biến"', async () => {
    mocks.getLoyaltyRewards.mockResolvedValue(
      makeRewardCatalog({
        tierFreeShip: { tierName: 'Lộc Biếc', freeFrom: 99_000 },
        rewards: [
          makeRewardItem({ label: 'Phổ biến' }),
          makeRewardItem({ id: 'reward-discount-50k', name: 'Giảm 50.000đ', pointsCost: 20_000, voucher: { type: 'AMOUNT', value: 50000, minOrder: 300000, maxDiscount: null, validDays: 30 }, sortOrder: 2 }),
        ],
      }),
    );
    renderPage();
    await screen.findByText('Giảm 50.000đ');
    const names = Array.from(document.querySelectorAll('[data-reward]')).map((el) => el.textContent ?? '');
    expect(names[0]).toContain('Giảm 50.000đ');
    expect(names[1]).toContain('Miễn phí vận chuyển');
    const free = card('Miễn phí vận chuyển');
    expect(within(free).getByTestId('voucher-name').textContent).toBe('Trùng quyền lợi hạng');
    expect(within(free).getByRole('button', { name: 'Đổi' })).toBeEnabled();
    expect(within(free).queryByText('Phổ biến')).toBeNull();
    expect(within(await openDetail('Miễn phí vận chuyển')).getByText('Hạng Lộc Biếc đã được miễn phí giao hàng cho đơn Tubu từ 99.000đ')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(within(card('Giảm 50.000đ')).getByRole('button', { name: 'Đổi' })).toBeEnabled();
    fireEvent.click(within(free).getByRole('button', { name: 'Đổi' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('Hạng Lộc Biếc đã được miễn phí giao hàng cho đơn Tubu từ 99.000đ. Bạn vẫn muốn đổi mã này?')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Xác nhận đổi' })).toBeEnabled();
  });
  it('hạng chưa freeship tới ngưỡng của mã: quà freeship vẫn đổi được như cũ', async () => {
    mocks.getLoyaltyRewards.mockResolvedValue(makeRewardCatalog({ tierFreeShip: { tierName: 'Mầm Xanh', freeFrom: 199_000 } }));
    renderPage();
    expect(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' })).toBeEnabled();
  });
  it('quà hiện vật: thẻ ghi tự gửi kèm đơn kế tiếp hoặc nhận tại kho; mã giảm giá thì không; xác nhận hỏi lại kèm địa chỉ kho', async () => {
    const LABEL = 'Tự động gửi kèm đơn hàng kế tiếp (0đ) hoặc nhận tại kho';
    renderPage();
    expect(within(await waitFor(() => card('Miễn phí vận chuyển'))).queryByText(LABEL)).toBeNull();
    fireEvent.click(screen.getByRole('button',{ name: 'Cây và hạt' }));
    expect(within(card('Gói hạt giống Tubu')).queryByText(LABEL)).toBeNull();
    expect(within(await openDetail('Gói hạt giống Tubu')).getByText(LABEL)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(within(card('Góp quỹ trồng cây')).queryByText(LABEL)).toBeNull();
    expect(document.body.textContent).not.toContain('Chỉ nhận tại kho');
    fireEvent.click(within(card('Gói hạt giống Tubu')).getByRole('button', { name: 'Đổi' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('Quà này sẽ tự động thêm (0đ) vào đơn mua hàng kế tiếp của bạn, hoặc bạn nhận tại kho (địa chỉ ở dưới). Bạn vẫn muốn đổi?')).toBeInTheDocument();
    expect(within(sheet).getAllByText(/99 Nguyễn Văn Linh/)).toHaveLength(1);
  });
  it('đổi mã giảm giá xong: "Dùng ngay" khi giỏ có hàng → chọn sẵn mã rồi tới giỏ', async () => {
    mocks.getCart.mockResolvedValue({ itemCount: 2 });
    mocks.redeemLoyaltyReward.mockResolvedValue({ success: true, message: 'ok', pointsSpent: 20_000, remainingPoints: 10_000, redemption: makeGiftRedemption({ giftKind: 'VOUCHER', status: 'FULFILLED', code: null, couponCode: 'FREESHIP-ABC' }), coupon: { code: 'FREESHIP-ABC', type: 'FREESHIP', value: 0, minOrder: 99000, maxDiscount: null, endAt: '2026-11-16T16:59:59.000Z' } });
    renderPage();
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await screen.findByText('Mã FREESHIP-ABC đã vào ví mã giảm giá');
    fireEvent.click(screen.getByRole('button', { name: 'Dùng ngay' }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/cart'));
    expect(mocks.applyCoupon).toHaveBeenCalledWith('FREESHIP-ABC');
  });
  it('đổi mã giảm giá xong: "Dùng ngay" khi giỏ trống → tới danh sách sản phẩm, không gọi áp mã', async () => {
    mocks.redeemLoyaltyReward.mockResolvedValue({ success: true, message: 'ok', pointsSpent: 20_000, remainingPoints: 10_000, redemption: makeGiftRedemption({ giftKind: 'VOUCHER', status: 'FULFILLED', code: null, couponCode: 'FREESHIP-ABC' }), coupon: { code: 'FREESHIP-ABC', type: 'FREESHIP', value: 0, minOrder: 99000, maxDiscount: null, endAt: '2026-11-16T16:59:59.000Z' } });
    renderPage();
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await screen.findByText('Mã FREESHIP-ABC đã vào ví mã giảm giá');
    fireEvent.click(screen.getByRole('button', { name: 'Dùng ngay' }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/browse'));
    expect(mocks.applyCoupon).not.toHaveBeenCalled();
  });
  it('khách chưa đăng nhập: xem được quà và giá, có nút "Đăng nhập để đổi", không có nút Đổi, không gọi API của khách', async () => {
    mocks.auth.status = 'idle';
    mocks.coreGet.mockResolvedValue({
      rewards: [makeRewardItem({ canRedeem: false }), makeRewardItem({ id: 'seed', kind: 'SEED_PACK', name: 'Gói hạt giống', pointsCost: 40_000, canRedeem: false })],
      giftClaimDays: 60, claimPoint: null, tiers: [], rates: {}, pointExpireMonths: 12,
    });
    renderPage();
    expect(await screen.findByText('Miễn phí vận chuyển')).toBeInTheDocument();
    expect(screen.getByText('20.000 điểm')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đổi' })).toBeNull();
    expect(mocks.coreGet).toHaveBeenCalledWith('/loyalty/preview');
    expect(mocks.getLoyaltyRewards).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: /Đăng nhập/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(mocks.login).toHaveBeenCalled();
    mocks.auth.status = 'authenticated';
  });
  it('khách xem trước: quà hết hàng vẫn hiện huy hiệu "Đã hết"', async () => {
    mocks.auth.status = 'idle';
    mocks.coreGet.mockResolvedValue({ rewards: [makeRewardItem({ canRedeem: false, soldOut: true })], giftClaimDays: 60, claimPoint: null, tiers: [], rates: {}, pointExpireMonths: 12 });
    renderPage();
    expect(await screen.findByTestId('voucher-stamp')).toHaveTextContent('Đã hết lượt');
    mocks.auth.status = 'authenticated';
  });
  it('openingHoursText: nhiều ngày, nhiều khung giờ', () => {
    expect(openingHoursText({ MON: [{ open: '08:00', close: '12:00' }, { open: '13:00', close: '17:00' }], TUE: [{ open: '08:00', close: '17:00' }] })).toBe('T2 08:00–12:00, 13:00–17:00 · T3 08:00–17:00');
  });
  it('lỗi tải danh mục → ErrorState + Thử lại', async () => {
    mocks.getLoyaltyRewards.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue(makeRewardCatalog());
    renderPage();
    expect(await screen.findByText('mất mạng')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Miễn phí vận chuyển')).toBeInTheDocument();
  });
  it('thân Kho quà nằm trong tab Đổi quà của Ưu đãi: không tự vẽ tiêu đề trang (h1 của hub), không lồng nút', async () => {
    const { container } = renderPage();
    await screen.findByText('Miễn phí vận chuyển');
    expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
    expect(findNestedInteractive(container).map(describeNested)).toEqual([]);
  });
});

describe('/rewards đổi quà: khoá có hạn, không đóng khung giữa chừng (W100A)', () => {
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const VOUCHER_RESULT = {
    success: true,
    message: 'ok',
    pointsSpent: 20_000,
    remainingPoints: 10_000,
    redemption: makeGiftRedemption({ giftKind: 'VOUCHER', status: 'FULFILLED', code: null, couponCode: 'FREESHIP-ABC' }),
    coupon: { code: 'FREESHIP-ABC', type: 'FREESHIP', value: 0, minOrder: 99000, maxDiscount: null, endAt: '2026-11-16T16:59:59.000Z' },
  };
  const openConfirm = async () => {
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    return within(await screen.findByRole('dialog'));
  };

  beforeEach(() => {
    // shouldAdvanceTime để bộ đếm giờ của react-query và waitFor vẫn chạy; chỉ cần giả setTimeout để tua tới hạn.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    mocks.invalidate.mockReset();
  });

  it('đổi xong mà làm mới dữ liệu không về: kết quả (mã đã trừ điểm) vẫn hiện sau tối đa 4 giây, không để khách nhìn nút quay mãi', async () => {
    mocks.redeemLoyaltyReward.mockResolvedValue(VOUCHER_RESULT);
    mocks.invalidate.mockReturnValue(new Promise(() => undefined));
    renderPage();
    fireEvent.click((await openConfirm()).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.invalidate).toHaveBeenCalledTimes(1));
    await advance(3_000);
    expect(screen.queryByText(/đã vào ví mã giảm giá/)).toBeNull();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' })).toHaveAttribute('aria-busy', 'true');
    await advance(1_500);
    expect(await screen.findByText('Mã FREESHIP-ABC đã vào ví mã giảm giá')).toBeInTheDocument();
  });

  it('đang gửi lệnh đổi thì khung xác nhận không đóng được (Huỷ, Esc): mở lại cũng không gửi thêm lệnh; xong thì hiện kết quả', async () => {
    let resolve!: (v: unknown) => void;
    mocks.redeemLoyaltyReward.mockReturnValue(new Promise((r) => { resolve = r; }));
    mocks.invalidate.mockResolvedValue(undefined);
    renderPage();
    const sheet = await openConfirm();
    expect(screen.getByRole('button', { name: 'Đóng' })).toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(1));

    expect(screen.queryByRole('button', { name: 'Đóng' })).toBeNull();
    fireEvent.click(sheet.getByRole('button', { name: 'Huỷ' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(1);

    await act(async () => resolve(VOUCHER_RESULT));
    expect(await screen.findByText('Mã FREESHIP-ABC đã vào ví mã giảm giá')).toBeInTheDocument();
    expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(1);
  });

  it('đổi lỗi 400 mà danh mục chưa tải lại xong: nút còn khoá (aria-busy), chạm tiếp không gửi lại lệnh cũ; nhả sau tối đa 4 giây rồi khung xác nhận tự đóng (W113A)', async () => {
    const stale = 'Quà này đã hết hoặc đã ngừng đổi';
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(new HttpError(stale, undefined, { status: 400, data: { message: stale }, headers: {} })).mockResolvedValue(VOUCHER_RESULT);
    mocks.invalidate.mockResolvedValue(undefined);
    renderPage();
    const sheet = await openConfirm();
    mocks.getLoyaltyRewards.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(sheet.getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Quà này đã hết hoặc đã ngừng đổi', type: 'error' })));
    await waitFor(() => expect(mocks.getLoyaltyRewards).toHaveBeenCalledTimes(2));

    await advance(3_000);
    const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' });
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(confirm);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(1);

    await advance(1_500);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(1);
  });

  it('đổi xong rồi đổi lại cùng quà: lượt thứ hai dùng khoá MỚI (khoá cũ chỉ để phát lại một lượt đã trừ điểm)', async () => {
    mocks.redeemLoyaltyReward.mockResolvedValue(VOUCHER_RESULT);
    mocks.invalidate.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click((await openConfirm()).getByRole('button', { name: 'Xác nhận đổi' }));
    await screen.findByText('Mã FREESHIP-ABC đã vào ví mã giảm giá');
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click((await openConfirm()).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(2));

    const [first, second] = mocks.redeemLoyaltyReward.mock.calls.map((c) => c[1]);
    expect(second).not.toBe(first);
  });

  it('hai quà khác nhau dùng hai khoá khác nhau: lỗi mạng ở quà A không làm quà B phát lại khoá của A', async () => {
    mocks.getLoyaltyRewards.mockResolvedValue(
      makeRewardCatalog({
        rewards: [
          makeRewardItem(),
          makeRewardItem({ id: 'reward-discount-20k', name: 'Giảm 20.000đ', pointsCost: 10_000, voucher: { type: 'AMOUNT', value: 20000, minOrder: 100000, maxDiscount: null, validDays: 30 }, sortOrder: 2 }),
        ],
      }),
    );
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue(VOUCHER_RESULT);
    mocks.invalidate.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalled());
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' })).not.toHaveAttribute('aria-busy'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(within(card('Giảm 20.000đ')).getByRole('button', { name: 'Đổi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(2));

    expect(mocks.redeemLoyaltyReward.mock.calls.map((c) => c[0])).toEqual(['reward-freeship', 'reward-discount-20k']);
    const [keyA, keyB] = mocks.redeemLoyaltyReward.mock.calls.map((c) => c[1]);
    expect(keyB).not.toBe(keyA);
  });

  it('lệnh khác của ứng dụng đang bay không khoá khung đổi quà: chỉ lệnh đổi quà mới chặn đóng', async () => {
    mocks.invalidate.mockResolvedValue(undefined);
    const { qc } = renderPage();
    await openConfirm();
    void qc.getMutationCache().build(qc, { mutationKey: ['cart-add'], mutationFn: () => new Promise(() => undefined) }).execute(undefined);
    await waitFor(() => expect(qc.isMutating()).toBe(1));

    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

// W113A: lệnh đổi quà bị máy chủ từ chối vì danh mục đã cũ (400/404/409) thì khoá giữ tới khi danh mục làm mới về (tối đa LOCK_REFRESH_WAIT_MS) rồi khung xác nhận đóng; 422 đóng ngay (từ chối hẳn, không có gì để chờ). Mất mạng, quá hạn, 401, 5xx: khung giữ mở, nhả khoá ngay, bấm lại phát lại đúng khoá cũ.
describe('/rewards đổi quà: bị từ chối thì giữ khoá rồi đóng khung (W113A)', () => {
  const serverError = (message: string, status: number) => new HttpError(message, undefined, { status, data: { message }, headers: {} });
  const deferred = () => {
    let resolve!: (v?: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };
  const OK = {
    success: true,
    message: 'ok',
    pointsSpent: 20_000,
    remainingPoints: 10_000,
    redemption: makeGiftRedemption({ giftKind: 'VOUCHER', status: 'FULFILLED', code: null, couponCode: 'FREESHIP-ABC' }),
    coupon: { code: 'FREESHIP-ABC', type: 'FREESHIP', value: 0, minOrder: 99000, maxDiscount: null, endAt: '2026-11-16T16:59:59.000Z' },
  };
  const errorSnackbars = () => mocks.openSnackbar.mock.calls.filter((c) => c[0].type === 'error').length;
  const renderLive = (refresh: () => Promise<unknown>) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(qc, 'invalidateQueries').mockImplementation((() => refresh()) as never);
    render(
      <QueryClientProvider client={qc}>
        <RewardsView />
      </QueryClientProvider>,
    );
    return invalidate;
  };
  const filters = (invalidate: ReturnType<typeof renderLive>) => invalidate.mock.calls.map(([filter]) => filter);
  const openConfirm = async () => {
    fireEvent.click(within(await waitFor(() => card('Miễn phí vận chuyển'))).getByRole('button', { name: 'Đổi' }));
    return within(await screen.findByRole('dialog'));
  };
  const confirmButton = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận đổi' });
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

  beforeEach(() => {
    mocks.redeemLoyaltyReward.mockReset();
    mocks.invalidate.mockReset();
    mocks.invalidate.mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [400, 'Quà này đã hết hoặc đã ngừng đổi'],
    [404, 'Không tìm thấy quà này'],
    [409, 'Quà vừa được đổi ở nơi khác'],
  ])('bị từ chối %i: báo lỗi một lần, làm mới danh mục, nút giữ khoá tới khi danh mục về rồi khung đóng', async (status, message) => {
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(serverError(message, status));
    const refresh = deferred();
    const invalidate = renderLive(() => refresh.promise);
    fireEvent.click((await openConfirm()).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: message, type: 'error' }));
    expect(errorSnackbars()).toBe(1);
    expect(filters(invalidate)).toEqual([{ queryKey: ['loyalty-rewards'] }]);
    expect(confirmButton()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(confirmButton());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(1);
    await act(async () => refresh.resolve());
    await settle();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(errorSnackbars()).toBe(1);
  });

  it('bị từ chối 422: làm mới danh mục ở nền, khung đóng ngay (không chờ danh mục), một lần báo lỗi', async () => {
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(serverError('Dữ liệu không hợp lệ', 422));
    const invalidate = renderLive(() => new Promise(() => undefined));
    fireEvent.click((await openConfirm()).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(errorSnackbars()).toBe(1);
    expect(filters(invalidate)).toEqual([{ queryKey: ['loyalty-rewards'] }]);
  });

  it.each([
    ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
    ['hết thời gian', new HttpError('timeout', 'ECONNABORTED')],
    ['máy chủ lỗi 503', serverError('Service Unavailable', 503)],
    ['hết phiên 401', serverError('Unauthorized', 401)],
  ])('%s: khung giữ mở, nhả khoá ngay, làm mới danh mục ở nền như trước; bấm lại phát lại CÙNG khoá', async (_label, error) => {
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(error).mockResolvedValue(OK);
    const invalidate = renderLive(() => new Promise(() => undefined));
    fireEvent.click((await openConfirm()).getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(errorSnackbars()).toBe(1));
    await settle();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(confirmButton()).not.toHaveAttribute('aria-busy');
    expect(filters(invalidate)).toEqual([{ queryKey: ['loyalty-rewards'] }]);
    fireEvent.click(confirmButton());
    await waitFor(() => expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(2));
    const [k1, k2] = mocks.redeemLoyaltyReward.mock.calls.map((c) => c[1]);
    expect(k2).toBe(k1);
  });

  it('danh mục treo mãi: khoá nhả và khung đóng đúng sau LOCK_REFRESH_WAIT_MS', async () => {
    mocks.redeemLoyaltyReward.mockRejectedValueOnce(serverError('Quà vừa được đổi ở nơi khác', 409));
    renderLive(() => new Promise(() => undefined));
    const sheet = await openConfirm();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    fireEvent.click(sheet.getByRole('button', { name: 'Xác nhận đổi' }));
    await waitFor(() => expect(errorSnackbars()).toBe(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 500);
    });
    expect(confirmButton()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(confirmButton());
    expect(mocks.redeemLoyaltyReward).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
