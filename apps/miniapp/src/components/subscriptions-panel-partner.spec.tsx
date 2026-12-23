import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  openSnackbar: vi.fn(),
  getSubscriptions: vi.fn(),
  setSubscriptionStatus: vi.fn(),
  skipSubscriptionCycle: vi.fn(),
  updateSubscription: vi.fn(),
  getAddresses: vi.fn(),
  getWallet: vi.fn(),
  getSuggestions: vi.fn(),
  /** null = giá trị thật của cờ. */
  subsInMini: null as boolean | null,
}));
vi.mock('../utils/features', async (importOriginal) => {
  const real = await importOriginal<typeof import('../utils/features')>();
  return {
    ...real,
    get SUBSCRIPTIONS_IN_MINIAPP() {
      return mocks.subsInMini ?? real.SUBSCRIPTIONS_IN_MINIAPP;
    },
  };
});
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigate: () => vi.fn(),
  useLocation: () => ({
    pathname: '/subscriptions',
    search: '',
    hash: '',
    state: null,
    key: 'default',
  }),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/subscriptions-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSubscriptions: mocks.getSubscriptions,
  setSubscriptionStatus: mocks.setSubscriptionStatus,
  skipSubscriptionCycle: mocks.skipSubscriptionCycle,
  updateSubscription: mocks.updateSubscription,
}));
vi.mock('../services/shop-api', () => ({
  getPublicConfig: vi.fn().mockResolvedValue({ subscribeDiscountPct: 0.12 }),
  getAddresses: mocks.getAddresses,
}));
vi.mock('../services/account-api', () => ({ getWallet: mocks.getWallet }));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel: (s: { status: string }) => unknown) => sel({ status: 'authenticated' }),
}));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@tubutree/app-core/api/subscriptions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSubscriptionSuggestions: mocks.getSuggestions,
}));
vi.mock('../services/analytics', () => ({ trackEvent: vi.fn() }));

import { SubscriptionsPanel } from './subscriptions-panel';

const BASE = {
  quantity: 1,
  status: 'ACTIVE' as const,
  addressId: 'a1',
  paymentMethod: 'COD' as const,
  lastOrderId: null,
  thumbnail: null,
  slug: 'x',
  unitPrice: 80000,
  variationName: 'Hộp',
  nextRunAt: '2026-10-27T00:00:00.000Z',
};
const FOOD = {
  ...BASE,
  id: 'f1',
  productName: 'Giỏ rau tươi',
  intervalWeeks: 1,
  effectiveDiscountPct: 0.05,
  program: 'food' as const,
  nextDeliveryDate: '2026-10-28',
  nextRunAt: '2026-10-27T00:00:00.000Z',
};
const FLOWER = {
  ...BASE,
  id: 'h1',
  productName: 'Bó hoa hồng',
  intervalWeeks: 2,
  effectiveDiscountPct: 0.08,
  program: 'flower' as const,
  nextDeliveryDate: '2026-10-28',
  deliverySlot: '10:00-12:00',
  cardMessage: 'Chúc mẹ',
};
const TUBU = {
  ...BASE,
  id: 't1',
  productName: 'Nước xả vải Tubu',
  intervalWeeks: 4,
  effectiveDiscountPct: 0.14,
  nextRunAt: '2026-10-15T00:00:00.000Z',
};

function renderPanel() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <SubscriptionsPanel />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.subsInMini = true;
});

