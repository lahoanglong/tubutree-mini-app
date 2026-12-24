import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(), openSnackbar: vi.fn(), fetchOrders: vi.fn(), fetchPurchasedItems: vi.fn(), repurchaseOrder: vi.fn(),
  getSubscriptions: vi.fn(), search: '', getNewCustomerOffer: vi.fn(),
  getPublicConfig: vi.fn().mockResolvedValue({ subscribeDiscountPct: 0.12 }),
}));
vi.mock('../utils/features', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), SUBSCRIPTIONS_IN_MINIAPP: true }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/orders', search: mocks.search, state: null }),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/shop-api', () => ({
  fetchOrders: mocks.fetchOrders,
  fetchPurchasedItems: mocks.fetchPurchasedItems,
  fetchActiveFlashSales: vi.fn().mockResolvedValue([]),
  repurchaseOrder: mocks.repurchaseOrder,
  addToCart: vi.fn(),
  getCart: vi.fn().mockResolvedValue({ items: [] }),
  getPublicConfig: mocks.getPublicConfig,
  getAddresses: vi.fn().mockResolvedValue([]),
}));
vi.mock('../services/account-api', () => ({ getNewCustomerOffer: mocks.getNewCustomerOffer }));
vi.mock('../services/subscriptions-api', () => ({
  getSubscriptions: mocks.getSubscriptions, setSubscriptionStatus: vi.fn(), skipSubscriptionCycle: vi.fn(),
}));
vi.mock('../store/auth', () => ({ useAuthStore: (sel: (s: { status: string }) => unknown) => sel({ status: 'authenticated' }) }));
vi.mock('../services/buy-flow-events', () => ({ trackReorderClicked: vi.fn(), trackReorderCompleted: vi.fn() }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../components/home/best-seller-rail', () => ({ BestSellerRailQuery: () => <div data-testid="best-seller-rail" /> }));

import { describeNested, findNestedInteractive } from '../components/ui/nested-interactive';
import OrdersPage from './orders';

const ORDER = {
  id: 'o1', code: 'TUBU-777', status: 'DELIVERED', total: 149000, createdAt: '2026-09-20T08:00:00.000Z',
  items: [
    { id: 'i1', variationId: 'v1', productName: 'Nước rửa chén', productSlug: 'nrc', variationName: 'Chanh', unitPrice: 65000, quantity: 2, total: 130000, backorderedQty: 0, stock: 9, available: true, currentPrice: 65000, thumbnail: null },
  ],
};
const PAGE = { data: [ORDER], meta: { page: 1, limit: 20, total: 1 } };

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><OrdersPage /></QueryClientProvider>);
}

