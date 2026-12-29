import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  openSnackbar: vi.fn(),
  updateSubscription: vi.fn(),
  getAddresses: vi.fn(),
  getWallet: vi.fn(),
  onClose: vi.fn(),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/subscriptions-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  updateSubscription: mocks.updateSubscription,
}));
vi.mock('../services/shop-api', () => ({
  getAddresses: mocks.getAddresses,
  getPublicConfig: vi.fn().mockResolvedValue({
    subscribeDiscountPct: 0.12,
    subscribePrograms: {
      food: { pct: 0.05, weeks: [1, 2, 4] },
      flower: { pct: 0.08, weeks: [1, 2] },
    },
  }),
}));
vi.mock('../services/account-api', () => ({ getWallet: mocks.getWallet }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import { getPublicConfig } from '../services/shop-api';
import { SubscriptionEditSheet, subscriptionPatch } from './subscription-edit-sheet';

const BASE = {
  quantity: 1,
  status: 'ACTIVE' as const,
  addressId: 'a1',
  paymentMethod: 'COD' as const,
  lastOrderId: 'o1',
  lastOrderAt: '2026-10-20T03:00:00.000Z',
  thumbnail: null,
  slug: 'x',
  unitPrice: 80000,
  effectiveDiscountPct: 0.05,
  variationName: 'Hộp',
};
// nextRunAt là 0h VN ngày LÊN đơn (27/10); ngày giao là 28/10.
const FOOD = {
  ...BASE,
  id: 's2',
  productName: 'Giỏ rau tươi',
  intervalWeeks: 1,
  nextRunAt: '2026-10-26T17:00:00.000Z',
  program: 'food' as const,
  nextDeliveryDate: '2026-10-28',
};
const FLOWER = {
  ...BASE,
  id: 's3',
  productName: 'Bó hoa hồng',
  intervalWeeks: 1,
  nextRunAt: '2026-10-26T17:00:00.000Z',
  program: 'flower' as const,
  nextDeliveryDate: '2026-10-28',
  deliverySlot: '10:00-12:00',
  cardMessage: 'Chúc mẹ',
};
const ADDR = {
  id: 'a1',
  recipient: 'Lan',
  phone: '0900000000',
  province: 'HCM',
  district: 'Q.1',
  ward: 'P.1',
  street: '1 Lê Lợi',
  isDefault: true,
};

function renderSheet(sub: typeof FOOD | typeof FLOWER) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <SubscriptionEditSheet sub={sub} onClose={mocks.onClose} />
    </QueryClientProvider>,
  );
}
const save = () => screen.getByRole('button', { name: 'Lưu thay đổi' });