describe('SubscriptionsPanel: cờ thật của Mini App (tắt đặt định kỳ)', () => {
  it('không có "Đặt kỳ này ngay", không hỏi hay hiện gợi ý định kỳ', async () => {
    mocks.subsInMini = null;
    vi.clearAllMocks();
    mocks.getAddresses.mockResolvedValue([]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
    mocks.getSuggestions.mockResolvedValue({
      enabled: true,
      items: [{ variationId: 'v-giat', productName: 'Nước giặt Tubu', variationName: 'Can 3,8L', slug: 'nuoc-giat', thumbnail: null, unitPrice: 189000, intervalWeeks: 8, lastDeliveredAt: '2026-11-01T00:00:00.000Z' }],
    });
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    renderPanel();
    const row = await screen.findByTestId('subscription-cycle-actions');
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(['Bỏ qua kỳ này', 'Đổi ngày']);
    expect(mocks.getSuggestions).not.toHaveBeenCalled();
    expect(screen.queryByTestId('subscription-suggestion')).toBeNull();
  });
});

describe('SubscriptionsPanel: gói đối tác', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSuggestions.mockResolvedValue({ enabled: false, items: [] });
    mocks.getAddresses.mockResolvedValue([]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
  });

  it('gói Thực phẩm: nhịp "Mỗi tuần" cùng tiền kỳ, "Giao T4, 28/10" thay cho "Lần kế"', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    renderPanel();
    expect(await screen.findByText('Mỗi tuần · 76.000đ')).toBeInTheDocument();
    expect(screen.getByText('Giao T4, 28/10')).toBeInTheDocument();
    expect(screen.getByText('Tiết kiệm 5%')).toBeInTheDocument();
    expect(screen.queryByText(/Lần kế/)).toBeNull();
    expect(screen.queryByText(/Mỗi 1 tuần/)).toBeNull();
  });

  it('U1: API trả phí giao một đơn kỳ → thẻ nói tiền hàng + phí giao; phí 0 → miễn phí giao', async () => {
    mocks.getSubscriptions.mockResolvedValue([
      { ...FOOD, cycleShippingFee: 30000 },
      { ...FLOWER, cycleShippingFee: 0 },
    ]);
    renderPanel();
    expect(await screen.findByText('Mỗi tuần · 76.000đ + 30.000đ phí giao')).toBeInTheDocument();
    expect(screen.getByText('2 tuần/lần · 73.600đ, miễn phí giao')).toBeInTheDocument();
  });

  it('U7: gói chương trình tạm dừng vì món rời chương trình → câu riêng, không nói "không có giảm giá định kỳ"', async () => {
    mocks.getSubscriptions.mockResolvedValue([
      { ...FOOD, status: 'PAUSED', pausedReason: 'partner_goods' },
    ]);
    renderPanel();
    expect(
      await screen.findByText('Sản phẩm không còn trong chương trình định kỳ'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/không có giảm giá định kỳ/)).toBeNull();
  });

  it('gói Hoa: dòng giao kèm khung giờ', async () => {
    mocks.getSubscriptions.mockResolvedValue([FLOWER]);
    renderPanel();
    expect(await screen.findByText('Giao T4, 28/10 · 10:00 – 12:00')).toBeInTheDocument();
    expect(screen.getByText('2 tuần/lần · 73.600đ')).toBeInTheDocument();
  });

  it('API cũ chưa trả nextDeliveryDate: ngày giao lấy theo ngày của nextRunAt', async () => {
    mocks.getSubscriptions.mockResolvedValue([
      { ...FOOD, nextDeliveryDate: undefined, nextRunAt: '2026-10-27T03:00:00.000Z' },
    ]);
    renderPanel();
    expect(await screen.findByText('Giao T3, 27/10')).toBeInTheDocument();
  });

  it('gói hàng Tubu giữ nguyên chữ "Mỗi 4 tuần" và "Lần kế"', async () => {
    mocks.getSubscriptions.mockResolvedValue([TUBU]);
    renderPanel();
    expect(await screen.findByText('Mỗi 4 tuần · 68.800đ')).toBeInTheDocument();
    expect(screen.getByText('Lần kế: 15/10/2026')).toBeInTheDocument();
  });

  it('dòng đầu danh sách là gói đối tác: câu giảm giá chung vẫn lấy % của hàng Tubu, không lấy % chương trình', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD, TUBU]);
    renderPanel();
    expect(await screen.findByText('Đang giảm 14% cho đơn định kỳ')).toBeInTheDocument();
    expect(screen.queryByText('Đang giảm 5% cho đơn định kỳ')).toBeNull();
  });

  it('chỉ có gói đối tác: không có câu giảm giá chung của hàng Tubu', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    renderPanel();
    await screen.findByText('Giao T4, 28/10');
    expect(screen.queryByText(/Đang giảm/)).toBeNull();
  });

  it('bỏ qua kỳ gói đối tác: lời báo không nêu ngày lên đơn (khách đọc ngày giao, thẻ tự cập nhật)', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    mocks.skipSubscriptionCycle.mockResolvedValue({
      ...FOOD,
      nextRunAt: '2026-11-02T17:00:00.000Z',
    });
    renderPanel();
    await screen.findByText('Giao T4, 28/10');
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ qua kỳ này' }));
    await waitFor(() =>
      expect(mocks.skipSubscriptionCycle).toHaveBeenCalledWith('f1', FOOD.nextRunAt),
    );
    await waitFor(() =>
      expect(mocks.openSnackbar).toHaveBeenCalledWith({
        text: 'Đã bỏ qua kỳ này',
        type: 'success',
      }),
    );
  });

  it('một chạm: Tạm dừng gửi ngay lệnh tạm dừng, không qua hộp xác nhận', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    mocks.setSubscriptionStatus.mockResolvedValue({ ...FOOD, status: 'PAUSED' });
    renderPanel();
    await screen.findByText('Giao T4, 28/10');
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }));
    await waitFor(() => expect(mocks.setSubscriptionStatus).toHaveBeenCalledWith('f1', 'PAUSED'));
  });
});