describe('OrdersPage (tab gốc)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.search = '';
    mocks.fetchOrders.mockResolvedValue(PAGE);
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [], nextCursor: null });
    mocks.getSubscriptions.mockResolvedValue([]);
  });

  it('tiêu đề "Đơn hàng" (trang con của Cá nhân: nút Quay lại là nút nổi của vỏ app, trang không tự vẽ); 7 tab gồm "Định kỳ"', async () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Đơn hàng' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quay lại' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Tất cả', 'Chờ thanh toán', 'Đang xử lý', 'Đang giao', 'Đã giao', 'Đã huỷ/hoàn', 'Định kỳ',
    ]);
    expect(await screen.findByRole('button', { name: 'Đơn TUBU-777' })).toBeInTheDocument();
    expect(mocks.fetchOrders).toHaveBeenCalledWith({}, 1, 20);
  });

  it('R2-BUYERMINI-10: tab trạng thái đứng trước kệ Mua lại; kệ chỉ ở tab "Tất cả", nằm dưới danh sách đơn', async () => {
    mocks.fetchPurchasedItems.mockResolvedValue({
      items: [{ productId: 'p1', variationId: 'v1', slug: 'nrc', productName: 'Nước rửa chén', variationName: 'Chanh', brand: 'Tubu', thumbnail: null, price: 65000, salePrice: null, inStock: true, timesBought: 2 }],
      nextCursor: null,
    });
    renderPage();
    const rail = await screen.findByRole('region', { name: 'Mua lại' });
    const tabs = screen.getByRole('tablist');
    const card = await screen.findByRole('button', { name: 'Đơn TUBU-777' });
    expect(tabs.compareDocumentPosition(rail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(rail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Định kỳ' }));
    expect(screen.queryByRole('region', { name: 'Mua lại' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Đang giao' }));
    expect(screen.queryByRole('region', { name: 'Mua lại' })).toBeNull();
  });

  it('đơn COD chờ xác nhận: nút "Xác nhận" mở đúng màn xác nhận Zalo của đơn', async () => {
    mocks.fetchOrders.mockResolvedValue({
      data: [{ ...ORDER, status: 'PENDING_PAYMENT', paymentMethod: 'COD', paymentStatus: 'UNPAID', paymentDeadline: new Date(Date.now() + 3_600_000).toISOString() }],
      meta: { page: 1, limit: 20, total: 1 },
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận' }));
    expect(screen.getByText(/^Xác nhận trước /)).toBeInTheDocument();
    expect(mocks.navigate).toHaveBeenCalledWith('/zalo-payment/TUBU-777');
  });

  it('tab "Đang xử lý" gửi group=processing', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Đang xử lý' }));
    await waitFor(() => expect(mocks.fetchOrders).toHaveBeenCalledWith({ group: 'processing' }, 1, 20));
  });

  it('?tab=subscriptions → mở thẳng "Định kỳ", không tải danh sách đơn', async () => {
    mocks.search = '?tab=subscriptions';
    renderPage();
    expect(screen.getByRole('tab', { name: 'Định kỳ' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Chưa có lịch đặt định kỳ')).toBeInTheDocument();
    expect(mocks.fetchOrders).not.toHaveBeenCalled();
  });

  it('"Mua lại" trên thẻ → sheet → gửi repurchase → sang /cart', async () => {
    mocks.repurchaseOrder.mockResolvedValue({
      cart: { items: [], itemCount: 2 }, legacy: false, results: [{ orderItemId: 'i1', status: 'added', addedQuantity: 2 }],
    });
    renderPage();
    await screen.findByRole('button', { name: 'Đơn TUBU-777' });
    fireEvent.click(within(screen.getByTestId('order-card')).getByRole('button', { name: 'Mua lại' }));
    // Nút khoá (aria-busy) tới khi giỏ tải xong: chờ hết bận rồi mới bấm, như khách thật.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm vào giỏ (2)' })).not.toHaveAttribute('aria-busy'));
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ (2)' }));
    await waitFor(() =>
      expect(mocks.repurchaseOrder).toHaveBeenCalledWith('TUBU-777', { items: [{ orderItemId: 'i1', quantity: 2 }], addSource: 'repurchase' }),
    );
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/cart'));
  });

  it('thẻ đơn có "Mua lại" mà không phần tử bấm được nào chứa phần tử focus được khác (axe nested-interactive)', async () => {
    const { container } = renderPage();
    await screen.findByRole('button', { name: 'Đơn TUBU-777' });
    expect(within(screen.getByTestId('order-card')).getByRole('button', { name: 'Mua lại' })).toBeInTheDocument();
    expect(findNestedInteractive(container).map(describeNested)).toEqual([]);
  });

  it('tubu-w21-02: đơn đã nhận còn sản phẩm chờ đánh giá → nút "Đánh giá (n SP)" mở chi tiết đơn (từng món có lối viết đánh giá)', async () => {
    mocks.fetchOrders.mockResolvedValue({ data: [{ ...ORDER, pendingReviewCount: 1 }], meta: { page: 1, limit: 20, total: 1 } });
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Đánh giá (1 SP) của đơn TUBU-777' });
    expect(btn).toHaveTextContent('Đánh giá (1 SP)');
    fireEvent.click(btn);
    // tubu-w25-02: ?review=1 để chi tiết đơn cuộn tới món đầu tiên còn chờ đánh giá.
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TUBU-777?review=1');
  });

  it('chạm thẻ → chi tiết đơn', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Đơn TUBU-777' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TUBU-777');
  });

  it('tab khác "Tất cả" rỗng → thông báo nhẹ, không CTA mua đơn đầu', async () => {
    mocks.fetchOrders.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Đang giao' }));
    expect(await screen.findByText('Không có đơn nào ở mục này')).toBeInTheDocument();
  });

  it('còn trang sau → "Xem thêm" tải trang 2', async () => {
    mocks.fetchOrders
      .mockResolvedValueOnce({ data: [ORDER], meta: { page: 1, limit: 20, total: 21 } })
      .mockResolvedValueOnce({ data: [{ ...ORDER, id: 'o2', code: 'TUBU-778' }], meta: { page: 2, limit: 20, total: 21 } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));
    expect(await screen.findByRole('button', { name: 'Đơn TUBU-778' })).toBeInTheDocument();
    expect(mocks.fetchOrders).toHaveBeenLastCalledWith({}, 2, 20);
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  });

  it('W93: tải trang kế lỗi → báo "Không tải thêm được đơn hàng", giữ các đơn đã có, nút vẫn bấm lại được', async () => {
    mocks.fetchOrders
      .mockResolvedValueOnce({ data: [ORDER], meta: { page: 1, limit: 20, total: 21 } })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ data: [{ ...ORDER, id: 'o2', code: 'TUBU-778' }], meta: { page: 2, limit: 20, total: 21 } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải thêm được đơn hàng');
    expect(screen.getByRole('button', { name: `Đơn ${ORDER.code}` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    expect(await screen.findByRole('button', { name: 'Đơn TUBU-778' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('phân trang theo con trỏ: trang 2 gửi nextCursor; đơn lặp giữa hai trang chỉ hiện một lần', async () => {
    mocks.fetchOrders
      .mockResolvedValueOnce({ data: [ORDER], meta: { page: 1, limit: 20, total: 22, nextCursor: 'cur-1' } })
      .mockResolvedValueOnce({
        data: [ORDER, { ...ORDER, id: 'o2', code: 'TUBU-778' }],
        meta: { page: 2, limit: 20, total: 22, nextCursor: null },
      });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));
    expect(await screen.findByRole('button', { name: 'Đơn TUBU-778' })).toBeInTheDocument();
    expect(mocks.fetchOrders).toHaveBeenLastCalledWith({}, 2, 20, 'cur-1');
    expect(screen.getAllByRole('button', { name: `Đơn ${ORDER.code}` })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  });

  it('tab "Tất cả" rỗng → trạng thái trống có CTA mua đơn đầu', async () => {
    mocks.fetchOrders.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Bắt đầu mua' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/browse');
  });

  it('lỗi tải → ErrorState, thử lại gọi lại API', async () => {
    mocks.fetchOrders.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(PAGE);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Thử lại/ }));
    expect(await screen.findByRole('button', { name: 'Đơn TUBU-777' })).toBeInTheDocument();
  });
});

// D5-10: dòng gợi ý trên màn đơn hàng trống chỉ nhắc voucher chào mừng khi khách thật sự có mã, số lấy từ chính mã đó.
describe('OrdersPage — đơn hàng trống chỉ nhắc voucher chào mừng khi khách thật sự có (D5-10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.search = '';
    mocks.fetchOrders.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [], nextCursor: null });
    mocks.getSubscriptions.mockResolvedValue([]);
    mocks.getPublicConfig.mockResolvedValue({
      subscribeDiscountPct: 0.12,
      newCustomer: { welcomeVoucher: { amount: 30000, minOrder: 199000 }, firstOrderFreeShip: { enabled: false, minSubtotal: 0 } },
    });
  });
  const voucher = (value: number, minOrder: number | null, type = 'AMOUNT') => ({
    code: 'WELCOME-U1', type, value, minOrder, endAt: '2026-11-20T00:00:00.000Z',
  });

  it('có mã chào mừng: số trong chữ theo mã của khách, không theo số cũ hay config', async () => {
    mocks.getNewCustomerOffer.mockResolvedValue({ isNewCustomer: true, welcomeVoucher: voucher(15000, 99000) });
    renderPage();
    expect(await screen.findByText('Đơn đầu từ 99.000đ dùng được mã giảm giá chào mừng 15.000đ')).toBeInTheDocument();
  });

  it('mã không đòi đơn tối thiểu: bỏ cụm "từ …"', async () => {
    mocks.getNewCustomerOffer.mockResolvedValue({ isNewCustomer: true, welcomeVoucher: voucher(30000, null) });
    renderPage();
    expect(await screen.findByText('Đơn đầu dùng được mã giảm giá chào mừng 30.000đ')).toBeInTheDocument();
  });

  it.each([
    ['khách mới nhưng chưa có mã (cron chưa chạy, đã dùng, hết hạn)', { isNewCustomer: true, welcomeVoucher: null }],
    ['không phải khách mới', { isNewCustomer: false, welcomeVoucher: null }],
    ['mã không phải giảm số tiền', { isNewCustomer: true, welcomeVoucher: voucher(10, 0, 'PERCENT') }],
    ['mã mệnh giá 0', { isNewCustomer: true, welcomeVoucher: voucher(0, 199000) }],
  ])('%s: không nhắc voucher dù config còn mệnh giá 30.000đ', async (_name, offer) => {
    mocks.getNewCustomerOffer.mockResolvedValue(offer);
    renderPage();
    expect(await screen.findByText('Bạn chưa có đơn nào')).toBeInTheDocument();
    await waitFor(() => expect(mocks.getNewCustomerOffer).toHaveBeenCalled());
    expect(screen.queryByText(/mã giảm giá chào mừng/)).toBeNull();
  });

  it('không tải được ưu đãi khách mới: màn trống vẫn hiện, không nhắc voucher', async () => {
    mocks.getNewCustomerOffer.mockRejectedValue(new Error('offline'));
    renderPage();
    expect(await screen.findByText('Bạn chưa có đơn nào')).toBeInTheDocument();
    await waitFor(() => expect(mocks.getNewCustomerOffer).toHaveBeenCalled());
    expect(screen.queryByText(/mã giảm giá chào mừng/)).toBeNull();
  });

  it('đơn rỗng ở tab Tất cả: có hàng sản phẩm bán chạy dưới nút Bắt đầu mua; có đơn thì không có', async () => {
    mocks.getNewCustomerOffer.mockResolvedValue({ isNewCustomer: false, welcomeVoucher: null });
    const { unmount } = renderPage();
    await screen.findByText('Bạn chưa có đơn nào');
    expect(screen.getByTestId('best-seller-rail')).toBeInTheDocument();
    unmount();
    mocks.fetchOrders.mockResolvedValue(PAGE);
    renderPage();
    await screen.findByText(/TUBU-777/);
    expect(screen.queryByTestId('best-seller-rail')).toBeNull();
  });

  it('khách đã có đơn: không gọi API ưu đãi khách mới', async () => {
    mocks.fetchOrders.mockResolvedValue(PAGE);
    mocks.getNewCustomerOffer.mockResolvedValue({ isNewCustomer: true, welcomeVoucher: voucher(30000, 199000) });
    renderPage();
    expect(await screen.findByRole('button', { name: 'Đơn TUBU-777' })).toBeInTheDocument();
    expect(mocks.getNewCustomerOffer).not.toHaveBeenCalled();
  });
});

// W46B: ô tìm theo mã đơn hoặc tên sản phẩm, như khối đơn ở Tài khoản trên web (API đã có tham số q).
describe('OrdersPage — tìm đơn theo mã đơn hoặc tên sản phẩm', () => {
  const EMPTY = { data: [], meta: { page: 1, limit: 20, total: 0 } };
  const searchBox = () => screen.getByRole('searchbox', { name: 'Tìm đơn theo mã đơn hoặc tên sản phẩm' }) as HTMLInputElement;
  const submit = (text: string) => {
    fireEvent.change(searchBox(), { target: { value: text } });
    fireEvent.submit(screen.getByRole('search'));
  };
  const openPage = async () => {
    renderPage();
    await screen.findByRole('button', { name: 'Đơn TUBU-777' });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.search = '';
    mocks.fetchOrders.mockImplementation(async (filter: { q?: string }) => (filter.q ? EMPTY : PAGE));
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [], nextCursor: null });
    mocks.getSubscriptions.mockResolvedValue([]);
    mocks.getNewCustomerOffer.mockResolvedValue({ isNewCustomer: false, welcomeVoucher: null });
  });

  it('ô tìm có nhãn và gợi ý đúng chữ, khung cao tối thiểu 44px, nằm dưới tab trạng thái và trên danh sách', async () => {
    await openPage();
    expect(searchBox()).toHaveAttribute('placeholder', 'Mã đơn hoặc tên sản phẩm');
    expect(screen.getByTestId('search-field-box').style.minHeight).toBe('44px');
    const field = screen.getByRole('search');
    expect(screen.getByRole('tablist').compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field.compareDocumentPosition(screen.getByRole('button', { name: 'Đơn TUBU-777' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Enter gửi q đã cắt khoảng trắng; đổi tab vẫn giữ từ khoá cùng bộ lọc của tab', async () => {
    await openPage();
    submit('  nuoc rua chen ');
    await waitFor(() => expect(mocks.fetchOrders).toHaveBeenCalledWith({ q: 'nuoc rua chen' }, 1, 20));
    fireEvent.click(screen.getByRole('tab', { name: 'Đã giao' }));
    await waitFor(() => expect(mocks.fetchOrders).toHaveBeenCalledWith({ status: 'DELIVERED', q: 'nuoc rua chen' }, 1, 20));
  });

  it('mã đơn dán từ Zalo (ký tự vô hình, dấu cách cứng) → q đã sạch, vẫn khớp', async () => {
    await openPage();
    submit('\u200B\u202ATUBU-777\u202C\u00A0\uFEFF');
    await waitFor(() => expect(mocks.fetchOrders).toHaveBeenCalledWith({ q: 'TUBU-777' }, 1, 20));
  });

  it('tên sản phẩm: khoảng trắng liên tiếp gộp một, giữ nguyên hoa/thường và độ dài', async () => {
    await openPage();
    submit('  Nước\u00A0\u00A0Rửa \n Chén\u200B Hữu Cơ ');
    await waitFor(() => expect(mocks.fetchOrders).toHaveBeenCalledWith({ q: 'Nước Rửa Chén Hữu Cơ' }, 1, 20));
  });

  it('gõ dở chưa gửi thì không gọi API; Enter với chuỗi trắng không đổi từ khoá', async () => {
    await openPage();
    fireEvent.change(searchBox(), { target: { value: 'nuoc' } });
    expect(mocks.fetchOrders).toHaveBeenCalledTimes(1);
    submit('   ');
    await waitFor(() => expect(searchBox().value).toBe('   '));
    expect(mocks.fetchOrders).toHaveBeenCalledTimes(1);
  });

  it('nút ✕ trong ô xoá chữ đang gõ, trả focus về ô, không gọi API', async () => {
    await openPage();
    fireEvent.change(searchBox(), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xoá tìm kiếm' }));
    expect(searchBox().value).toBe('');
    expect(searchBox()).toHaveFocus();
    expect(mocks.fetchOrders).toHaveBeenCalledTimes(1);
  });

  it('không khớp đơn nào: câu báo riêng kèm từ khoá, không nhầm với khách chưa từng đặt đơn (không voucher chào mừng, kệ bán chạy, nút Bắt đầu mua)', async () => {
    await openPage();
    submit('zzz');
    expect(await screen.findByText('Không tìm thấy đơn nào khớp “zzz”')).toBeInTheDocument();
    expect(screen.queryByText('Bạn chưa có đơn nào')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bắt đầu mua' })).toBeNull();
    expect(screen.queryByTestId('best-seller-rail')).toBeNull();
    expect(mocks.getNewCustomerOffer).not.toHaveBeenCalled();
  });

  it('xoá hết chữ bằng bàn phím bỏ luôn bộ lọc: ô trống mà danh sách vẫn lọc thì khách không còn dấu hiệu nào', async () => {
    await openPage();
    submit('zzz');
    await screen.findByText('Không tìm thấy đơn nào khớp “zzz”');
    fireEvent.change(searchBox(), { target: { value: '' } });
    expect(await screen.findByRole('button', { name: 'Đơn TUBU-777' })).toBeInTheDocument();
    expect(screen.queryByText(/Không tìm thấy đơn nào khớp/)).toBeNull();
  });

  it('đang lọc một trạng thái: câu báo thêm "ở trạng thái này"', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Đã giao' }));
    submit('zzz');
    expect(await screen.findByText('Không tìm thấy đơn nào khớp “zzz” ở trạng thái này')).toBeInTheDocument();
  });

  it('"Xoá tìm kiếm" ở màn không khớp: ô trống, danh sách đơn trở lại', async () => {
    await openPage();
    submit('zzz');
    await screen.findByText('Không tìm thấy đơn nào khớp “zzz”');
    // Hai nút cùng tên: ✕ trong ô (đứng trên) và nút ở màn trống (đứng dưới).
    const clears = screen.getAllByRole('button', { name: 'Xoá tìm kiếm' });
    expect(clears).toHaveLength(2);
    fireEvent.click(clears[1]!);
    expect(await screen.findByRole('button', { name: 'Đơn TUBU-777' })).toBeInTheDocument();
    // Nút ở màn trống bị gỡ ngay sau khi bấm: focus về ô tìm như nút ✕ trong ô.
    expect(searchBox()).toHaveFocus();
    expect(searchBox().value).toBe('');
    expect(screen.queryByText(/Không tìm thấy đơn nào khớp/)).toBeNull();
  });

  it('từ khoá dài không dấu cách không làm tràn khung: màn không khớp bọc overflow-wrap', async () => {
    await openPage();
    submit('x'.repeat(60));
    const heading = await screen.findByText(`Không tìm thấy đơn nào khớp “${'x'.repeat(60)}”`);
    expect(heading.closest('[style*="overflow-wrap"]')).not.toBeNull();
    expect(searchBox()).toHaveAttribute('maxlength', '60');
  });

  it('kệ Mua lại ẩn khi đang tìm, trở lại khi xoá từ khoá', async () => {
    mocks.fetchOrders.mockResolvedValue(PAGE);
    mocks.fetchPurchasedItems.mockResolvedValue({
      items: [{ productId: 'p1', variationId: 'v1', slug: 'nrc', productName: 'Nước rửa chén', variationName: 'Chanh', brand: 'Tubu', thumbnail: null, price: 65000, salePrice: null, inStock: true, timesBought: 2 }],
      nextCursor: null,
    });
    await openPage();
    await screen.findByRole('region', { name: 'Mua lại' });
    submit('nuoc');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Mua lại' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Xoá tìm kiếm' }));
    expect(await screen.findByRole('region', { name: 'Mua lại' })).toBeInTheDocument();
  });

  it('tab Định kỳ không có ô tìm', async () => {
    mocks.search = '?tab=subscriptions';
    renderPage();
    expect(await screen.findByText('Chưa có lịch đặt định kỳ')).toBeInTheDocument();
    expect(screen.queryByRole('search')).toBeNull();
  });

  it('khách chưa có đơn nào: màn trống không có ô tìm', async () => {
    mocks.fetchOrders.mockResolvedValue(EMPTY);
    renderPage();
    expect(await screen.findByRole('button', { name: 'Bắt đầu mua' })).toBeInTheDocument();
    expect(screen.queryByRole('search')).toBeNull();
  });
});
