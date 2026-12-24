import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { SubscribeProgram, SubscribeProgramOffer } from '@tubutree/app-core/api/subscriptions';

const mocks = vi.hoisted(() => ({
  openSnackbar: vi.fn(),
  getAddresses: vi.fn(),
  getWallet: vi.fn(),
  createSubscription: vi.fn(),
  getProgramWelcome: vi.fn(),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigate: () => vi.fn(),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/shop-api', () => ({
  getAddresses: mocks.getAddresses,
  getPublicConfig: vi.fn().mockResolvedValue({ subscribeDiscountPct: 0.12 }),
}));
vi.mock('../services/account-api', () => ({ getWallet: mocks.getWallet }));
vi.mock('../services/subscriptions-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createSubscription: mocks.createSubscription,
  getProgramWelcome: mocks.getProgramWelcome,
}));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import { getPublicConfig } from '../services/shop-api';
import { SubscribeSheet } from './subscribe-sheet';

const ADDR = {
  id: 'a1',
  recipient: 'Lan',
  phone: '0900000000',
  province: 'HCM',
  district: 'Q.1',
  ward: 'P.1',
  street: '1 Lê Lợi',
  provinceCode: '79',
  districtCode: '760',
  wardCode: '1',
  isDefault: true,
};
const CREATED = { id: 's1', firstOrder: null };

const food: SubscribeProgramOffer & { program: SubscribeProgram } = {
  program: 'food',
  pct: 0.05,
  weeks: [1, 2],
};
const flower: SubscribeProgramOffer & { program: SubscribeProgram } = {
  program: 'flower',
  pct: 0.08,
  weeks: [1, 2, 4],
};

function renderSheet(
  offer: (SubscribeProgramOffer & { program: SubscribeProgram }) | null,
  money?: {
    unitPrice: number;
    shipping: { shippingFee: number | null; freeShipFrom: number | null } | null;
  },
) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <SubscribeSheet
        visible
        onClose={vi.fn()}
        variationId="v1"
        quantity={2}
        offer={offer}
        unitPrice={money?.unitPrice}
        shipping={money?.shipping}
      />
    </QueryClientProvider>,
  );
}
const ready = () =>
  waitFor(() =>
    expect(screen.getByRole('radio', { name: /1 Lê Lợi/ })).toHaveAttribute('aria-checked', 'true'),
  );
const createCta = () => screen.getByRole('button', { name: 'Bắt đầu đặt định kỳ' });

