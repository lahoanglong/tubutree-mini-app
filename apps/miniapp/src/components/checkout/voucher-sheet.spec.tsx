import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished, type MockInstance } from 'vitest';
import type * as ZmpUi from 'zmp-ui';
import type * as VoucherPickerModule from '@tubutree/app-core/commerce/voucher-picker';

const mocks = vi.hoisted(() => ({
  getCoupons: vi.fn(),
  getCouponPreviews: vi.fn(),
  applyCoupon: vi.fn(),
  removeCoupon: vi.fn(),
  openSnackbar: vi.fn(),
  hideRows: { on: false },
}));
vi.mock('@tubutree/app-core/commerce/voucher-picker', async (importOriginal) => {
  const actual = await importOriginal<typeof VoucherPickerModule>();
  return { ...actual, pickerRows: ((...args: Parameters<typeof actual.pickerRows>) => (mocks.hideRows.on ? [] : actual.pickerRows(...args))) as typeof actual.pickerRows };
});
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof ZmpUi>()),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../../services/account-api', () => ({ getCoupons: mocks.getCoupons }));
vi.mock('../../services/shop-api', () => ({
  applyCoupon: mocks.applyCoupon,
  removeCoupon: mocks.removeCoupon,
  getCouponPreviews: mocks.getCouponPreviews,
}));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

import { fillCopy } from '@tubutree/app-core/shop-copy';
import { expiryText } from '@tubutree/app-core/commerce/voucher';
import { serverNow, syncServerClock } from '../../utils/server-clock';
import { VoucherSheet } from './voucher-sheet';
import { COUPON_CHANGE_KEY } from './use-coupon-hint';
import { HttpError } from '../../services/http';
import { LOCK_REFRESH_WAIT_MS } from '../../utils/settle-within';

// Hạn tính từ giờ chạy: hạn cố định 01/01/2027 07:00 (giờ VN) thành "Còn n ngày" từ 29/12/2026 và "Hết hạn" sau mốc đó, cả tấm đỏ.
const END_AT = new Date(Date.now() + 40 * 86_400_000).toISOString();
const EXPIRY_TEXT = /^(Dùng đến \d{2}\/\d{2}|Hạn \d{2}\/\d{2}\/\d{2})$/;
const COUPONS = [
  { code: 'GIAM10', type: 'PERCENT', value: 10, minOrder: null, maxDiscount: 50_000, endAt: END_AT },
  { code: 'FREESHIP', type: 'FREESHIP', value: 20_000, minOrder: 500_000, maxDiscount: null, endAt: END_AT },
];

function renderSheet(
  currentCode?: string,
  extra: {
    onClose?: () => void;
    onCouponApplied?: () => void;
    subtotal?: number;
    shippingFee?: number;
    previewParams?: { addressId?: string; itemIds?: string[] };
    busy?: boolean;
  } = {},
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <VoucherSheet visible onClose={extra.onClose ?? (() => {})} onCouponApplied={extra.onCouponApplied} currentCode={currentCode} subtotal={extra.subtotal ?? 100_000} shippingFee={extra.shippingFee} previewParams={extra.previewParams} busy={extra.busy} />
    </QueryClientProvider>,
  );
}

const px = (v: string) => Number.parseFloat(v);
// Nút đóng của BottomSheet (IconButton) khai báo vùng chạm bằng min-width/min-height.
const declared = (el: HTMLElement, axis: 'w' | 'h') => Math.max(px(axis === 'w' ? el.style.width : el.style.height) || 0, px(axis === 'w' ? el.style.minWidth : el.style.minHeight) || 0);

describe('VoucherSheet — vùng chạm >= 44px (C-021)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('nút đóng (x) vuông tối thiểu 44x44', async () => {
    mocks.getCoupons.mockResolvedValue(COUPONS);
    renderSheet();
    const close = await screen.findByRole('button', { name: 'Đóng' });
    expect(declared(close, 'w')).toBeGreaterThanOrEqual(44);
    expect(declared(close, 'h')).toBeGreaterThanOrEqual(44);
  });

  // Nút của VoucherTicket cao 36px nhưng có vùng chạm 44px bằng lớp `tubu-hit-44` (phần tử giả trải rộng).
  it('nút "Dùng" / "Chưa đủ" / "Bỏ chọn" / "Không áp dụng" có vùng chạm 44px', async () => {
    mocks.getCoupons.mockResolvedValue([...COUPONS, { ...COUPONS[0], code: 'KHAC' }, { ...COUPONS[1], code: 'SHIP0', minOrder: null }]);
    renderSheet('GIAM10', { shippingFee: 0 });
    const used = await screen.findByRole('button', { name: /^Bỏ chọn mã/ });
    const notEnough = await screen.findByRole('button', { name: /^Chưa đủ điều kiện dùng mã/ });
    const use = await screen.findByRole('button', { name: /^Dùng mã/ });
    const blocked = await screen.findByRole('button', { name: /^Không áp dụng mã/ });
    for (const b of [used, notEnough, use, blocked]) expect(b.className).toContain('tubu-hit-44');
  });

  it('tải mã lỗi → "Thử lại" cao tối thiểu 44px', async () => {
    mocks.getCoupons.mockRejectedValue(new Error('Mạng lỗi'));
    renderSheet();
    const retry = await screen.findByRole('button', { name: 'Thử lại' });
    expect(px(retry.style.minHeight)).toBeGreaterThanOrEqual(44);
  });
});