describe('SubscriptionsPanel: nút "Đổi ngày" trên thẻ', () => {
  const rescheduleBtn = () => screen.getByRole('button', { name: 'Đổi ngày' });
  const dateInput = () =>
    screen.getByLabelText('Ngày giao kỳ tới', { selector: 'input' }) as HTMLInputElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-20T05:00:00.000Z') });
    mocks.getSuggestions.mockResolvedValue({ enabled: false, items: [] });
    mocks.getAddresses.mockResolvedValue([]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
    mocks.updateSubscription.mockResolvedValue({});
  });
  afterEach(() => vi.useRealTimers());

  it('cùng hàng với "Bỏ qua kỳ này" và "Đặt kỳ này ngay"', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    renderPanel();
    const row = await screen.findByTestId('subscription-cycle-actions');
    expect(
      within(row)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Bỏ qua kỳ này', 'Đặt kỳ này ngay', 'Đổi ngày']);
  });

  it('gói tạm dừng: hàng kỳ tới ẩn nên không có "Đổi ngày"', async () => {
    mocks.getSubscriptions.mockResolvedValue([{ ...FOOD, status: 'PAUSED' as const }]);
    renderPanel();
    await screen.findByText('Giỏ rau tươi');
    expect(screen.queryByRole('button', { name: 'Đổi ngày' })).toBeNull();
  });

  it('chạm "Đổi ngày": sheet Sửa mở với ô chọn ngày đã mở sẵn', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    renderPanel();
    await screen.findByText('Giao T4, 28/10');
    fireEvent.click(rescheduleBtn());
    await screen.findByLabelText('Ngày giao kỳ tới', { selector: 'input' });
    expect(screen.getByRole('button', { name: 'Chọn ngày' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('nút "Sửa" mở sheet không có ô ngày', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    renderPanel();
    await screen.findByText('Giao T4, 28/10');
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }));
    await screen.findByRole('button', { name: 'Lưu thay đổi' });
    expect(screen.queryByLabelText('Ngày giao kỳ tới', { selector: 'input' })).toBeNull();
  });

  it('gói đối tác: chọn ngày giao rồi lưu gửi nextDeliveryDate, không có nextRunDate', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD]);
    renderPanel();
    await screen.findByText('Giao T4, 28/10');
    fireEvent.click(rescheduleBtn());
    await screen.findByLabelText('Ngày giao kỳ tới', { selector: 'input' });
    fireEvent.change(dateInput(), { target: { value: '2026-12-24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() =>
      expect(mocks.updateSubscription).toHaveBeenCalledWith('f1', {
        nextDeliveryDate: '2026-12-24',
        expectedNextRunAt: FOOD.nextRunAt,
      }),
    );
    expect(mocks.updateSubscription.mock.calls[0]![1]).not.toHaveProperty('nextRunDate');
  });

  it('gói Tubu: chọn ngày rồi lưu gửi nextRunDate như cũ, không có nextDeliveryDate', async () => {
    mocks.getSubscriptions.mockResolvedValue([TUBU]);
    renderPanel();
    await screen.findByText('Lần kế: 15/10/2026');
    fireEvent.click(rescheduleBtn());
    await screen.findByLabelText('Ngày giao kỳ tới', { selector: 'input' });
    fireEvent.change(dateInput(), { target: { value: '2026-12-24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(1));
    const [id, body] = mocks.updateSubscription.mock.calls[0]!;
    expect(id).toBe('t1');
    expect(body).toHaveProperty('nextRunDate', '2026-12-24');
    expect(body).not.toHaveProperty('nextDeliveryDate');
  });
});

describe('SubscriptionsPanel: gợi ý định kỳ chỉ xét gói hàng Tubu', () => {
  const SUGGESTION = {
    variationId: 'v-giat',
    productName: 'Nước giặt Tubu',
    variationName: 'Can 3,8L',
    slug: 'nuoc-giat',
    thumbnail: null,
    unitPrice: 189000,
    intervalWeeks: 8,
    lastDeliveredAt: '2026-11-01T00:00:00.000Z',
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAddresses.mockResolvedValue([]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
    mocks.getSuggestions.mockResolvedValue({ enabled: true, items: [SUGGESTION] });
  });
  afterEach(() => mocks.getSuggestions.mockResolvedValue({ enabled: false, items: [] }));

  it('chỉ có gói Thực phẩm/Hoa đang chạy: vẫn hiện gợi ý hàng Tubu', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD, FLOWER]);
    renderPanel();
    expect(await screen.findByTestId('subscription-suggestion')).toBeInTheDocument();
  });

  it('có gói Tubu đang chạy cạnh gói đối tác: không hiện gợi ý, không hỏi máy chủ', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD, TUBU]);
    renderPanel();
    await screen.findByText('Nước xả vải Tubu');
    expect(mocks.getSuggestions).not.toHaveBeenCalled();
    expect(screen.queryByTestId('subscription-suggestion')).toBeNull();
  });

  it('gói Tubu đã huỷ, còn gói đối tác chạy: hiện gợi ý', async () => {
    mocks.getSubscriptions.mockResolvedValue([FOOD, { ...TUBU, status: 'CANCELLED' as const }]);
    renderPanel();
    expect(await screen.findByTestId('subscription-suggestion')).toBeInTheDocument();
  });
});