describe('SubscribeSheet: gói đối tác (Thực phẩm, Hoa)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-10T03:00:00Z'));
    mocks.getAddresses.mockResolvedValue([ADDR]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 300000 });
    mocks.createSubscription.mockResolvedValue(CREATED);
    mocks.getProgramWelcome.mockResolvedValue({ food: true, flower: true });
  });
  afterEach(() => vi.useRealTimers());

  it('Thực phẩm: tiêu đề theo % chương trình, chip nhịp chỉ theo tuần chủ mở, chỉ COD và Ví, không khung giờ hay lời chúc', async () => {
    renderSheet(food);
    await ready();
    // Chủ chốt 18/12: đơn đầu nguyên giá, giảm từ đơn 2; tiêu đề không hứa giảm ngay.
    expect(screen.getByText('Đặt định kỳ — giảm 5% từ đơn 2')).toBeInTheDocument();
    const weeks = within(screen.getByRole('group', { name: 'Chu kỳ giao' })).getAllByRole('button');
    expect(weeks.map((b) => b.textContent)).toEqual(['Mỗi tuần', '2 tuần/lần']);
    expect(weeks[0]).toHaveAttribute('aria-pressed', 'true');
    const pay = within(screen.getByRole('radiogroup', { name: 'Thanh toán mỗi kỳ' }));
    expect(pay.getAllByRole('radio').map((r) => r.textContent)).toEqual([
      expect.stringContaining('COD'),
      expect.stringContaining('Ví Tubu'),
    ]);
    expect(screen.queryByRole('group', { name: 'Khung giờ giao' })).toBeNull();
    expect(screen.queryByLabelText('Lời chúc in thiệp (không bắt buộc)')).toBeNull();
    // Không có giá (lối mở cũ) thì không đoán tiền.
    expect(screen.queryByTestId('subscribe-program-lines')).toBeNull();
  });

  it('có giá và phí gian hàng: hai dòng tiền đơn đầu (nguyên giá + phí giao, điểm tặng theo nhịp) và từ đơn 2 (đã giảm)', async () => {
    renderSheet(food, { unitPrice: 100_000, shipping: { shippingFee: 20_000, freeShipFrom: 300_000 } });
    await ready();
    const lines = screen.getByTestId('subscribe-program-lines');
    expect(lines.textContent).toContain('Đơn đầu: 200.000đ + 20.000đ phí giao');
    await waitFor(() => expect(lines.textContent).toContain('tặng 10.000 Điểm Xanh'));
    expect(lines.textContent).toContain('Từ đơn 2: 190.000');
    expect(lines.textContent).toContain('giảm 5%');
  });

  it('khách đã có đơn định kỳ ở gian hàng: phiếu không hứa điểm chào gói (máy chủ không tặng lại)', async () => {
    mocks.getProgramWelcome.mockResolvedValue({ food: false, flower: true });
    renderSheet(food, { unitPrice: 100_000, shipping: { shippingFee: 20_000, freeShipFrom: 300_000 } });
    await ready();
    await waitFor(() => expect(mocks.getProgramWelcome).toHaveBeenCalled());
    const lines = screen.getByTestId('subscribe-program-lines');
    expect(lines.textContent).toContain('Đơn đầu: 200.000');
    expect(lines.textContent).not.toContain('Điểm Xanh');
  });

  it('Thực phẩm: mặc định sớm nhất và nhịp đầu của chương trình (4 tuần mặc định không thuộc chương trình) → body không có startDate, không có trường hoa', async () => {
    renderSheet(food);
    await ready();
    expect(screen.getByRole('button', { name: 'Sớm nhất' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Giao sớm nhất có thể, thường là ngày mai.')).toBeInTheDocument();
    fireEvent.click(createCta());
    await waitFor(() =>
      expect(mocks.createSubscription).toHaveBeenCalledWith({
        variationId: 'v1',
        quantity: 2,
        intervalWeeks: 1,
        addressId: 'a1',
        paymentMethod: 'COD',
      }),
    );
  });

  it('Thực phẩm: chọn nhịp 2 tuần + ngày giao + Ví → gửi ngày giao kỳ đầu làm startDate', async () => {
    renderSheet(food);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '2 tuần/lần' }));
    fireEvent.click(screen.getByRole('button', { name: 'Chọn ngày' }));
    const date = screen.getByLabelText('Ngày giao') as HTMLInputElement;
    expect(date.min).toBe('2026-10-11');
    fireEvent.change(date, { target: { value: '2026-10-14' } });
    fireEvent.click(await screen.findByRole('radio', { name: /Ví Tubu/ }));
    fireEvent.click(createCta());
    await waitFor(() =>
      expect(mocks.createSubscription).toHaveBeenCalledWith({
        variationId: 'v1',
        quantity: 2,
        intervalWeeks: 2,
        addressId: 'a1',
        paymentMethod: 'WALLET',
        startDate: '2026-10-14',
      }),
    );
  });

  it('Hoa: chưa chọn khung giờ thì nút tạo khoá và không gửi gì', async () => {
    renderSheet(flower);
    await ready();
    expect(createCta()).toBeDisabled();
    fireEvent.click(createCta());
    expect(mocks.createSubscription).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'Khung giờ giao' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('group', { name: 'Khung giờ giao' })).getAllByRole('button'),
    ).toHaveLength(6);
  });

  it('Hoa: chọn khung giờ, không lời chúc → body có deliverySlot, không có cardMessage', async () => {
    renderSheet(flower);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '10:00 – 12:00' }));
    expect(createCta()).not.toBeDisabled();
    fireEvent.click(createCta());
    await waitFor(() =>
      expect(mocks.createSubscription).toHaveBeenCalledWith({
        variationId: 'v1',
        quantity: 2,
        intervalWeeks: 1,
        addressId: 'a1',
        paymentMethod: 'COD',
        deliverySlot: '10:00-12:00',
      }),
    );
  });

  it('Hoa: lời chúc được cắt khoảng trắng và gửi kèm khung giờ; ô giới hạn 200 ký tự', async () => {
    renderSheet(flower);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '08:00 – 10:00' }));
    const card = screen.getByLabelText('Lời chúc in thiệp (không bắt buộc)') as HTMLInputElement;
    expect(card.maxLength).toBe(200);
    fireEvent.change(card, { target: { value: '  Chúc mẹ khoẻ  ' } });
    fireEvent.click(createCta());
    await waitFor(() =>
      expect(mocks.createSubscription).toHaveBeenCalledWith({
        variationId: 'v1',
        quantity: 2,
        intervalWeeks: 1,
        addressId: 'a1',
        paymentMethod: 'COD',
        deliverySlot: '08:00-10:00',
        cardMessage: 'Chúc mẹ khoẻ',
      }),
    );
  });

  it('U1: gói chương trình hiện tiền hàng + phí giao theo phí gian hàng, kèm câu gộp đơn', async () => {
    renderSheet(food, { unitPrice: 35000, shipping: { shippingFee: 30000, freeShipFrom: 300000 } });
    await ready();
    // 2 × 35.000đ = 70.000đ; từ đơn 2 giảm 5% = 66.500đ; chưa tới ngưỡng 300.000đ nên tính phí giao 30.000đ.
    await waitFor(() =>
      expect(
        screen.getByText('Đơn đầu: 70.000đ + 30.000đ phí giao · tặng 3.500 Điểm Xanh'),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText('Từ đơn 2: 66.500đ + 30.000đ phí giao, giảm 5%')).toBeInTheDocument();
    expect(screen.getByText(/gộp một đơn, chỉ tính phí giao một lần/)).toBeInTheDocument();
  });

  it('U1: tiền hàng trước giảm đạt ngưỡng của gian hàng → miễn phí giao; hoa nói thêm khung giờ, lời chúc', async () => {
    renderSheet(flower, {
      unitPrice: 150000,
      shipping: { shippingFee: 30000, freeShipFrom: 300000 },
    });
    await ready();
    expect(screen.getByText('Từ đơn 2: 276.000đ, miễn phí giao, giảm 8%')).toBeInTheDocument();
    expect(screen.getByText(/khung giờ, lời chúc/)).toBeInTheDocument();
  });

  it('U1: thiếu phí giao gian hàng hay thiếu giá thì không hiện dòng tiền (không đoán số)', async () => {
    renderSheet(food, { unitPrice: 35000, shipping: null });
    await ready();
    expect(screen.queryByTestId('subscribe-program-lines')).toBeNull();
  });

  it('khu có ngày nghỉ: nói ngày giao sớm nhất thật, ô ngày bắt đầu từ ngày đó, chọn ngày nghỉ thì không tạo được gói', async () => {
    // 10:00 thứ Bảy 10/10/2026; Chủ nhật 11/10 nghỉ.
    vi.mocked(getPublicConfig).mockResolvedValueOnce({ zoneDaysOff: { food: { dates: [], weekdays: [0] } } } as never);
    renderSheet(food);
    await ready();
    expect(await screen.findByText('Giao sớm nhất ngày 12/10.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chọn ngày' }));
    const input = document.querySelector('input[type="date"]') as HTMLInputElement;
    expect(input.min).toBe('2026-10-12');
    fireEvent.change(input, { target: { value: '2026-10-18' } });
    expect(screen.getByText('Ngày 18/10 nghỉ giao. Bạn chọn ngày khác nhé.')).toBeInTheDocument();
    expect(createCta()).toBeDisabled();
    fireEvent.change(input, { target: { value: '2026-10-19' } });
    expect(createCta()).toBeEnabled();
  });

  it('hàng Tubu (không có offer): giữ nhịp 4/6/8/10, 3 cách trả, không khung giờ, body như cũ', async () => {
    renderSheet(null);
    await ready();
    expect(
      within(screen.getByRole('group', { name: 'Chu kỳ giao' }))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['4 tuần', '6 tuần', '8 tuần', '10 tuần']);
    expect(
      within(screen.getByRole('radiogroup', { name: 'Thanh toán mỗi kỳ' })).getAllByRole('radio'),
    ).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Giao ngay' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Khung giờ giao' })).toBeNull();
    fireEvent.click(createCta());
    await waitFor(() =>
      expect(mocks.createSubscription).toHaveBeenCalledWith({
        variationId: 'v1',
        quantity: 2,
        intervalWeeks: 4,
        addressId: 'a1',
        paymentMethod: 'COD',
      }),
    );
  });
});