describe('VoucherSheet — hành vi (C-076 di cư DS v2: giữ nguyên hành vi)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCoupons.mockResolvedValue(COUPONS);
    mocks.applyCoupon.mockResolvedValue({ couponCode: 'GIAM10' });
    mocks.removeCoupon.mockResolvedValue({ couponCode: null });
  });

  it('tiêu đề h2, ghi chú 1 mã/đơn, ô nhập có tên truy cập, mô tả từng loại mã và điều kiện đơn tối thiểu', async () => {
    // Chữ hạn đổi theo ngày giờ VN: ghim để lần vẽ và mong đợi cùng một ngày. Chỉ ghim ở ca này vì tấm trượt đo thời gian trôi bằng Date.now.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-18T12:00:00+07:00'));
    onTestFinished(() => void vi.useRealTimers());
    renderSheet();
    expect(await screen.findByRole('heading', { level: 2, name: 'Chọn mã giảm giá' })).toBeInTheDocument();
    expect(screen.getByText(fillCopy('coupon.oneCodeHint'))).toBeInTheDocument();
    expect(screen.getByText('Mỗi đơn dùng 1 mã')).toBeInTheDocument();
    expect(screen.getByLabelText('Nhập mã giảm giá khác')).toBeInTheDocument();
    expect(await screen.findByText('Giảm 10%, tối đa 50k')).toBeInTheDocument();
    expect(screen.getByText('Miễn phí giao hàng')).toBeInTheDocument();
    expect(screen.queryByText(/Miễn phí giao hàng \(tối đa/)).toBeNull();
    expect(screen.getByText(/^Đơn từ 500k/)).toBeInTheDocument();
    expect(screen.getByText('Mua thêm 400k để dùng')).toBeInTheDocument();
    expect(screen.getAllByText(expiryText(Date.parse(END_AT), serverNow()))).toHaveLength(2);
    // Hạn 40 ngày nữa: từ 22/11 rơi sang năm sau thì chữ là "Hạn dd/mm/yy" (expiryText), còn lại "Dùng đến dd/mm".
    expect(expiryText(Date.parse(END_AT), serverNow())).toMatch(EXPIRY_TEXT);
  });

  it('hạn dùng không còn chữ "HSD"; mã không có hạn hoặc hạn hỏng không hiện dòng hạn, không "—" hay Invalid Date', async () => {
    mocks.getCoupons.mockResolvedValue([
      { ...COUPONS[0], code: 'KHONGHAN', endAt: null },
      { ...COUPONS[0], code: 'HANHONG', endAt: 'không phải ngày' },
      COUPONS[0],
    ]);
    const { container } = renderSheet();
    expect(await screen.findAllByRole('button', { name: /^Dùng mã/ })).toHaveLength(3);
    expect(screen.getAllByText(EXPIRY_TEXT)).toHaveLength(1);
    expect(container.ownerDocument.body.textContent).not.toMatch(/HSD|Không thời hạn|Invalid Date|—/);
  });

  it('thứ tự: mã dùng được trước (giảm nhiều trước), rồi chưa đủ (thiếu ít trước), rồi không áp dụng', async () => {
    mocks.getCoupons.mockResolvedValue([
      { ...COUPONS[1], code: 'XA', minOrder: 900_000 },
      { ...COUPONS[1], code: 'GAN', minOrder: 150_000 },
      { ...COUPONS[0], code: 'NHO', type: 'AMOUNT', value: 5_000, maxDiscount: null },
      { ...COUPONS[0], code: 'LON', type: 'AMOUNT', value: 30_000, maxDiscount: null },
    ]);
    renderSheet();
    await screen.findAllByRole('button', { name: /mã LON$/ });
    const order = screen.getAllByRole('button', { name: / mã [A-Z]+$/ }).map((b) => b.getAttribute('aria-label')!.split(' ').pop());
    expect(order).toEqual(['LON', 'NHO', 'GAN', 'XA']);
  });

  it('đơn tối thiểu 0: không ghi "Đơn tối thiểu 0đ"; câu "Đơn tối thiểu … để dùng mã này." của máy chủ không lặp dòng điều kiện', async () => {
    mocks.getCoupons.mockResolvedValue([{ ...COUPONS[0], code: 'ZERO', minOrder: 0 }, { ...COUPONS[0], code: 'MIN199', minOrder: 199_000 }]);
    mocks.getCouponPreviews.mockResolvedValue([
      { code: 'ZERO', eligible: true, discount: 1_000 },
      { code: 'MIN199', eligible: false, discount: 0, reason: 'Đơn tối thiểu 199.000đ để dùng mã này.' },
    ]);
    renderSheet(undefined, { previewParams: { addressId: 'a1' }, subtotal: 150_000 });
    // Có xem trước: chỉ câu của máy chủ, một lần (dòng điều kiện "Đơn từ 199k" bị bỏ), không tự đếm "Mua thêm".
    expect(await screen.findAllByText('Đơn tối thiểu 199.000đ để dùng mã này.')).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/Đơn từ 199k|Mua thêm|(^|[^\d.])0đ/);
    expect(document.body.textContent).not.toContain('Đơn tối thiểu 0');
  });

  it('mã tự cấp hiện tên thân thiện, không lộ mã thô kèm id khách; bấm vẫn áp đúng mã', async () => {
    const raw = 'MILESTONE1000000-2026-10-CMV9MLSLB009KFKRUMVZQLRA7';
    mocks.getCoupons.mockResolvedValue([{ ...COUPONS[0], code: raw }]);
    renderSheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Dùng mã Quà mốc chi tiêu 1 triệu' }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith(raw));
    expect(document.body.textContent).not.toContain('CMV9MLSLB009');
  });

  it('không phần tử nào trong tấm bị làm mờ cả thẻ (opacity < 1), kể cả mã chưa đủ và không áp dụng', async () => {
    mocks.getCoupons.mockResolvedValue([...COUPONS, { ...COUPONS[1], code: 'SHIP0', minOrder: null }]);
    renderSheet(undefined, { shippingFee: 0 });
    await screen.findByRole('button', { name: /^Không áp dụng mã/ });
    const dimmed = Array.from(document.body.querySelectorAll<HTMLElement>('*')).filter((el) => el.style.opacity !== '' && Number(el.style.opacity) < 1);
    expect(dimmed).toEqual([]);
  });

  it('chạm "Dùng mã" → áp dụng đúng mã, báo thành công, báo cho trang và đóng sheet', async () => {
    const onClose = vi.fn();
    const onCouponApplied = vi.fn();
    renderSheet(undefined, { onClose, onCouponApplied });
    fireEvent.click(await screen.findByRole('button', { name: /^Dùng mã/  }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith('GIAM10'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onCouponApplied).toHaveBeenCalledTimes(1);
    expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã áp dụng mã GIAM10', type: 'success' }));
  });

  it('W28: mã được giữ vì thiếu đơn tối thiểu kèm couponShortfall: lời báo cảnh báo nói luôn cần mua thêm bao nhiêu', async () => {
    const notice = 'Mã chưa được áp dụng cho đơn này: Đơn tối thiểu 200.000đ để dùng mã này.';
    mocks.applyCoupon.mockResolvedValue({ couponCode: 'GIAM10', discount: 0, freeship: false, couponNotice: notice, couponShortfall: 110_000 });
    renderSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^Dùng mã/  }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith('GIAM10'));
    await waitFor(() =>
      expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: `${notice} Mua thêm 110.000đ để áp mã GIAM10.`, type: 'warning' })),
    );
  });

  it('mã được giữ nhưng giỏ giảm 0đ kèm lời báo (combo kéo dưới đơn tối thiểu): hiện lời báo dạng cảnh báo, không báo "đã áp dụng"', async () => {
    const notice = 'Mã chưa được áp dụng cho đơn này (phần giảm combo không được tính vào điều kiện của mã): Đơn tối thiểu 95.000đ để dùng mã này.';
    mocks.applyCoupon.mockResolvedValue({ couponCode: 'GIAM10', discount: 0, freeship: false, couponNotice: notice });
    renderSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^Dùng mã/  }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith('GIAM10'));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: notice, type: 'warning' })));
    expect(mocks.openSnackbar).not.toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã áp dụng mã GIAM10' }));
  });

  it('mã chưa đủ điều kiện: nút "Chưa đủ" bị khoá, bấm không gọi API', async () => {
    renderSheet();
    const notEnough = await screen.findByRole('button', { name: /^Chưa đủ điều kiện dùng mã/ });
    expect(notEnough).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(notEnough);
    expect(mocks.applyCoupon).not.toHaveBeenCalled();
  });

  it('trang đang tự áp/gỡ mã (busy) → khoá nút Dùng mã và ô nhập, bấm không gọi API', async () => {
    renderSheet(undefined, { busy: true });
    const use = await screen.findByRole('button', { name: /^Dùng mã/ });
    expect(use).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(use);
    expect(mocks.applyCoupon).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Nhập mã giảm giá khác'), { target: { value: 'abc' } });
    expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeDisabled();
  });

  it('nhãn ô nhập mã dùng bậc field-label (12px/1,33/500), không còn bậc nhãn chip 600', async () => {
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/ });
    const label = screen.getByText('Nhập mã giảm giá khác', { selector: 'p' });
    expect(label.style.fontSize).toBe('var(--type-field-label-size)');
    expect(label.style.fontWeight).toBe('var(--type-field-label-weight)');
  });

  it('nhập mã tay: bỏ khoảng trắng + IN HOA; ô trống thì nút "Áp dụng" khoá; Enter cũng áp dụng', async () => {
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/  });
    const apply = screen.getByRole('button', { name: 'Áp dụng' });
    expect(apply).toBeDisabled();
    const input = screen.getByLabelText('Nhập mã giảm giá khác');
    fireEvent.change(input, { target: { value: '  welcome ' } });
    expect(apply).toBeEnabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith('WELCOME'));
  });

  describe('Enter ở ô nhập mã', () => {
    const settle = () => new Promise<void>((r) => setTimeout(r, 30));
    const openInput = async (value = 'abc') => {
      renderSheet();
      await screen.findByRole('button', { name: /^Dùng mã/ });
      const input = screen.getByLabelText('Nhập mã giảm giá khác');
      fireEvent.change(input, { target: { value } });
      return input;
    };

    it('bộ gõ tiếng Việt đang chốt chữ (isComposing) thì Enter KHÔNG áp mã dở', async () => {
      const input = await openInput();
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      await settle();
      expect(mocks.applyCoupon).not.toHaveBeenCalled();
    });

    it('Safari báo keyCode 229 khi chốt chữ: Enter KHÔNG áp mã dở', async () => {
      const input = await openInput();
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
      await settle();
      expect(mocks.applyCoupon).not.toHaveBeenCalled();
    });

    it('ô trống hoặc chỉ có dấu cách, và phím khác Enter: không áp mã', async () => {
      const input = await openInput('   ');
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.change(input, { target: { value: 'abc' } });
      fireEvent.keyDown(input, { key: 'Tab' });
      fireEvent.keyDown(input, { key: 'a' });
      await settle();
      expect(mocks.applyCoupon).not.toHaveBeenCalled();
    });

    it('giữ phím Enter (repeat): chỉ lần nhấn đầu áp mã, các lần lặp không gửi thêm', async () => {
      mocks.applyCoupon.mockRejectedValue(new Error('Mã không hợp lệ'));
      const input = await openInput('SAI');
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledTimes(1));
      await settle();
      for (let i = 0; i < 4; i++) fireEvent.keyDown(input, { key: 'Enter', repeat: true });
      await settle();
      expect(mocks.applyCoupon).toHaveBeenCalledTimes(1);
    });

    it('đang áp mã (chưa trả lời): Enter lần hai không gửi trùng', async () => {
      mocks.applyCoupon.mockReturnValue(new Promise(() => {}));
      const input = await openInput();
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledTimes(1));
      fireEvent.keyDown(input, { key: 'Enter' });
      await settle();
      expect(mocks.applyCoupon).toHaveBeenCalledTimes(1);
    });
  });

  it('mã đang dùng: nhãn "Đang dùng" và "Bỏ dùng" gỡ mã, báo trang nhưng KHÔNG đóng sheet', async () => {
    const onClose = vi.fn();
    const onCouponApplied = vi.fn();
    renderSheet('giam10', { onClose, onCouponApplied });
    expect(await screen.findByText('Đang dùng')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Bỏ chọn mã/  }));
    await waitFor(() => expect(mocks.removeCoupon).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onCouponApplied).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã bỏ mã giảm giá' }));
  });

  it('mã đang dùng mà ví (cache cũ) báo đã hết hạn theo đồng hồ máy: vẫn còn nút "Bỏ chọn" để gỡ', async () => {
    mocks.getCoupons.mockResolvedValue([{ ...COUPONS[0], endAt: new Date(Date.now() - 60_000).toISOString() }]);
    renderSheet('giam10');
    fireEvent.click(await screen.findByRole('button', { name: /^Bỏ chọn mã/ }));
    await waitFor(() => expect(mocks.removeCoupon).toHaveBeenCalledTimes(1));
  });

  it('hạn tính theo giờ máy chủ: điện thoại chạy nhanh hơn nhưng máy chủ nói mã còn hạn thì vẫn có nút "Dùng"', async () => {
    // Điện thoại nhanh 1 ngày so với máy chủ: mã hết hạn "hôm qua" theo điện thoại, còn nửa ngày theo máy chủ.
    const device = Date.now();
    syncServerClock(new Date(device - 86_400_000).toISOString());
    try {
      mocks.getCoupons.mockResolvedValue([{ ...COUPONS[0], endAt: new Date(device - 43_200_000).toISOString() }]);
      renderSheet();
      expect(await screen.findByRole('button', { name: /^Dùng mã/ })).toBeInTheDocument();
    } finally {
      syncServerClock(new Date().toISOString());
    }
  });

  it('áp dụng đang chạy: nút của chính mã đó hiện trạng thái đang tải, nút khác bị khoá', async () => {
    mocks.getCoupons.mockResolvedValue([COUPONS[0], { ...COUPONS[0], code: 'KHAC' }]);
    mocks.applyCoupon.mockReturnValue(new Promise(() => {}));
    renderSheet();
    const buttons = await screen.findAllByRole('button', { name: /^Dùng mã/  });
    fireEvent.click(buttons[0]!);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Dùng mã/  })[0]).toHaveAttribute('aria-busy', 'true'));
    expect(screen.getAllByRole('button', { name: /^Dùng mã/  })[1]).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getAllByRole('button', { name: /^Dùng mã/  })[1]).not.toHaveAttribute('aria-busy');
  });

  it('áp dụng mã trong danh sách: nút "Áp dụng" của ô nhập tay bị khoá, không quay spinner', async () => {
    mocks.getCoupons.mockResolvedValue([COUPONS[0]]);
    mocks.applyCoupon.mockReturnValue(new Promise(() => {}));
    renderSheet();
    fireEvent.change(await screen.findByLabelText('Nhập mã giảm giá khác'), { target: { value: 'abc' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Dùng mã/  }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Dùng mã/  })).toHaveAttribute('aria-busy', 'true'));
    const manual = screen.getByRole('button', { name: 'Áp dụng' });
    expect(manual).toBeDisabled();
    expect(manual).not.toHaveAttribute('aria-busy');
  });

  it('áp dụng mã nhập tay: nút "Áp dụng" quay spinner, nút "Dùng mã" trong danh sách bị khoá', async () => {
    mocks.getCoupons.mockResolvedValue([COUPONS[0]]);
    mocks.applyCoupon.mockReturnValue(new Promise(() => {}));
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/  });
    fireEvent.change(screen.getByLabelText('Nhập mã giảm giá khác'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Áp dụng' })).toHaveAttribute('aria-busy', 'true'));
    expect(screen.getByRole('button', { name: /^Dùng mã/  })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /^Dùng mã/  })).not.toHaveAttribute('aria-busy');
  });

  it('không có mã nào → trạng thái trống hướng dẫn nhập tay', async () => {
    mocks.getCoupons.mockResolvedValue([]);
    renderSheet();
    expect(await screen.findByText('Bạn chưa có mã giảm giá trong ví')).toBeInTheDocument();
    expect(screen.getByText('Nhập mã giảm giá ở trên để áp dụng.')).toBeInTheDocument();
  });

  it('W49A: ví có mã nhưng danh sách dựng ra rỗng → trạng thái trống, không dựng danh sách rỗng', async () => {
    mocks.hideRows.on = true;
    try {
      mocks.getCoupons.mockResolvedValue(COUPONS);
      renderSheet();
      expect(await screen.findByText('Bạn chưa có mã giảm giá trong ví')).toBeInTheDocument();
      expect(screen.queryByRole('list')).toBeNull();
    } finally {
      mocks.hideRows.on = false;
    }
  });

  it('tải lỗi → hiện lý do và "Thử lại" tải lại được', async () => {
    mocks.getCoupons.mockRejectedValueOnce(new Error('Mạng lỗi')).mockResolvedValue(COUPONS);
    renderSheet();
    expect(await screen.findByText(/Chưa tải được danh sách mã giảm giá/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('GIAM10')).toBeInTheDocument();
  });

  it('nút đóng gọi onClose', async () => {
    const onClose = vi.fn();
    renderSheet(undefined, { onClose });
    fireEvent.click(await screen.findByRole('button', { name: 'Đóng' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('VoucherSheet — mã chỉ áp cho sản phẩm cụ thể (R2-BUYERMINI-3)', () => {
  beforeEach(() => vi.clearAllMocks());

  const scoped = { code: 'GBUY-CHIA', type: 'AMOUNT', value: 17_250, minOrder: null, maxDiscount: null, endAt: END_AT, products: [{ id: 'p-chia', name: 'Hạt chia Úc' }] };
  const renderWith = (productIds: string[]) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <VoucherSheet visible onClose={() => {}} subtotal={300_000} productIds={productIds} />
      </QueryClientProvider>,
    );
  };

  it('giỏ không có sản phẩm của mã: ghi rõ mã chỉ áp cho sản phẩm nào và không cho bấm dùng', async () => {
    mocks.getCoupons.mockResolvedValue([scoped]);
    renderWith(['p-dau-goi']);
    expect(await screen.findByText('Chỉ áp cho Hạt chia Úc')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Không áp dụng mã/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('giỏ có sản phẩm của mã: dùng được như thường', async () => {
    mocks.getCoupons.mockResolvedValue([scoped]);
    renderWith(['p-chia']);
    expect(await screen.findByRole('button', { name: /^Dùng mã/ })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByText(/Chỉ áp cho Hạt chia Úc/)).toBeInTheDocument();
  });
});

describe('VoucherSheet: mã freeship khi phí ship đã 0 (R6-BUYER-12)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('không tự tính "Giảm X cho đơn này": API tính trên hàng không flash, sau combo và theo phạm vi sản phẩm của mã', async () => {
    mocks.getCoupons.mockResolvedValue(COUPONS);
    renderSheet(undefined, { subtotal: 438_000 });
    await screen.findByText('Giảm 10%, tối đa 50k');
    expect(screen.queryByText(/cho đơn này/)).toBeNull();
  });

  it('phí ship đã 0: mã freeship bị khoá, ghi lý do', async () => {
    mocks.getCoupons.mockResolvedValue([{ ...COUPONS[1], minOrder: null }]);
    renderSheet(undefined, { shippingFee: 0 });
    expect(await screen.findByText('Đơn này đã miễn phí giao hàng')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Không áp dụng mã/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('phí ship còn hoặc chưa biết: mã freeship dùng bình thường', async () => {
    mocks.getCoupons.mockResolvedValue([{ ...COUPONS[1], minOrder: null }]);
    renderSheet(undefined, { shippingFee: 30_000 });
    expect(await screen.findByRole('button', { name: /^Dùng mã/ })).not.toHaveAttribute('aria-disabled');
    cleanup();
    renderSheet();
    expect(await screen.findByRole('button', { name: /^Dùng mã/ })).not.toHaveAttribute('aria-disabled');
  });
});

describe('VoucherSheet: mức giảm thật của từng mã từ máy chủ (/checkout/coupon-previews)', () => {
  const PERCENT = COUPONS[0];
  const FS = { ...COUPONS[1], minOrder: null };
  const SCOPED = { ...PERCENT, code: 'MUACHUNG', type: 'AMOUNT', value: 20_000, maxDiscount: null, products: [{ id: 'p-x', name: 'Chậu gốm' }] };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCoupons.mockResolvedValue([PERCENT, FS, SCOPED]);
  });

  it('có số: ghi "Giảm X cho đơn này" (vẫn giữ "tối đa" của mã), freeship ghi phí ship miễn được, gửi đúng tham số báo giá', async () => {
    mocks.getCouponPreviews.mockResolvedValue([
      { code: 'GIAM10', eligible: true, discount: 43_800 },
      { code: 'FREESHIP', eligible: true, discount: 0, freeshipSaving: 19_000 },
      { code: 'MUACHUNG', eligible: true, discount: 12_000 },
    ]);
    renderSheet(undefined, { previewParams: { addressId: 'a1', itemIds: ['l1'] }, shippingFee: 19_000 });
    expect(await screen.findByText('Giảm 43.800đ cho đơn này')).toBeInTheDocument();
    expect(screen.getByText('Giảm 10%, tối đa 50k')).toBeInTheDocument();
    expect(screen.getByText('Miễn phí giao hàng 19.000đ cho đơn này')).toBeInTheDocument();
    expect(screen.getByText('Giảm 12.000đ cho đơn này')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Dùng mã/  })).toHaveLength(3);
    expect(mocks.getCouponPreviews).toHaveBeenCalledWith({ addressId: 'a1', itemIds: ['l1'] });
  });

  const HELD_NOTICE = 'Mã chưa được áp dụng cho đơn này (phần giảm combo không được tính vào điều kiện của mã): Đơn tối thiểu 95.000đ để dùng mã này.';

  it('mua một phần giỏ, xem trước nói mã dùng được nhưng giỏ (cả giỏ) giữ mã kèm lời báo: báo "Đã áp dụng", không hiện chữ "chưa được áp dụng"', async () => {
    mocks.getCouponPreviews.mockResolvedValue([{ code: 'GIAM10', eligible: true, discount: 10_000 }]);
    mocks.applyCoupon.mockResolvedValue({ couponCode: 'GIAM10', discount: 0, freeship: false, couponNotice: HELD_NOTICE });
    renderSheet(undefined, { previewParams: { itemIds: ['l1'] } });
    await screen.findByText('Giảm 10.000đ cho đơn này');
    fireEvent.click(screen.getByRole('button', { name: 'Dùng mã GIAM10' }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith('GIAM10'));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã áp dụng mã GIAM10', type: 'success' })));
    expect(mocks.openSnackbar).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'warning' }));
    expect(JSON.stringify(mocks.openSnackbar.mock.calls)).not.toContain('chưa được áp dụng');
  });

  it('xem trước nói mã không dùng được cho phần đang chọn (hoặc chưa có xem trước): lời báo của giỏ vẫn hiện dạng cảnh báo', async () => {
    mocks.getCouponPreviews.mockResolvedValue([{ code: 'GIAM10', eligible: false, discount: 0, reason: 'Đơn tối thiểu 95.000đ để dùng mã này.' }]);
    mocks.applyCoupon.mockResolvedValue({ couponCode: 'GIAM10', discount: 0, freeship: false, couponNotice: HELD_NOTICE });
    renderSheet(undefined, { previewParams: {} });
    await screen.findByText('Đơn tối thiểu 95.000đ để dùng mã này.');
    fireEvent.change(screen.getByLabelText('Nhập mã giảm giá khác'), { target: { value: 'giam10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith('GIAM10'));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: HELD_NOTICE, type: 'warning' })));
  });

  const FIRST_ORDER_REASON = 'Đơn đầu đã được miễn phí giao, mã FREESHIP được giữ cho đơn sau.';

  it('đơn đầu đã miễn phí giao: thẻ FREESHIP ghi lý do, khoá nút; mã gõ tay không báo "Đã áp dụng" mà nói đúng lý do như thanh toán (U1-B03)', async () => {
    mocks.getCouponPreviews.mockResolvedValue([
      { code: 'GIAM10', eligible: true, discount: 5_000 },
      { code: 'FREESHIP', eligible: false, reason: FIRST_ORDER_REASON, discount: 0 },
      { code: 'MUACHUNG', eligible: true, discount: 1_000 },
    ]);
    mocks.applyCoupon.mockResolvedValue({ couponCode: 'FREESHIP', discount: 0, freeship: true, couponNotice: null });
    renderSheet(undefined, { previewParams: {} });
    expect(await screen.findByText(FIRST_ORDER_REASON)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Không áp dụng mã FREESHIP$/ })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.change(screen.getByLabelText('Nhập mã giảm giá khác'), { target: { value: 'freeship' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith('FREESHIP'));
    await waitFor(() =>
      expect(mocks.openSnackbar).toHaveBeenCalledWith(
        expect.objectContaining({ text: `Mã chưa được áp dụng cho đơn này: ${FIRST_ORDER_REASON}`, type: 'warning' }),
      ),
    );
    expect(mocks.openSnackbar).not.toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã áp dụng mã FREESHIP' }));
  });

  const THRESHOLD_REASON = 'Đơn từ 199.000đ đã được miễn phí giao, mã FREESHIP được giữ cho đơn sau.';

  it('đơn đạt ngưỡng miễn phí giao: thẻ FREESHIP ghi lý do, mã gõ tay báo cảnh báo đúng câu của máy chủ, không báo "Đã áp dụng" (U1-B03 sau Q12)', async () => {
    mocks.getCouponPreviews.mockResolvedValue([
      { code: 'GIAM10', eligible: true, discount: 5_000 },
      { code: 'FREESHIP', eligible: false, reason: THRESHOLD_REASON, discount: 0 },
    ]);
    mocks.applyCoupon.mockResolvedValue({ couponCode: 'FREESHIP', discount: 0, freeship: true, couponNotice: null });
    renderSheet(undefined, { previewParams: {} });
    expect(await screen.findByText(THRESHOLD_REASON)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Nhập mã giảm giá khác'), { target: { value: 'freeship' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledWith('FREESHIP'));
    await waitFor(() =>
      expect(mocks.openSnackbar).toHaveBeenCalledWith(
        expect.objectContaining({ text: `Mã chưa được áp dụng cho đơn này: ${THRESHOLD_REASON}`, type: 'warning' }),
      ),
    );
    expect(mocks.openSnackbar).not.toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã áp dụng mã FREESHIP' }));
  });

  it('freeship không miễn được đồng nào (hoặc trang giỏ chưa có phí giao): không ghi số tiền', async () => {
    mocks.getCouponPreviews.mockResolvedValue([
      { code: 'GIAM10', eligible: true, discount: 5_000 },
      { code: 'FREESHIP', eligible: true, discount: 0 },
      { code: 'MUACHUNG', eligible: true, discount: 1_000 },
    ]);
    renderSheet(undefined, { previewParams: {} });
    await screen.findByText('Giảm 5.000đ cho đơn này');
    expect(screen.queryByText(/Miễn phí giao hàng .*cho đơn này/)).toBeNull();
  });

  it('mã không dùng được: hiện lý do của máy chủ và khoá nút, kể cả khi phép đoán phía máy nói đủ điều kiện', async () => {
    const reason = 'Đơn tối thiểu 150.000đ để dùng mã này.';
    mocks.getCouponPreviews.mockResolvedValue([
      { code: 'GIAM10', eligible: false, reason, discount: 0 },
      { code: 'FREESHIP', eligible: true, discount: 0, freeshipSaving: 19_000 },
      { code: 'MUACHUNG', eligible: true, discount: 1_000 },
    ]);
    renderSheet(undefined, { previewParams: { addressId: 'a1' }, subtotal: 900_000 });
    expect(await screen.findByText(reason)).toBeInTheDocument();
    const blocked = screen.getByRole('button', { name: /^Chưa đủ điều kiện dùng mã GIAM10$/ });
    expect(blocked).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(blocked);
    expect(mocks.applyCoupon).not.toHaveBeenCalled();
    expect(screen.getByText('Giảm 1.000đ cho đơn này')).toBeInTheDocument();
  });

  it('máy chủ chặn vì lý do khác dù giỏ dưới đơn tối thiểu: giữ lý do máy chủ, nhãn "Không áp dụng", không bảo mua thêm', async () => {
    const reason = 'Mã chỉ dành cho khách đặt đơn đầu tiên.';
    mocks.getCoupons.mockResolvedValue([{ ...COUPONS[0], code: 'WELCOME', minOrder: 200_000 }]);
    mocks.getCouponPreviews.mockResolvedValue([{ code: 'WELCOME', eligible: false, reason, discount: 0 }]);
    renderSheet(undefined, { previewParams: { addressId: 'a1' }, subtotal: 120_000 });
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Không áp dụng mã WELCOME$/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText(/Mua thêm/)).toBeNull();
  });

  it('API cũ / lỗi: giữ cách hiện cũ (không có số, phép đoán phía máy vẫn chạy)', async () => {
    mocks.getCouponPreviews.mockRejectedValue(new Error('404'));
    renderSheet(undefined, { previewParams: { addressId: 'a1' }, shippingFee: 0 });
    expect(await screen.findByText('Đơn này đã miễn phí giao hàng')).toBeInTheDocument();
    await waitFor(() => expect(mocks.getCouponPreviews).toHaveBeenCalled());
    expect(screen.queryByText(/cho đơn này/)).toBeNull();
    expect(screen.getByText(/Chỉ áp cho Chậu gốm/)).toBeInTheDocument();
  });

  it('đang tải số: thẻ hiện như cũ, chưa có số; không truyền tham số thì không gọi API', async () => {
    mocks.getCouponPreviews.mockReturnValue(new Promise(() => {}));
    renderSheet(undefined, { previewParams: { addressId: 'a1' } });
    expect(await screen.findByText('Giảm 10%, tối đa 50k')).toBeInTheDocument();
    expect(screen.queryByText(/cho đơn này/)).toBeNull();
    cleanup();
    mocks.getCouponPreviews.mockClear();
    renderSheet();
    await screen.findByText('Giảm 10%, tối đa 50k');
    expect(mocks.getCouponPreviews).not.toHaveBeenCalled();
  });
});

describe('VoucherSheet: số xem trước cũ không được tin khi giỏ đổi', () => {
  const MIN = { ...COUPONS[0], code: 'MIN150', minOrder: 150_000 };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCoupons.mockResolvedValue([MIN]);
  });

  function sheet(subtotal: number, previewKey: string) {
    return (
      <VoucherSheet visible onClose={() => {}} subtotal={subtotal} previewParams={{ addressId: 'a1' }} previewKey={previewKey} />
    );
  }

  it('đổi số lượng: hỏi lại máy chủ; trong lúc chờ không hiện số cũ, dưới đơn tối thiểu thì nút khoá', async () => {
    mocks.getCouponPreviews.mockResolvedValueOnce([{ code: 'MIN150', eligible: true, discount: 20_000 }]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(<QueryClientProvider client={qc}>{sheet(200_000, 'l1:4:200000')}</QueryClientProvider>);
    expect(await screen.findByText('Giảm 20.000đ cho đơn này')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Dùng mã/ })).not.toHaveAttribute('aria-disabled');

    mocks.getCouponPreviews.mockReturnValueOnce(new Promise(() => {}));
    r.rerender(<QueryClientProvider client={qc}>{sheet(100_000, 'l1:2:100000')}</QueryClientProvider>);
    expect(screen.queryByText('Giảm 20.000đ cho đơn này')).toBeNull();
    expect(screen.getByRole('button', { name: /^Chưa đủ điều kiện dùng mã/ })).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(mocks.getCouponPreviews).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: /^Chưa đủ điều kiện dùng mã/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('giỏ đổi liên tục: chỉ hỏi một lần sau khi đứng yên', async () => {
    mocks.getCouponPreviews.mockResolvedValue([{ code: 'MIN150', eligible: true, discount: 20_000 }]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(<QueryClientProvider client={qc}>{sheet(200_000, 'k0')}</QueryClientProvider>);
    await screen.findByText('Giảm 20.000đ cho đơn này');
    for (const k of ['k1', 'k2', 'k3']) r.rerender(<QueryClientProvider client={qc}>{sheet(200_000, k)}</QueryClientProvider>);
    await waitFor(() => expect(mocks.getCouponPreviews).toHaveBeenCalledTimes(2));
    await new Promise((res) => setTimeout(res, 400));
    expect(mocks.getCouponPreviews).toHaveBeenCalledTimes(2);
  });
});

describe('VoucherSheet — lời báo lỗi áp/gỡ mã ngay dưới ô nhập (W26, khớp web CouponBox)', () => {
  const WRONG = 'Mã giảm giá không tồn tại hoặc đã hết hạn.';
  const rejection = (message: string) => Object.assign(new Error(message), { isHttpError: true, response: { status: 400, data: { message } } });
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCoupons.mockResolvedValue(COUPONS);
    mocks.applyCoupon.mockRejectedValue(rejection(WRONG));
    mocks.removeCoupon.mockResolvedValue({ couponCode: null });
    // jsdom không có scrollIntoView; đây là describe cuối file và mỗi file có môi trường riêng nên không cần trả lại.
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  const input = () => screen.getByLabelText('Nhập mã giảm giá khác');
  const typeAndApply = (value: string) => {
    fireEvent.change(input(), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
  };
  const errorToasts = () => mocks.openSnackbar.mock.calls.filter(([arg]) => (arg as { type?: string }).type === 'error');

  it('mã tay sai: lời máy chủ hiện trong role="alert" ngay dưới ô nhập, không còn toast lỗi', async () => {
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/ });
    typeAndApply('SAI');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(WRONG);
    expect(alert.parentElement).toContainElement(input());
    expect(errorToasts()).toHaveLength(0);
  });

  it('sửa mã: lời báo cũ biến mất ngay, không chờ lần áp sau', async () => {
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/ });
    typeAndApply('SAI');
    await screen.findByRole('alert');
    fireEvent.change(input(), { target: { value: 'SAI2' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('đóng rồi mở lại tấm: lời báo cũ không còn', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const tree = (visible: boolean) => (
      <QueryClientProvider client={qc}>
        <VoucherSheet visible={visible} onClose={() => {}} subtotal={100_000} />
      </QueryClientProvider>
    );
    const r = render(tree(true));
    await screen.findByRole('button', { name: /^Dùng mã/ });
    typeAndApply('SAI');
    await screen.findByRole('alert');
    r.rerender(tree(false));
    r.rerender(tree(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lỗi từ nút "Dùng mã" ở danh sách phía dưới: lời báo hiện ở đầu tấm và được kéo vào tầm nhìn', async () => {
    renderSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^Dùng mã/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(WRONG);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('gỡ mã lỗi: cũng báo trong role="alert" thay vì toast', async () => {
    mocks.removeCoupon.mockRejectedValue(rejection('Không gỡ được mã lúc này, thử lại sau.'));
    renderSheet('giam10');
    fireEvent.click(await screen.findByRole('button', { name: /^Bỏ chọn mã/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không gỡ được mã lúc này, thử lại sau.');
    expect(errorToasts()).toHaveLength(0);
  });

  it('gỡ mã thành công xoá lời báo cũ và tấm vẫn mở', async () => {
    const onClose = vi.fn();
    renderSheet('giam10', { onClose });
    await screen.findByRole('button', { name: /^Bỏ chọn mã/ });
    typeAndApply('SAI');
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: /^Bỏ chọn mã/ }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(mocks.removeCoupon).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lỗi không phải của máy chủ: câu chung bằng tiếng Việt, không lộ chữ kỹ thuật', async () => {
    mocks.applyCoupon.mockRejectedValue(new TypeError('Failed to fetch'));
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/ });
    typeAndApply('SAI');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/Failed to fetch|TypeError/);
    expect(alert.textContent?.trim().length).toBeGreaterThan(0);
  });

  it.each([[500], [429]])('lỗi %i không kèm lời máy chủ: câu chung bằng tiếng Việt, không lộ chữ kỹ thuật', async (status) => {
    mocks.applyCoupon.mockRejectedValue(Object.assign(new Error(`Request failed with status code ${status}`), { isHttpError: true, response: { status } }));
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/ });
    typeAndApply('SAI');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/status code|Request failed|Throttler|Error/);
    expect(alert.textContent?.trim().length).toBeGreaterThan(0);
  });

  it('lỗi lặp lại cùng một câu: lời báo được dựng lại và cuộn tới lần nữa, không im lặng', async () => {
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/ });
    typeAndApply('SAI');
    await screen.findByRole('alert');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('alert')).toHaveTextContent(WRONG);
  });

  // Lệnh mới xoá lời báo cũ lúc bắt đầu (onMutate), nhưng lỗi về nhanh thì lần xoá và lỗi mới rơi vào cùng một lần vẽ: chữ không đổi,
  // lời báo giữ nguyên nút DOM nên trình đọc màn hình không đọc lại và tấm không cuộn lại tới nó. `act` gộp hai cập nhật đó vào một lần vẽ.
  const retryInOneRender = async (press: () => void) => {
    await act(async () => {
      press();
      for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  it('chọn mã ở danh sách bị từ chối hai lần liền, lỗi về trong cùng một lần vẽ: lời báo là nút DOM mới và được kéo vào tầm nhìn lần nữa (W35)', async () => {
    renderSheet();
    const use = await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    fireEvent.click(use);
    const first = await screen.findByRole('alert');
    expect(first).toHaveTextContent(WRONG);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));

    await retryInOneRender(() => fireEvent.click(screen.getByRole('button', { name: /^Dùng mã GIAM10/ })));
    expect(mocks.applyCoupon).toHaveBeenCalledTimes(2);
    const second = screen.getByRole('alert');
    expect(second).toHaveTextContent(WRONG);
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView.mock.instances[1]).toBe(second);
  });

  it('mã tay sai hai lần, lỗi về trong cùng một lần vẽ: lời báo dưới ô nhập dựng lại và cuộn tới lần nữa (W35)', async () => {
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã/ });
    typeAndApply('SAI');
    const first = await screen.findByRole('alert');
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));

    await retryInOneRender(() => fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' })));
    const second = screen.getByRole('alert');
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView.mock.instances[1]).toBe(second);
  });

  it('khách đóng tấm khi lệnh áp mã còn chạy: lỗi về muộn vẫn tới khách bằng toast, không bị nuốt', async () => {
    let rejectApply: (e: unknown) => void = () => {};
    mocks.applyCoupon.mockReturnValue(new Promise((_, reject) => { rejectApply = reject; }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const tree = (visible: boolean) => (
      <QueryClientProvider client={qc}>
        <VoucherSheet visible={visible} onClose={() => {}} subtotal={100_000} />
      </QueryClientProvider>
    );
    const r = render(tree(true));
    await screen.findByRole('button', { name: /^Dùng mã/ });
    typeAndApply('SAI');
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledTimes(1));
    r.rerender(tree(false));
    rejectApply(rejection(WRONG));
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    expect(errorToasts()[0]![0]).toEqual(expect.objectContaining({ text: WRONG, type: 'error' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('VoucherSheet: khoá chạm đúp áp và gỡ mã, mỗi lần chỉ một lệnh đổi mã (W71A)', () => {
  const CART = { couponCode: 'GIAM10', discount: 5_000, couponNotice: null };
  const KHAC = { ...COUPONS[0], code: 'KHAC' };
  const pending = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const input = () => screen.getByLabelText('Nhập mã giảm giá khác');

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCoupons.mockResolvedValue([COUPONS[0], KHAC]);
    mocks.removeCoupon.mockResolvedValue({ couponCode: null });
  });

  it('chạm đúp "Áp dụng" mã gõ tay trong cùng một khung hình: chỉ áp một lần', async () => {
    const apply = pending<typeof CART>();
    mocks.applyCoupon.mockReturnValue(apply.promise);
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    fireEvent.change(input(), { target: { value: 'abc' } });
    const button = screen.getByRole('button', { name: 'Áp dụng' });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(mocks.applyCoupon).toHaveBeenCalledTimes(1);
    expect(mocks.applyCoupon).toHaveBeenCalledWith('ABC');
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'));
    await act(async () => apply.resolve(CART));
  });

  it('Enter hai lần liền (không phải giữ phím) trong cùng một khung hình: chỉ áp một lần', async () => {
    const apply = pending<typeof CART>();
    mocks.applyCoupon.mockReturnValue(apply.promise);
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    fireEvent.change(input(), { target: { value: 'abc' } });
    await act(async () => {
      fireEvent.keyDown(input(), { key: 'Enter' });
      fireEvent.keyDown(input(), { key: 'Enter' });
    });
    expect(mocks.applyCoupon).toHaveBeenCalledTimes(1);
    await act(async () => apply.resolve(CART));
  });

  it('chạm "Dùng mã" của hai mã khác nhau liền nhau: chỉ mã chạm trước được áp, mã sau bị bỏ', async () => {
    const apply = pending<typeof CART>();
    mocks.applyCoupon.mockReturnValue(apply.promise);
    renderSheet();
    const first = await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    const second = await screen.findByRole('button', { name: /^Dùng mã KHAC/ });
    await act(async () => {
      fireEvent.click(first);
      fireEvent.click(second);
    });
    expect(mocks.applyCoupon).toHaveBeenCalledTimes(1);
    expect(mocks.applyCoupon).toHaveBeenCalledWith('GIAM10');
    await act(async () => apply.resolve(CART));
  });

  it('chạm "Dùng mã" rồi "Bỏ chọn" liền nhau: gỡ không chen vào lệnh áp đang chạy', async () => {
    const apply = pending<typeof CART>();
    mocks.applyCoupon.mockReturnValue(apply.promise);
    renderSheet('GIAM10');
    const remove = await screen.findByRole('button', { name: /^Bỏ chọn mã GIAM10/ });
    const use = await screen.findByRole('button', { name: /^Dùng mã KHAC/ });
    await act(async () => {
      fireEvent.click(use);
      fireEvent.click(remove);
    });
    expect(mocks.applyCoupon).toHaveBeenCalledTimes(1);
    expect(mocks.removeCoupon).not.toHaveBeenCalled();
    await act(async () => apply.resolve(CART));
  });

  it('chạm đúp "Bỏ chọn": chỉ gỡ một lần', async () => {
    const remove = pending<{ couponCode: null }>();
    mocks.removeCoupon.mockReturnValue(remove.promise);
    renderSheet('GIAM10');
    const button = await screen.findByRole('button', { name: /^Bỏ chọn mã GIAM10/ });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(mocks.removeCoupon).toHaveBeenCalledTimes(1);
    await act(async () => remove.resolve({ couponCode: null }));
  });

  it('chạm "Bỏ chọn" rồi "Dùng mã" liền nhau: áp không chen vào lệnh gỡ đang chạy', async () => {
    const remove = pending<{ couponCode: null }>();
    mocks.removeCoupon.mockReturnValue(remove.promise);
    renderSheet('GIAM10');
    const removeBtn = await screen.findByRole('button', { name: /^Bỏ chọn mã GIAM10/ });
    const use = await screen.findByRole('button', { name: /^Dùng mã KHAC/ });
    await act(async () => {
      fireEvent.click(removeBtn);
      fireEvent.click(use);
    });
    expect(mocks.removeCoupon).toHaveBeenCalledTimes(1);
    expect(mocks.applyCoupon).not.toHaveBeenCalled();
    await act(async () => remove.resolve({ couponCode: null }));
  });

  it('lệnh áp bị từ chối thì nhả khoá: áp lại được ngay', async () => {
    mocks.applyCoupon.mockRejectedValueOnce(new Error('mạng')).mockResolvedValue(CART);
    renderSheet();
    await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    fireEvent.change(input(), { target: { value: 'abc' } });
    const button = screen.getByRole('button', { name: 'Áp dụng' });
    await act(async () => fireEvent.click(button));
    await screen.findByRole('alert');
    await act(async () => fireEvent.click(button));
    expect(mocks.applyCoupon).toHaveBeenCalledTimes(2);
  });

  it('lệnh áp thành công thì nhả khoá: chạm mã khác sau đó vẫn áp được', async () => {
    mocks.applyCoupon.mockResolvedValue(CART);
    renderSheet();
    const first = await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    await act(async () => fireEvent.click(first));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Dùng mã KHAC/ })).not.toHaveAttribute('aria-disabled', 'true'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Dùng mã KHAC/ })));
    expect(mocks.applyCoupon).toHaveBeenCalledTimes(2);
    expect(mocks.applyCoupon).toHaveBeenLastCalledWith('KHAC');
  });

  it('lệnh gỡ xong thì nhả khoá: áp mã sau đó chạy được', async () => {
    mocks.applyCoupon.mockResolvedValue(CART);
    renderSheet('GIAM10');
    const remove = await screen.findByRole('button', { name: /^Bỏ chọn mã GIAM10/ });
    await act(async () => fireEvent.click(remove));
    await waitFor(() => expect(mocks.removeCoupon).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Dùng mã KHAC/ })).not.toHaveAttribute('aria-disabled', 'true'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Dùng mã KHAC/ })));
    expect(mocks.applyCoupon).toHaveBeenCalledTimes(1);
  });
});