describe('SubscriptionEditSheet: gói đối tác', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-20T05:00:00.000Z') });
    mocks.getAddresses.mockResolvedValue([ADDR]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 300000 });
    mocks.updateSubscription.mockResolvedValue({});
  });
  afterEach(() => vi.useRealTimers());

  it('Thực phẩm: nhịp theo chương trình (nhãn "Mỗi tuần"), chỉ hiện cách trả đang dùng, không khung giờ', async () => {
    renderSheet(FOOD);
    const group = await screen.findByRole('group', { name: 'Chu kỳ giao' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Mỗi tuần', '2 tuần/lần', 'Mỗi tháng']);
    expect(within(group).getByRole('button', { name: 'Mỗi tuần' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Thanh toán khi nhận hàng (COD)')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Thanh toán mỗi kỳ' })).toBeNull();
    expect(screen.queryByText(/Ví Tubu|Chuyển khoản/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Khung giờ giao' })).toBeNull();
  });

  it('nhịp lấy từ chương trình đang mở: Hoa chỉ còn Mỗi tuần và 2 tuần/lần', async () => {
    renderSheet(FLOWER);
    const group = await screen.findByRole('group', { name: 'Chu kỳ giao' });
    await waitFor(() =>
      expect(
        within(group)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Mỗi tuần', '2 tuần/lần']),
    );
  });

  it('đổi nhịp: không tự đoán ngày giao mới (máy chủ tính), PATCH chỉ có intervalWeeks', async () => {
    renderSheet(FOOD);
    fireEvent.click(await screen.findByRole('button', { name: '2 tuần/lần' }));
    expect(screen.queryByText(/Lần giao kế tiếp/)).toBeNull();
    fireEvent.click(save());
    await waitFor(() =>
      expect(mocks.updateSubscription).toHaveBeenCalledWith('s2', { intervalWeeks: 2 }),
    );
  });

  it('"+7 ngày" tính từ NGÀY GIAO: giao 04/11 thì body có nextDeliveryDate 04/11 kèm expectedNextRunAt, không có nextRunDate', async () => {
    renderSheet(FOOD);
    const steps = await screen.findByTestId('subscription-reschedule');
    fireEvent.click(within(steps).getByRole('button', { name: '+7 ngày' }));
    expect(screen.getByText('Kỳ tới giao ngày 04/11/2026')).toBeInTheDocument();
    fireEvent.click(save());
    await waitFor(() =>
      expect(mocks.updateSubscription).toHaveBeenCalledWith('s2', {
        nextDeliveryDate: '2026-11-04',
        expectedNextRunAt: FOOD.nextRunAt,
      }),
    );
    expect(mocks.updateSubscription.mock.calls[0]![1]).not.toHaveProperty('nextRunDate');
  });

  it('khu có ngày nghỉ: nút +7 ngày rơi vào ngày nghỉ bị khoá; ngày nghỉ chọn tay báo nghỉ giao và không lưu được', async () => {
    vi.mocked(getPublicConfig).mockResolvedValueOnce({ zoneDaysOff: { food: { dates: ['2026-11-04'], weekdays: [] } } } as never);
    renderSheet(FOOD);
    const steps = await screen.findByTestId('subscription-reschedule');
    await waitFor(() => expect(within(steps).getByRole('button', { name: '+7 ngày' })).toBeDisabled());
    expect(within(steps).getByRole('button', { name: '+14 ngày' })).toBeEnabled();
    fireEvent.click(within(steps).getByRole('button', { name: 'Chọn ngày' }));
    const input = screen.getByLabelText('Ngày giao kỳ tới', { selector: 'input' });
    fireEvent.change(input, { target: { value: '2026-11-04' } });
    expect(screen.getByText('Ngày 04/11 nghỉ giao. Bạn chọn ngày khác nhé.')).toBeInTheDocument();
    expect(save()).toBeDisabled();
    fireEvent.change(input, { target: { value: '2026-11-05' } });
    expect(save()).toBeEnabled();
  });

  it('chọn ngày giao: ô ngày nhận từ ngày kia (hôm nay + 2); giao 24/12 gửi nextDeliveryDate 24/12', async () => {
    renderSheet(FOOD);
    const steps = await screen.findByTestId('subscription-reschedule');
    fireEvent.click(within(steps).getByRole('button', { name: 'Chọn ngày' }));
    const input = screen.getByLabelText('Ngày giao kỳ tới', {
      selector: 'input',
    }) as HTMLInputElement;
    expect(input.min).toBe('2026-10-22');
    expect(input.max).toBe('2027-01-18');
    fireEvent.change(input, { target: { value: '2026-12-24' } });
    expect(screen.getByText('Kỳ tới giao ngày 24/12/2026')).toBeInTheDocument();
    fireEvent.click(save());
    await waitFor(() =>
      expect(mocks.updateSubscription).toHaveBeenCalledWith('s2', {
        nextDeliveryDate: '2026-12-24',
        expectedNextRunAt: FOOD.nextRunAt,
      }),
    );
    expect(mocks.updateSubscription.mock.calls[0]![1]).not.toHaveProperty('nextRunDate');
  });

  it('Hoa: khung giờ và lời chúc có sẵn; không đổi gì thì nút lưu khoá', async () => {
    renderSheet(FLOWER);
    const slots = await screen.findByRole('group', { name: 'Khung giờ giao' });
    expect(within(slots).getByRole('button', { name: '10:00 – 12:00' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByLabelText('Lời chúc in thiệp (không bắt buộc)')).toHaveValue('Chúc mẹ');
    expect(save()).toBeDisabled();
  });

  it('Hoa: đổi khung giờ và xoá lời chúc → PATCH deliverySlot và cardMessage null', async () => {
    renderSheet(FLOWER);
    fireEvent.click(await screen.findByRole('button', { name: '14:00 – 16:00' }));
    fireEvent.change(screen.getByLabelText('Lời chúc in thiệp (không bắt buộc)'), {
      target: { value: '  ' },
    });
    fireEvent.click(save());
    await waitFor(() =>
      expect(mocks.updateSubscription).toHaveBeenCalledWith('s3', {
        deliverySlot: '14:00-16:00',
        cardMessage: null,
      }),
    );
  });

  it('subscriptionPatch: khung giờ và lời chúc chỉ vào PATCH khi khác gói hiện tại', () => {
    const next = { quantity: 1, addressId: 'a1', paymentMethod: 'COD' as const, intervalWeeks: 1 };
    expect(
      subscriptionPatch(FLOWER, { ...next, deliverySlot: '10:00-12:00', cardMessage: 'Chúc mẹ' }),
    ).toEqual({});
    expect(
      subscriptionPatch(FLOWER, { ...next, deliverySlot: '', cardMessage: 'Chúc mẹ  ' }),
    ).toEqual({});
    expect(
      subscriptionPatch(FLOWER, { ...next, deliverySlot: '08:00-10:00', cardMessage: 'Chúc bà' }),
    ).toEqual({ deliverySlot: '08:00-10:00', cardMessage: 'Chúc bà' });
    expect(subscriptionPatch(FLOWER, { ...next, cardMessage: '' })).toEqual({ cardMessage: null });
    expect(subscriptionPatch(FLOWER, next)).toEqual({});
  });

  it('subscriptionPatch: gói đối tác gửi nextDeliveryDate chỉ khi từ hôm nay + 2 tới + 90 ngày; hàng Tubu vẫn gửi nextRunDate (từ ngày mai)', () => {
    const now = new Date('2026-10-20T05:00:00.000Z');
    const next = { quantity: 1, addressId: 'a1', paymentMethod: 'COD' as const, intervalWeeks: 1 };
    const withSub = { ...FOOD, nextRunAt: FOOD.nextRunAt };
    expect(subscriptionPatch(withSub, { ...next, nextDeliveryDate: '2026-10-22' }, now)).toEqual({
      nextDeliveryDate: '2026-10-22',
      expectedNextRunAt: FOOD.nextRunAt,
    });
    expect(subscriptionPatch(withSub, { ...next, nextDeliveryDate: '2026-10-21' }, now)).toEqual(
      {},
    );
    expect(subscriptionPatch(withSub, { ...next, nextDeliveryDate: '2027-01-18' }, now)).toEqual({
      nextDeliveryDate: '2027-01-18',
      expectedNextRunAt: FOOD.nextRunAt,
    });
    expect(subscriptionPatch(withSub, { ...next, nextDeliveryDate: '2027-01-19' }, now)).toEqual(
      {},
    );
    expect(subscriptionPatch(withSub, { ...next, nextDeliveryDate: 'mai' }, now)).toEqual({});
    expect(subscriptionPatch(withSub, { ...next, nextRunDate: '2026-10-21' }, now)).toEqual({
      nextRunDate: '2026-10-21',
      expectedNextRunAt: FOOD.nextRunAt,
    });
  });
});