describe('VoucherSheet: "Thử lại" tải danh sách mã khoá chạm đúp (W81A)', () => {
  const pending = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };

  // Lần tải lại ở nền hỏng khi ví đã có dữ liệu: react-query giữ dữ liệu cũ và `refetch` thứ hai sẽ huỷ rồi gọi lại API, nên chỉ cú chạm đầu được đi.
  it('lần tải lại lỗi khi ví đã có mã: chạm đúp "Thử lại" trong cùng một khung hình chỉ gọi API thêm một lần', async () => {
    vi.clearAllMocks();
    mocks.getCoupons.mockResolvedValueOnce(COUPONS);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <VoucherSheet visible onClose={() => {}} subtotal={100_000} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('GIAM10')).toBeInTheDocument();
    mocks.getCoupons.mockRejectedValueOnce(new Error('Mạng lỗi'));
    await act(async () => {
      await qc.refetchQueries({ queryKey: ['coupons'] });
    });
    const retry = await screen.findByRole('button', { name: 'Thử lại' });
    expect(mocks.getCoupons).toHaveBeenCalledTimes(2);

    const next = pending<typeof COUPONS>();
    mocks.getCoupons.mockReturnValueOnce(next.promise);
    await act(async () => {
      fireEvent.click(retry);
      fireEvent.click(retry);
    });
    expect(mocks.getCoupons).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thử lại' })).toHaveAttribute('aria-busy', 'true'));
    await act(async () => next.resolve(COUPONS));
    expect(await screen.findByText('GIAM10')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull();
  });
});

describe('VoucherSheet: lệnh áp và gỡ mã chạy dưới khoá đổi mã để trang thanh toán khoá nút Đặt hàng (W92A)', () => {
  const pending = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };
  const renderWithClient = (currentCode?: string) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <VoucherSheet visible onClose={() => {}} currentCode={currentCode} subtotal={100_000} />
      </QueryClientProvider>,
    );
    return qc;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCoupons.mockResolvedValue(COUPONS);
  });

  it('đang áp mã: có đúng một lệnh dưới khoá đổi mã, xong thì hết', async () => {
    const apply = pending<{ couponCode: string }>();
    mocks.applyCoupon.mockReturnValue(apply.promise);
    const qc = renderWithClient();
    expect(qc.isMutating({ mutationKey: COUPON_CHANGE_KEY })).toBe(0);
    fireEvent.click(await screen.findByRole('button', { name: /^Dùng mã GIAM10/ }));
    await waitFor(() => expect(qc.isMutating({ mutationKey: COUPON_CHANGE_KEY })).toBe(1));
    await act(async () => apply.resolve({ couponCode: 'GIAM10' }));
    await waitFor(() => expect(qc.isMutating({ mutationKey: COUPON_CHANGE_KEY })).toBe(0));
  });

  it('đang gỡ mã: có đúng một lệnh dưới khoá đổi mã, xong thì hết', async () => {
    const remove = pending<{ couponCode: null }>();
    mocks.removeCoupon.mockReturnValue(remove.promise);
    const qc = renderWithClient('GIAM10');
    fireEvent.click(await screen.findByRole('button', { name: /^Bỏ chọn mã GIAM10/ }));
    await waitFor(() => expect(qc.isMutating({ mutationKey: COUPON_CHANGE_KEY })).toBe(1));
    await act(async () => remove.resolve({ couponCode: null }));
    await waitFor(() => expect(qc.isMutating({ mutationKey: COUPON_CHANGE_KEY })).toBe(0));
  });

  it('nút "Áp dụng" ở hàng mã của giỏ còn đang gửi: "Dùng" trong tấm chưa gửi lệnh thứ hai, xong thì gửi được', async () => {
    mocks.applyCoupon.mockResolvedValue({ couponCode: 'GIAM10' });
    const fromCart = pending<void>();
    const qc = renderWithClient();
    const button = await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    let sent: Promise<void> = Promise.resolve();
    act(() => {
      sent = qc.getMutationCache().build(qc, { mutationKey: COUPON_CHANGE_KEY, mutationFn: () => fromCart.promise }).execute(undefined);
    });
    fireEvent.click(button);
    await act(async () => {});
    expect(mocks.applyCoupon).not.toHaveBeenCalled();
    await act(async () => {
      fromCart.resolve();
      await sent;
    });
    fireEvent.click(button);
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledTimes(1));
  });
});

// W113A: áp/gỡ mã bị máy chủ từ chối vì màn đã cũ (400/404/409) thì lời báo lỗi giữ nguyên, đọc lại ví mã, xem trước, giỏ, báo giá và giữ khoá tới khi dữ liệu về (tối đa LOCK_REFRESH_WAIT_MS). Mất mạng, quá hạn, 401, 5xx: nhả ngay, không đọc lại.
describe('VoucherSheet — máy chủ từ chối thì giữ khoá tới khi dữ liệu làm mới về (W113A)', () => {
  type Opened = { invalidate: MockInstance<QueryClient['invalidateQueries']>; button: () => HTMLElement };
  type Case = { name: string; write: ReturnType<typeof vi.fn>; succeed: unknown; current?: string; button: () => HTMLElement };
  const serverError = (message: string, status: number) => new HttpError(message, undefined, { status, data: { message }, headers: {} });
  const deferred = () => {
    let resolve!: (v?: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };
  const filters = (invalidate: Opened['invalidate']) => invalidate.mock.calls.map(([filter]) => filter);
  const RELOAD = [{ queryKey: ['coupon-previews'] }, { queryKey: ['coupons'] }, { queryKey: ['cart'] }, { queryKey: ['quote'] }];
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

  const CASES: Case[] = [
    { name: 'áp mã', write: mocks.applyCoupon, succeed: { couponCode: 'GIAM10' }, button: () => screen.getAllByRole('button', { name: /^Dùng mã/ })[0]! },
    { name: 'gỡ mã', write: mocks.removeCoupon, succeed: { couponCode: null }, current: 'GIAM10', button: () => screen.getByRole('button', { name: /^Bỏ chọn mã/ }) },
  ];
  const open = async (c: Case, refresh: () => Promise<unknown>): Promise<Opened> => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(qc, 'invalidateQueries').mockImplementation((() => refresh()) as never);
    render(
      <QueryClientProvider client={qc}>
        <VoucherSheet visible onClose={() => {}} currentCode={c.current} subtotal={100_000} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(c.button()).toBeInTheDocument());
    return { invalidate, button: c.button };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of [mocks.applyCoupon, mocks.removeCoupon]) fn.mockReset();
    mocks.getCoupons.mockResolvedValue(COUPONS);
    mocks.getCouponPreviews.mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe.each(CASES)('$name', (c) => {
    it.each([
      [400, 'Mã đã hết lượt dùng.'],
      [404, 'Không tìm thấy mã.'],
      [409, 'Giỏ vừa có thay đổi, bạn thử lại nhé.'],
    ])('bị từ chối %i: lời báo lỗi tại chỗ, đọc lại bốn khoá, giữ khoá tới khi dữ liệu về rồi mới nhả', async (status, message) => {
      c.write.mockRejectedValueOnce(serverError(message, status)).mockResolvedValue(c.succeed);
      const refresh = deferred();
      const { invalidate, button } = await open(c, () => refresh.promise);
      fireEvent.click(button());
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(filters(invalidate)).toEqual(RELOAD);
      await act(async () => {
        fireEvent.click(button());
        fireEvent.click(button());
      });
      expect(c.write).toHaveBeenCalledTimes(1);
      await act(async () => refresh.resolve());
      await settle();
      expect(screen.getAllByText(message)).toHaveLength(1);
      fireEvent.click(button());
      await waitFor(() => expect(c.write).toHaveBeenCalledTimes(2));
    });

    it.each([
      ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
      ['hết thời gian', new HttpError('timeout', 'ECONNABORTED')],
      ['máy chủ lỗi 503', serverError('Service Unavailable', 503)],
      ['hết phiên 401', serverError('Unauthorized', 401)],
    ])('%s: không đọc lại, nhả khoá ngay', async (_label, error) => {
      c.write.mockRejectedValueOnce(error).mockResolvedValue(c.succeed);
      const { invalidate, button } = await open(c, () => new Promise(() => undefined));
      fireEvent.click(button());
      await waitFor(() => expect(c.write).toHaveBeenCalledTimes(1));
      await settle();
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(invalidate).not.toHaveBeenCalled();
      fireEvent.click(button());
      await waitFor(() => expect(c.write).toHaveBeenCalledTimes(2));
    });

    it('đọc lại treo mãi: khoá nhả đúng sau LOCK_REFRESH_WAIT_MS', async () => {
      c.write.mockRejectedValueOnce(serverError('Giỏ vừa có thay đổi, bạn thử lại nhé.', 409)).mockResolvedValue(c.succeed);
      const { button } = await open(c, () => new Promise(() => undefined));
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        fireEvent.click(button());
        await screen.findByText('Giỏ vừa có thay đổi, bạn thử lại nhé.');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 500);
        });
        await act(async () => {
          fireEvent.click(button());
        });
        expect(c.write).toHaveBeenCalledTimes(1);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(600);
        });
      } finally {
        vi.useRealTimers();
      }
      fireEvent.click(button());
      await waitFor(() => expect(c.write).toHaveBeenCalledTimes(2));
    });
  });

  describe('mã gõ tay không có trong ví', () => {
    const typeAndApply = (value: string) => {
      fireEvent.change(screen.getByLabelText('Nhập mã giảm giá khác'), { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    };

    it('bị 400 (mã sai): lời báo tại chỗ, không đọc lại bốn nguồn, nhả khoá ngay', async () => {
      mocks.applyCoupon.mockRejectedValueOnce(serverError('Mã giảm giá không tồn tại.', 400)).mockResolvedValue({ couponCode: 'ABCD' });
      const { invalidate } = await open(CASES[0]!, () => new Promise(() => undefined));
      typeAndApply('abcd');
      expect(await screen.findByText('Mã giảm giá không tồn tại.')).toBeInTheDocument();
      await settle();
      expect(invalidate).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
      await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledTimes(2));
    });

    it('bị 409 (giỏ vừa đổi): vẫn đọc lại bốn nguồn và giữ khoá tới khi về', async () => {
      mocks.applyCoupon.mockRejectedValueOnce(serverError('Giỏ vừa có thay đổi, bạn thử lại nhé.', 409)).mockResolvedValue({ couponCode: 'ABCD' });
      const refresh = deferred();
      const { invalidate } = await open(CASES[0]!, () => refresh.promise);
      typeAndApply('abcd');
      expect(await screen.findByText('Giỏ vừa có thay đổi, bạn thử lại nhé.')).toBeInTheDocument();
      expect(filters(invalidate)).toEqual(RELOAD);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
      });
      expect(mocks.applyCoupon).toHaveBeenCalledTimes(1);
      await act(async () => refresh.resolve());
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
      await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledTimes(2));
    });
  });
});

// W116A: lệnh áp mã báo xong muộn không đóng tấm mà khách đã đóng rồi MỞ LẠI và không xoá mã đang gõ (tấm sống qua các lần mở, cha chỉ đổi `visible`); lời báo, báo cho trang, nhả khoá vẫn chạy.
describe('VoucherSheet — mở lại tấm lúc lệnh áp mã cũ còn bay (W116A)', () => {
  const CART = { couponCode: 'ABC', discount: 5_000, couponNotice: null };
  const pending = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };
  const input = () => screen.getByLabelText('Nhập mã giảm giá khác') as HTMLInputElement;
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

  function setup() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const onClose = vi.fn();
    const onCouponApplied = vi.fn();
    const tree = (visible: boolean) => (
      <QueryClientProvider client={qc}>
        <VoucherSheet visible={visible} onClose={onClose} onCouponApplied={onCouponApplied} subtotal={100_000} />
      </QueryClientProvider>
    );
    return { ...render(tree(true)), tree, onClose, onCouponApplied };
  }
  const typeAndApply = async (value: string) => {
    fireEvent.change(input(), { target: { value } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.applyCoupon.mockReset();
    mocks.getCoupons.mockResolvedValue(COUPONS);
    mocks.getCouponPreviews.mockResolvedValue([]);
  });

  it('báo xong sau khi khách đóng rồi mở lại tấm và gõ mã khác: tấm không đóng, mã đang gõ còn nguyên, toast + báo cho trang vẫn chạy, khoá nhả', async () => {
    const apply = pending<typeof CART>();
    mocks.applyCoupon.mockReturnValue(apply.promise);
    const { rerender, tree, onClose, onCouponApplied } = setup();
    await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    await typeAndApply('abc');
    expect(mocks.applyCoupon).toHaveBeenCalledWith('ABC');
    rerender(tree(false));
    rerender(tree(true));
    await screen.findByLabelText('Nhập mã giảm giá khác');
    fireEvent.change(input(), { target: { value: 'xyz đang gõ' } });

    await act(async () => apply.resolve(CART));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã áp dụng mã ABC', type: 'success' })));
    expect(onCouponApplied).toHaveBeenCalledTimes(1);
    await settle();
    expect(onClose).not.toHaveBeenCalled();
    expect(input().value).toBe('xyz đang gõ');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Áp dụng' })).not.toBeDisabled());
    expect(screen.getByRole('button', { name: 'Áp dụng' })).not.toHaveAttribute('aria-busy');
    // Khoá đã nhả: mã đang gõ áp được.
    mocks.applyCoupon.mockResolvedValue({ ...CART, couponCode: 'XYZ ĐANG GÕ' });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await waitFor(() => expect(mocks.applyCoupon).toHaveBeenCalledTimes(2));
  });

  it('đối chứng: khách đóng tấm mà không mở lại, lệnh báo xong thì vẫn gọi onClose và xoá mã đã gõ như cũ', async () => {
    const apply = pending<typeof CART>();
    mocks.applyCoupon.mockReturnValue(apply.promise);
    const { rerender, tree, onClose } = setup();
    await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    await typeAndApply('abc');
    rerender(tree(false));
    await act(async () => apply.resolve(CART));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    rerender(tree(true));
    await screen.findByLabelText('Nhập mã giảm giá khác');
    expect(input().value).toBe('');
  });

  it('đối chứng: tấm vẫn mở suốt lúc lệnh bay, báo xong thì gọi onClose một lần và xoá mã đã gõ', async () => {
    const apply = pending<typeof CART>();
    mocks.applyCoupon.mockReturnValue(apply.promise);
    const { onClose } = setup();
    await screen.findByRole('button', { name: /^Dùng mã GIAM10/ });
    await typeAndApply('abc');
    await act(async () => apply.resolve(CART));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(input().value).toBe('');
  });
});
