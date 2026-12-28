import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { HttpError } from '../services/http';
import { LOCK_REFRESH_WAIT_MS } from '../utils/settle-within';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openSnackbar: vi.fn(),
  shareLink: vi.fn(),
  copyText: vi.fn(),
  getAffiliateMe: vi.fn(),
  registerAffiliate: vi.fn(),
  fetchCourses: vi.fn(),
  ensurePhone: vi.fn(),
  pickerProducts: vi.fn(),
  fetchCategories: vi.fn(),
  user: { id: 'u1', phone: '0901234567', zaloId: '8412345' } as { id: string; phone: string | null; zaloId: string | null },
}));
vi.mock('../services/academy-api', () => ({ fetchCourses: mocks.fetchCourses }));
vi.mock('../services/storefront-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pickerProducts: mocks.pickerProducts,
}));
vi.mock('../services/shop-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchCategories: mocks.fetchCategories,
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  Sheet: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
    visible ? <div data-testid="sheet">{children}</div> : null,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/affiliate', search: '', state: null }),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel: (s: { status: string; user: typeof mocks.user; ensurePhone: typeof mocks.ensurePhone }) => unknown) =>
    sel({ status: 'authenticated', user: mocks.user, ensurePhone: mocks.ensurePhone }),
}));
vi.mock('../services/account-api', () => ({ getWallet: vi.fn().mockResolvedValue({ walletBalance: 75_000 }) }));
vi.mock('../services/zmp-bridge', () => ({ shareLink: mocks.shareLink }));
vi.mock('../utils/clipboard', () => ({ copyText: mocks.copyText }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../components/qr-code', () => ({ QrCode: () => null }));
vi.mock('../components/share-poster', () => ({
  SharePoster: ({ input }: { input: unknown }) => <div data-testid="poster">{JSON.stringify(input)}</div>,
}));
vi.mock('../components/affiliate/ctv-order-sheet', () => ({
  CtvOrderSheet: () => <div data-testid="ctv-order-sheet" />,
}));
vi.mock('../services/affiliate-api', () => ({
  getAffiliateMe: mocks.getAffiliateMe,
  registerAffiliate: mocks.registerAffiliate,
  getAffiliateDashboard: vi.fn().mockResolvedValue({
    todayCommission: 0, monthCommission: 125_000, pendingCommission: 0, withdrawableCommission: 0,
    totalClicks: 4, totalConversions: 1, monthRevenue: 0,
    tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
  }),
  getAffiliateLinks: vi.fn().mockResolvedValue([]),
  createAffiliateLink: vi.fn(),
  getCommissions: vi.fn().mockResolvedValue([]),
  getMyPayouts: vi.fn().mockResolvedValue([]),
  requestPayout: vi.fn(),
  getTaxStatement: vi.fn().mockResolvedValue({
    year: 2026, fullName: null, taxId: null, items: [], totals: { grossAmount: 0, taxWithheld: 0, netAmount: 0 },
  }),
  getStorefrontAnalytics: vi.fn().mockResolvedValue({ storefronts: [] }),
  getProductBreakdown: vi.fn().mockResolvedValue([]),
  getCtvTiers: vi.fn().mockResolvedValue({ allTiers: [] }),
  getCtvMilestones: vi.fn().mockResolvedValue({ milestones: [], previousMonth: null }),
  claimCtvMilestone: vi.fn(),
}));
vi.mock('../hooks/use-public-config', () => ({
  usePublicConfig: () => ({
    affiliatePitWithhold: { pct: 0.1, threshold: 2_000_000 },
    newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 199_000 } },
    isLoaded: true,
  }),
}));

import AffiliatePage from './affiliate';
import { resetTransferLock } from '@tubutree/app-core/ctv-dashboard';
import { getWallet } from '../services/account-api';
import {
  claimCtvMilestone,
  createAffiliateLink,
  getAffiliateDashboard,
  getAffiliateLinks,
  getCommissions,
  getCtvMilestones,
  getMyPayouts,
  getCtvTiers,
  getTaxStatement,
  requestPayout,
} from '../services/affiliate-api';

/** Dữ liệu từng tab chỉ tải khi mở tab đó. */
const openTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

/** Mở bộ tạo link ở tab Chia sẻ, chọn đích, trả về nút "Tạo link" trong sheet. */
async function openLinkBuilder(target = 'Trang chủ') {
  await screen.findByRole('tab', { name: 'Chia sẻ' });
  openTab('Chia sẻ');
  fireEvent.click(await screen.findByRole('button', { name: '+ Tạo link' }));
  fireEvent.click(await screen.findByRole('tab', { name: target }));
  return screen.findByRole('button', { name: 'Tạo link' });
}

beforeEach(() => {
  resetTransferLock();
  mocks.pickerProducts.mockResolvedValue([]);
  mocks.fetchCategories.mockResolvedValue([]);
});

function renderPage(qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  return render(<QueryClientProvider client={qc}><AffiliatePage /></QueryClientProvider>);
}

describe('Dashboard CTV — chia sẻ mã giới thiệu (C-067)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.copyText.mockResolvedValue(true);
    // clearAllMocks không xoá giá trị đã đặt: ca đổi số liệu không được rò sang ca sau.
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 125_000, pendingCommission: 0, withdrawableCommission: 0,
      totalClicks: 4, totalConversions: 1, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
  });

  it('lối tắt Chia sẻ mở bảng chia sẻ có QR, Zalo, sao chép link và lời đăng, link là link Mini App', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chia sẻ link và mã giới thiệu/ }, { timeout: 5000 }));
    expect(await screen.findByText('Chia sẻ mã giới thiệu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sao chép link/ }));
    await waitFor(() => expect(mocks.copyText).toHaveBeenCalledTimes(1));
    expect(mocks.copyText).toHaveBeenCalledWith('https://zalo.me/s/2070857098114207963/?ref=TUBU88');
  });

  it('shareLink reject: sao chép link kèm mã và báo snackbar, không im lặng', async () => {
    mocks.shareLink.mockRejectedValue(new Error('zalo từ chối'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chia sẻ link và mã giới thiệu/ }, { timeout: 5000 }));
    fireEvent.click(await screen.findByRole('button', { name: /Chia sẻ qua Zalo/ }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.copyText).toHaveBeenCalledWith(expect.stringContaining('/?ref=TUBU88'));
    expect((mocks.openSnackbar.mock.calls[0]![0] as { text: string }).text).toMatch(/Chưa chia sẻ (qua Zalo được|hay sao chép được)/);
  });

  it('chia sẻ được thì không báo gì thêm', async () => {
    mocks.shareLink.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chia sẻ link và mã giới thiệu/ }, { timeout: 5000 }));
    fireEvent.click(await screen.findByRole('button', { name: /Chia sẻ qua Zalo/ }));
    await waitFor(() => expect(mocks.shareLink).toHaveBeenCalledTimes(1));
    expect(mocks.shareLink.mock.calls[0]![0].path).toBe('/?ref=TUBU88');
    expect(mocks.openSnackbar).not.toHaveBeenCalled();
  });

  it('tab Chia sẻ: thẻ chia sẻ có mã, ưu đãi khách mới và đúng ba số (lượt bấm, đơn thành công, hoa hồng chờ rút)', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 30_000, withdrawableCommission: 200_000,
      totalClicks: 1240, totalConversions: 31, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    const card = await screen.findByTestId('ctv-share-card');
    expect(within(card).getByTestId('ctv-share-code')).toHaveTextContent('TUBU88');
    expect(within(card).getByTestId('ctv-share-offer')).toHaveTextContent('30.000đ');
    const strip = within(card).getByTestId('ctv-metric-strip');
    expect(within(strip).getByTestId('ctv-metric-clicks')).toHaveTextContent('1.240Lượt bấm');
    expect(within(strip).getByTestId('ctv-metric-orders')).toHaveTextContent('31Đơn thành công');
    expect(within(strip).getByTestId('ctv-metric-pending')).toHaveTextContent('230.000đHoa hồng chờ rút');
    expect(strip.children).toHaveLength(3);
  });

  it('tab Chia sẻ: "Chia sẻ Zalo" gửi link Trang chủ kèm mã, thẻ mở bằng dòng ưu đãi', async () => {
    mocks.shareLink.mockResolvedValue(undefined);
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    fireEvent.click(await screen.findByRole('button', { name: 'Chia sẻ Zalo' }));
    await waitFor(() => expect(mocks.shareLink).toHaveBeenCalledTimes(1));
    const arg = mocks.shareLink.mock.calls[0]![0] as { path: string; description: string };
    expect(arg.path).toBe('/?ref=TUBU88');
    expect(arg.description.startsWith('Tubu Tree tặng khách mới mã 30.000đ')).toBe(true);
    expect(arg.description).toContain('TUBU88');
    expect(mocks.openSnackbar).not.toHaveBeenCalled();
  });

  it('tab Chia sẻ: "Sao chép link" chép link Mini App kèm mã (không chép riêng mã), có thông báo', async () => {
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    fireEvent.click(await screen.findByRole('button', { name: 'Sao chép link' }));
    await waitFor(() => expect(mocks.copyText).toHaveBeenCalledWith('https://zalo.me/s/2070857098114207963/?ref=TUBU88'));
    expect(mocks.copyText).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã sao chép link', type: 'success' })));
  });

  it('tab Chia sẻ: shareLink bị từ chối thì chép link kèm mã và báo, không im lặng', async () => {
    mocks.shareLink.mockRejectedValue(new Error('zalo từ chối'));
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    fireEvent.click(await screen.findByRole('button', { name: 'Chia sẻ Zalo' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.copyText).toHaveBeenCalledWith('https://zalo.me/s/2070857098114207963/?ref=TUBU88');
  });

  it('tab Chia sẻ: chưa có mã giới thiệu thì không có nút chia sẻ nào (link thiếu mã không tính hoa hồng)', async () => {
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: '', walletBalance: 0 });
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    await screen.findByTestId('ctv-share-card');
    expect(screen.queryByRole('button', { name: 'Chia sẻ Zalo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sao chép link' })).toBeNull();
  });

  it('tab Chia sẻ: sao chép link đã tạo dùng link Mini App kèm mã và mã link', async () => {
    vi.mocked(getAffiliateLinks).mockResolvedValue([{ id: 'l1', targetType: 'HOMEPAGE', shortCode: 'abc123', clicks: 3 }] as Awaited<ReturnType<typeof getAffiliateLinks>>);
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    fireEvent.click(await screen.findByRole('button', { name: 'Sao chép' }));
    await waitFor(() => expect(mocks.copyText).toHaveBeenCalledWith('https://zalo.me/s/2070857098114207963/?ref=TUBU88&l=abc123'));
  });

  it('link sâu: sản phẩm, danh mục, Giờ vàng mở đúng trang Mini App; đích mất thì mở Trang chủ; dải số ghi lượt bấm và đơn thành công chung', async () => {
    vi.mocked(getAffiliateLinks).mockResolvedValue([
      { id: 'a', targetType: 'PRODUCT', targetId: 'p1', targetSlug: 'nuoc-rua-chen', targetLabel: 'Nước rửa chén', targetAvailable: true, shortCode: 'prod01', clicks: 2 },
      { id: 'b', targetType: 'CATEGORY', targetId: 'c1', targetSlug: 'bep', targetLabel: 'Bếp', targetAvailable: true, shortCode: 'cate01', clicks: 1 },
      { id: 'c', targetType: 'DEAL', targetId: null, shortCode: 'deal01', clicks: 1 },
      { id: 'd', targetType: 'PRODUCT', targetId: 'p9', targetSlug: 'da-an', targetLabel: 'Hàng đã ẩn', targetAvailable: false, shortCode: 'gone01', clicks: 0 },
    ] as Awaited<ReturnType<typeof getAffiliateLinks>>);
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    expect(await screen.findByText('Sản phẩm · Nước rửa chén')).toBeInTheDocument();
    expect(screen.getByText('Danh mục · Bếp')).toBeInTheDocument();
    expect(screen.getByText('Giờ vàng')).toBeInTheDocument();
    expect(screen.getByText('0 lượt bấm · 0 đơn · Đích không còn, link mở Trang chủ')).toBeInTheDocument();
    expect(screen.getByTestId('ctv-metric-clicks')).toHaveTextContent('4Lượt bấm');
    expect(screen.getByTestId('ctv-metric-orders')).toHaveTextContent('1Đơn thành công');
    const copies = screen.getAllByRole('button', { name: 'Sao chép' });
    expect(copies).toHaveLength(4);
    for (const b of copies) fireEvent.click(b);
    await waitFor(() => expect(mocks.copyText).toHaveBeenCalledTimes(4));
    expect(mocks.copyText.mock.calls.map((c) => c[0])).toEqual([
      'https://zalo.me/s/2070857098114207963/product/nuoc-rua-chen?ref=TUBU88&l=prod01',
      'https://zalo.me/s/2070857098114207963/browse?category=c1&ref=TUBU88&l=cate01',
      'https://zalo.me/s/2070857098114207963/flash-sale?ref=TUBU88&l=deal01',
      'https://zalo.me/s/2070857098114207963/?ref=TUBU88&l=gone01',
    ]);
  });

  it('bộ tạo link: sản phẩm chỉ liệt kê món có hoa hồng; chưa chọn thì nút tắt; chọn rồi gửi đúng id', async () => {
    mocks.pickerProducts.mockResolvedValue([
      { id: 'p1', name: 'Nước rửa chén', brand: 'Tubu', maxAffiliateRate: 0.1 },
      { id: 'p2', name: 'Hàng không hoa hồng', brand: null, maxAffiliateRate: 0 },
    ]);
    vi.mocked(createAffiliateLink).mockResolvedValueOnce({ id: 'l9' } as Awaited<ReturnType<typeof createAffiliateLink>>);
    renderPage();
    const submit = await openLinkBuilder('Sản phẩm');
    expect(submit).toBeDisabled();
    fireEvent.click(await screen.findByRole('radio', { name: /Nước rửa chén/ }));
    expect(screen.queryByRole('radio', { name: /Hàng không hoa hồng/ })).toBeNull();
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(createAffiliateLink).toHaveBeenCalledWith('PRODUCT', 'p1'));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã tạo link, chạm Sao chép để gửi khách.', type: 'success' })));
  });
});

describe('Dashboard CTV — lối vào Học viện chỉ hiện khi có khoá học (B-37)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
  });

  it('chưa có khoá nào: không có nút Học viện', async () => {
    mocks.fetchCourses.mockResolvedValue([]);
    renderPage();
    await screen.findByRole('button', { name: /Lên đơn hộ khách/ });
    await waitFor(() => expect(mocks.fetchCourses).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Học viện CTV' })).not.toBeInTheDocument();
  });

  it('có khoá: hiện nút Học viện và mở /academy', async () => {
    mocks.fetchCourses.mockResolvedValue([{ id: 'c1', title: 'Bắt đầu làm CTV' }]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Học viện CTV' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/academy');
  });
});

describe('Đăng ký CTV — đồng ý điều khoản hoa hồng & thuế (C-117)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: false, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.registerAffiliate.mockResolvedValue({ ok: true, referralCode: 'TUBU88' });
  });

  it('lợi ích đầu tiên nói về gian hàng riêng', async () => {
    renderPage();
    expect(await screen.findByText('Gian hàng riêng với đường dẫn mang tên bạn để gửi cho khách')).toBeInTheDocument();
  });

  it('hiện điều khoản ngắn về hoa hồng và thuế trước nút đăng ký', async () => {
    renderPage();
    expect(await screen.findByText('Điều khoản hoa hồng & thuế')).toBeInTheDocument();
    expect(screen.getByText(/hết thời gian đổi\/trả/)).toBeInTheDocument();
    expect(screen.getByText(/tự kê khai và nộp thuế/)).toBeInTheDocument();
  });

  it('chưa tick đồng ý: nút đăng ký bị khoá, có lời nhắc, không gọi API', async () => {
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
    expect(btn).toBeDisabled();
    expect(screen.getByText('Chọn ô đồng ý điều khoản để đăng ký')).toBeInTheDocument();
    fireEvent.click(btn);
    expect(mocks.registerAffiliate).not.toHaveBeenCalled();
  });

  it('tick đồng ý rồi đăng ký: gửi kèm phiên bản điều khoản, bỏ lời nhắc', async () => {
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
    fireEvent.click(screen.getByRole('checkbox', { name: /đồng ý với điều khoản hoa hồng/ }));
    expect(btn).toBeEnabled();
    expect(screen.queryByText('Chọn ô đồng ý điều khoản để đăng ký')).toBeNull();
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.registerAffiliate).toHaveBeenCalledTimes(1));
    expect(mocks.registerAffiliate).toHaveBeenCalledWith('2026-10');
  });

  it('đang gửi đăng ký: nút hiện spinner (không bị disabled), bấm lại không gửi lần 2', async () => {
    mocks.registerAffiliate.mockReturnValue(new Promise(() => {}));
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
    fireEvent.click(screen.getByRole('checkbox', { name: /đồng ý với điều khoản hoa hồng/ }));
    fireEvent.click(btn);
    await waitFor(() => expect(btn).toHaveClass('zaui-btn-loading'));
    expect(btn).not.toBeDisabled();
    fireEvent.click(btn);
    expect(mocks.registerAffiliate).toHaveBeenCalledTimes(1);
  });

  it('bỏ tick lại thì khoá nút trở lại', async () => {
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
    const box = screen.getByRole('checkbox', { name: /đồng ý với điều khoản hoa hồng/ });
    fireEvent.click(box);
    fireEvent.click(box);
    expect(btn).toBeDisabled();
  });
});

describe('Đăng ký CTV — khách vãng lai phải liên kết Zalo trước (CTV-03)', () => {
  const guest = { id: 'g1', phone: null, zaloId: 'guest_dev-1' };
  const realUser = { id: 'u1', phone: '0901234567', zaloId: '8412345' };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: false, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.registerAffiliate.mockResolvedValue({ ok: true, referralCode: 'TUBU88' });
  });
  afterEach(() => {
    mocks.user = realUser;
  });
  const submit = async () => {
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
    fireEvent.click(screen.getByRole('checkbox', { name: /đồng ý với điều khoản hoa hồng/ }));
    fireEvent.click(btn);
  };

  it('khách bấm đăng ký: gọi ensurePhone trước, có SĐT rồi mới gọi API đăng ký', async () => {
    mocks.user = guest;
    mocks.ensurePhone.mockResolvedValue('0901234567');
    await submit();
    await waitFor(() => expect(mocks.registerAffiliate).toHaveBeenCalledWith('2026-10'));
    expect(mocks.ensurePhone).toHaveBeenCalledTimes(1);
    expect(mocks.ensurePhone.mock.invocationCallOrder[0]).toBeLessThan(mocks.registerAffiliate.mock.invocationCallOrder[0]!);
  });

  it('khách không liên kết được (ensurePhone trả null): không gọi API, báo cần liên kết Zalo', async () => {
    mocks.user = guest;
    mocks.ensurePhone.mockResolvedValue(null);
    await submit();
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.registerAffiliate).not.toHaveBeenCalled();
    expect((mocks.openSnackbar.mock.calls[0]![0] as { text: string }).text).toMatch(/liên kết Zalo/i);
  });

  it('ensurePhone ném lỗi: cũng dừng, không gọi API', async () => {
    mocks.user = guest;
    mocks.ensurePhone.mockRejectedValue(new Error('zalo từ chối'));
    await submit();
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
    expect(mocks.registerAffiliate).not.toHaveBeenCalled();
  });

  it('tài khoản thật: không hỏi SĐT, gọi API luôn', async () => {
    mocks.user = realUser;
    await submit();
    await waitFor(() => expect(mocks.registerAffiliate).toHaveBeenCalledTimes(1));
    expect(mocks.ensurePhone).not.toHaveBeenCalled();
  });
});

describe('Dashboard CTV — lối tắt Lên đơn hộ ở đầu trang (C-064)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
  });

  it('nút Chuyển vào Ví nằm trong thẻ đầu, trên lối tắt Lên đơn hộ; cả hai trước các tab, đủ cao 44px', async () => {
    renderPage();
    const entry = await screen.findByRole('button', { name: /Lên đơn hộ khách/ });
    const withdraw = screen.getByRole('button', { name: 'Chuyển vào Ví Tubu' });
    const tabs = screen.getByRole('tablist');
    await waitFor(() => expect(withdraw.closest('.tubu-hero-grad')).not.toBeNull());
    expect(withdraw.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(entry.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(parseInt(entry.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
  });

  it('chạm lối tắt mở form lên đơn hộ', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Lên đơn hộ khách/ }));
    expect(await screen.findByTestId('ctv-order-sheet')).toBeInTheDocument();
  });
});

describe('Dashboard CTV — nút mở bảng 5 bậc báo trạng thái mở/đóng', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
  });

  it('aria-expanded đổi theo lần chạm, vùng chạm cao 44px', async () => {
    renderPage();
    const toggle = await screen.findByRole('button', { name: /Bảng 5 bậc CTV/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(parseInt(toggle.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Trang CTV — đúng một h1 ở mọi trạng thái (C-114)', () => {
  const h1s = () => screen.queryAllByRole('heading', { level: 1 });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('đang tải', () => {
    mocks.getAffiliateMe.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(h1s().map((h) => h.textContent)).toEqual(['Cộng tác viên']);
  });

  it('đang tải: khung chờ đúng hình trang CTV (thẻ hoa hồng, 3 lối tắt, 2 ô số liệu)', () => {
    mocks.getAffiliateMe.mockReturnValue(new Promise(() => {}));
    renderPage();
    const frame = screen.getByTestId('ctv-skeleton');
    const blocks = Array.from(frame.querySelectorAll<HTMLElement>('.tubu-skeleton'));
    expect(blocks.map((b) => b.style.height)).toEqual(['304px', '82px', '82px', '82px', '98px', '98px']);
    expect(Array.from(frame.querySelectorAll<HTMLElement>(':scope > div')).slice(1).map((g) => g.style.gridTemplateColumns)).toEqual([
      'repeat(3, minmax(0, 1fr))',
      'repeat(2, minmax(0, 1fr))',
    ]);
  });

  it('lỗi tải: có h1 và nút Thử lại gọi lại API', async () => {
    mocks.getAffiliateMe.mockRejectedValueOnce(new Error('mạng lỗi'));
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    renderPage();
    const retry = await screen.findByRole('button', { name: 'Thử lại' });
    expect(h1s().map((h) => h.textContent)).toEqual(['Cộng tác viên']);
    fireEvent.click(retry);
    await waitFor(() => expect(mocks.getAffiliateMe).toHaveBeenCalledTimes(2));
  });

  it('chưa là CTV (form đăng ký)', async () => {
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: false, referralCode: '', walletBalance: 0 });
    renderPage();
    await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
    expect(h1s().map((h) => h.textContent)).toEqual(['Cộng tác viên']);
  });

  it('dashboard CTV', async () => {
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    renderPage();
    await screen.findByRole('button', { name: /Lên đơn hộ khách/ });
    expect(h1s().map((h) => h.textContent)).toEqual(['Cộng tác viên']);
  });
});

describe('Dashboard CTV — số tiền hiển thị giữ nguyên khi đổi giao diện', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 15_000, monthCommission: 125_000, pendingCommission: 30_000, withdrawableCommission: 200_000,
      totalClicks: 4, totalConversions: 1, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    vi.mocked(getCommissions).mockResolvedValue([
      { id: 'c1', amount: 25_000, orderTotal: 500_000, status: 'APPROVED', createdAt: '2026-10-01T03:00:00.000Z' },
      { id: 'c2', amount: 9_000, orderTotal: 90_000, status: 'PENDING', createdAt: '2026-10-02T03:00:00.000Z' },
      { id: 'c3', amount: 4_000, orderTotal: 40_000, status: 'LOCKED', createdAt: '2026-10-03T03:00:00.000Z', unlockEstimateAt: '2026-10-14T03:00:00.000Z' },
      { id: 'c4', amount: 2_000, orderTotal: 20_000, status: 'PAID', createdAt: '2026-10-04T03:00:00.000Z' },
      { id: 'c5', amount: 1_000, orderTotal: 10_000, status: 'REJECTED', createdAt: '2026-10-05T03:00:00.000Z' },
    ] as Awaited<ReturnType<typeof getCommissions>>);
  });

  it('khoản đang giữ ghi ngày dự kiến chốt; khoản khác không ghi', async () => {
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    expect(await screen.findByText('Dự kiến chốt từ 14/10/2026 nếu không có đổi/trả')).toBeInTheDocument();
    expect(screen.getAllByText(/Dự kiến chốt từ/)).toHaveLength(1);
  });

  it('khoản đang giữ của đơn khách chưa thu tiền (PO A3): báo chốt sau khi đơn thanh toán xong, không hứa ngày (cùng chữ web)', async () => {
    vi.mocked(getCommissions).mockResolvedValue([
      { id: 'g1', amount: 4_000, orderTotal: 40_000, status: 'LOCKED', createdAt: '2026-10-03T03:00:00.000Z', unlockEstimateAt: null, awaitingPayment: true },
    ] as Awaited<ReturnType<typeof getCommissions>>);
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    expect(await screen.findByText('Chốt sau khi đơn thanh toán xong')).toBeInTheDocument();
    expect(screen.queryByText(/Dự kiến chốt từ/)).toBeNull();
  });

  it('thẻ đầu trang (số dùng được, đang chờ, tạm tính tháng) và từng dòng lịch sử đúng số và đúng nhãn trạng thái', async () => {
    renderPage();
    // Số to là tiền dùng được ngay; hoa hồng đang chờ và số tạm tính là dòng phụ.
    expect(await screen.findByText('200.000đ')).toBeInTheDocument();
    expect(screen.getAllByText('Có thể chuyển vào Ví')).toHaveLength(1);
    expect(screen.getByText(/Đang chờ: 30\.000đ/)).toBeInTheDocument();
    expect(screen.getByText('Tạm tính tháng này')).toBeInTheDocument();
    expect(screen.getByText('125.000đ')).toBeInTheDocument();
    openTab('Hoa hồng');
    expect(await screen.findByText('+25.000đ')).toBeInTheDocument();
    expect(screen.getByText('Đơn 500.000đ ·', { exact: false })).toBeInTheDocument();
    for (const label of ['Đang chờ · đơn chưa giao', 'Đang chờ · đang giữ', 'Đã trả', 'Từ chối']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getAllByText('Có thể chuyển vào Ví').length).toBeGreaterThanOrEqual(1);
  });

  it('dòng hoa hồng kèm mã đơn và trạng thái đơn; khoản nằm trong lệnh rút cũ hiện "Lệnh rút cũ đang xử lý", không phải "Đã trả" (SELLER-10)', async () => {
    vi.mocked(getCommissions).mockResolvedValue([
      { id: 'c1', amount: 25_000, orderTotal: 500_000, status: 'APPROVED', withdrawing: true, orderCode: 'TB123', orderStatus: 'DELIVERED', createdAt: '2026-10-01T03:00:00.000Z' },
    ] as Awaited<ReturnType<typeof getCommissions>>);
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    expect(await screen.findByText('Lệnh rút cũ đang xử lý')).toBeInTheDocument();
    expect(screen.getByText('Đơn TB123 ·', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Giao thành công')).toBeInTheDocument();
    expect(screen.queryByText('Đã trả')).toBeNull();
  });

  it('lịch sử hoa hồng đầy một trang: có "Tải thêm" gửi con trỏ là id dòng cuối, nối thêm dòng cũ hơn; hết trang thì nút biến mất', async () => {
    const page1 = Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, amount: 1_000 + i, orderTotal: 10_000, status: 'PAID', createdAt: '2026-10-01T03:00:00.000Z' }));
    const page2 = [{ id: 'old1', amount: 7_777, orderTotal: 10_000, status: 'PAID', createdAt: '2026-09-01T03:00:00.000Z' }];
    vi.mocked(getCommissions).mockResolvedValueOnce(page1 as never).mockResolvedValueOnce(page2 as never);
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    await screen.findByText('+1.000đ');
    // Trước đây chỉ vẽ 30 dòng đầu dù tải tới 100: nay vẽ đủ các dòng đã tải.
    expect(screen.getByText('+1.049đ')).toBeInTheDocument();
    expect(getCommissions).toHaveBeenLastCalledWith({ take: 50, cursor: undefined });
    fireEvent.click(screen.getByRole('button', { name: 'Tải thêm' }));
    expect(await screen.findByText('+7.777đ')).toBeInTheDocument();
    expect(getCommissions).toHaveBeenLastCalledWith({ take: 50, cursor: 'c49' });
    expect(screen.getByText('+1.000đ')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
  });

  it('lịch sử hoa hồng chưa đầy một trang: không có "Tải thêm"', async () => {
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    await screen.findByText('+25.000đ');
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
  });

  it('lịch sử chuyển vào Ví đầy một trang: "Tải thêm" nối lệnh cũ hơn bằng con trỏ id lệnh cuối', async () => {
    const mk = (id: string, amount: number) => ({ id, amount, grossAmount: amount, taxWithheld: 0, fee: 0, method: 'WALLET_BALANCE', status: 'PAID', rejectionReason: null, bankRef: null, requestedAt: '2026-10-01T03:00:00.000Z', reviewedAt: null, paidAt: '2026-10-01T03:00:00.000Z' });
    const page1 = Array.from({ length: 50 }, (_, i) => mk(`p${i}`, 100_000 + i));
    vi.mocked(getMyPayouts).mockResolvedValueOnce(page1 as never).mockResolvedValueOnce([mk('pold', 555_000)] as never);
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    await screen.findByText('100.000đ');
    fireEvent.click(await screen.findByRole('button', { name: 'Tải thêm' }));
    expect(await screen.findByText('555.000đ')).toBeInTheDocument();
    expect(getMyPayouts).toHaveBeenLastCalledWith({ take: 50, cursor: 'p49' });
  });

  it('mục Lịch sử chuyển vào Ví: trạng thái, lý do từ chối, mã giao dịch và thuế TNCN đã khấu trừ', async () => {
    vi.mocked(getMyPayouts).mockResolvedValue([
      { id: 'p1', amount: 2_700_000, grossAmount: 3_000_000, taxWithheld: 300_000, fee: 0, method: 'BANK', status: 'PAID', rejectionReason: null, bankRef: 'FT2610', requestedAt: '2026-10-01T03:00:00.000Z', reviewedAt: null, paidAt: '2026-10-02T03:00:00.000Z' },
      { id: 'p2', amount: 60_000, grossAmount: 60_000, taxWithheld: 0, fee: 0, method: 'BANK', status: 'REJECTED', rejectionReason: 'Thiếu số tài khoản', bankRef: null, requestedAt: '2026-10-03T03:00:00.000Z', reviewedAt: '2026-10-04T03:00:00.000Z', paidAt: null },
    ]);
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    expect(await screen.findByRole('heading', { level: 2, name: 'Lịch sử chuyển vào Ví' })).toBeInTheDocument();
    expect(await screen.findByText('Đã chuyển')).toBeInTheDocument();
    expect(screen.getByText('Mã giao dịch: FT2610')).toBeInTheDocument();
    expect(screen.getByText(/đã khấu trừ thuế thu nhập cá nhân 300\.000đ/)).toBeInTheDocument();
    expect(screen.getByText('Bị từ chối')).toBeInTheDocument();
    expect(screen.getByText(/Lý do: Thiếu số tài khoản/)).toBeInTheDocument();
  });

  it('Q2b: lệnh đã được hoàn thuế giữ dư vào Ví → ghi rõ số đã hoàn, không ghi thuế đã khấu trừ 0đ', async () => {
    vi.mocked(getMyPayouts).mockResolvedValue([
      { id: 'p1', amount: 750_000, grossAmount: 1_000_000, taxWithheld: 0, taxRefunded: 250_000, fee: 0, method: 'WALLET_BALANCE', status: 'PAID', rejectionReason: null, bankRef: null, requestedAt: '2026-10-09T03:00:00.000Z', reviewedAt: null, paidAt: '2026-10-09T03:00:00.000Z' },
    ]);
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    expect(await screen.findByText('Đã chuyển')).toBeInTheDocument();
    expect(screen.getByText(/đã hoàn 250\.000đ thuế giữ dư vào Ví/)).toBeInTheDocument();
    expect(screen.queryByText(/đã khấu trừ thuế thu nhập cá nhân 0đ/)).toBeNull();
  });

  it('SELLER-11: có khấu trừ trong năm → tổng thu nhập và thuế đã khấu trừ năm nay, cách nhận chứng từ khấu trừ', async () => {
    vi.mocked(getTaxStatement).mockResolvedValue({
      year: 2026, fullName: 'Nguyễn An', taxId: '079201001234', items: [],
      totals: { grossAmount: 3_000_000, taxWithheld: 300_000, netAmount: 2_700_000 },
    });
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    openTab('Hoa hồng');
    expect(await screen.findByText('Năm 2026: thu nhập hoa hồng 3.000.000đ · đã khấu trừ thuế TNCN 300.000đ')).toBeInTheDocument();
    expect(screen.getByText(/chứng từ khấu trừ thuế TNCN/)).toBeInTheDocument();
  });

  it('còn hoa hồng trong lệnh rút ngân hàng cũ: báo số đang chờ Tubu Tree xử lý', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 0, withdrawingCommission: 80_000,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    expect(await screen.findByText(/Còn 80\.000đ nằm trong lệnh rút ngân hàng cũ/)).toBeInTheDocument();
  });
});

describe('Dashboard CTV — chuyển hoa hồng vào Ví', () => {
  /** Tìm ô nhập đi kèm nhãn hiển thị (nhãn `Input` gắn `<label htmlFor>`, nhãn của khối khác thì leo lên tới khung chứa ô). */
  const inputNear = (labelText: string): HTMLInputElement => {
    let node: HTMLElement | null = screen.getByText(labelText);
    while (node && !node.querySelector('input')) node = node.parentElement;
    const input = node?.querySelector('input');
    if (!input) throw new Error('Không thấy ô nhập cạnh nhãn: ' + labelText);
    return input;
  };

  /** Nút Chuyển vào Ví khoá tới khi số dư về, nên chờ nó mở rồi mới bấm. */
  const openTransfer = async () => {
    const btn = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    await waitFor(() => expect(btn).toBeEnabled());
    fireEvent.click(btn);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 200_000,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    vi.mocked(requestPayout).mockResolvedValue({ note: 'Đã chuyển hoa hồng vào Ví Tubu.' } as Awaited<ReturnType<typeof requestPayout>>);
  });

  it('mở sheet: tiêu đề h2, điền sẵn toàn bộ số có thể chuyển, không có lựa chọn ngân hàng, gửi đúng lệnh chuyển vào Ví', async () => {
    renderPage();
    await openTransfer();
    expect(await screen.findByRole('heading', { level: 2, name: 'Chuyển hoa hồng vào Ví' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ngân hàng|ZaloPay/ })).toBeNull();
    expect(screen.queryByText(/Tên ngân hàng|Số tài khoản|Chủ tài khoản/)).toBeNull();
    expect(screen.getByText('Mỗi lần chuyển là toàn bộ hoa hồng có thể chuyển.')).toBeInTheDocument();
    expect(screen.queryByText('Số tiền')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Nhận 200.000đ vào Ví' }));
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(1));
    expect(requestPayout).toHaveBeenCalledWith(200000, expect.any(String));
  });

  it('dashboard lỗi: nút gửi không hứa "Nhận 0đ", chỉ ghi "Nhận vào Ví"', async () => {
    vi.mocked(getAffiliateDashboard).mockRejectedValue(new Error('boom'));
    renderPage();
    await openTransfer();
    expect(await screen.findByText(/Chưa tải được số hoa hồng/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nhận 0/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Nhận vào Ví' })).toBeDisabled();
  });

  describe('khoá nút Chuyển vào Ví trong lúc làm mới sau khi chuyển', () => {
    const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const transferBtn = () => screen.getByRole('button', { name: 'Chuyển vào Ví Tubu' });
    /** Chuyển xong; lần làm mới dashboard sau đó treo tới khi gọi `release`. */
    const transferAndHold = async (qc: QueryClient) => {
      const view = renderPage(qc);
      await openTransfer();
      let release!: () => void;
      vi.mocked(getAffiliateDashboard).mockReturnValueOnce(
        new Promise((r) => (release = () => r({ withdrawableCommission: 0, tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 } } as Awaited<ReturnType<typeof getAffiliateDashboard>>))) as ReturnType<typeof getAffiliateDashboard>,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Nhận 200.000đ vào Ví' }));
      await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(transferBtn()).toBeDisabled());
      return { view, release };
    };

    it('(a) lần tải dashboard cũ trả về trong lúc làm mới chưa xong: nút vẫn khoá', async () => {
      const qc = newClient();
      const { release } = await transferAndHold(qc);
      qc.setQueryData(['affiliate-dashboard'], { withdrawableCommission: 200_000 });
      await new Promise((r) => setTimeout(r, 20));
      expect(transferBtn()).toBeDisabled();
      release();
      await waitFor(() => expect(transferBtn()).toBeEnabled());
    });

    it('(b) gỡ trang rồi gắn lại trong lúc làm mới: nút vẫn khoá', async () => {
      const qc = newClient();
      const { view, release } = await transferAndHold(qc);
      view.unmount();
      renderPage(qc);
      expect(await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' })).toBeDisabled();
      release();
      await waitFor(() => expect(transferBtn()).toBeEnabled());
    });

    it('(c) làm mới xong: nút mở', async () => {
      const { release } = await transferAndHold(newClient());
      release();
      await waitFor(() => expect(transferBtn()).toBeEnabled());
    });
  });

  it('gửi lại sau lỗi dùng cùng Idempotency-Key (không tạo lệnh thứ hai)', async () => {
    vi.mocked(requestPayout).mockRejectedValueOnce(new Error('Network Error'));
    renderPage();
    await openTransfer();
    const submit = await screen.findByRole('button', { name: 'Nhận 200.000đ vào Ví' });
    fireEvent.click(submit);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(2));
    const keys = vi.mocked(requestPayout).mock.calls.map((c) => c[1]);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it('từ ngưỡng thuế TNCN: hiện số khấu trừ và thực nhận trước khi bấm chuyển (SELLER-11)', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 3_000_000,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await openTransfer();
    expect(await screen.findByText('Khấu trừ thuế TNCN 300.000đ · thực nhận 2.700.000đ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nhận 2.700.000đ vào Ví' })).toBeInTheDocument();
  });

  it('Q2: thuế tính cộng dồn trong tháng — chuyển 1.500.000đ dưới ngưỡng nhưng tháng này đã chuyển trước đó → hiện số khấu trừ máy chủ báo, bắt khai MST', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 1_500_000, withdrawTaxPreview: 300_000,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await openTransfer();
    expect(await screen.findByText('Khấu trừ thuế TNCN 300.000đ · thực nhận 1.200.000đ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nhận 1.200.000đ vào Ví' })).toBeDisabled();
    expect(inputNear('Mã số thuế cá nhân hoặc số CCCD')).toBeInTheDocument();
  });

  it('Q2: máy chủ báo chưa khấu trừ (tổng tháng chưa tới ngưỡng) → không hiện số khấu trừ dù số chuyển lần này lớn', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 1_900_000, withdrawTaxPreview: 0,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await openTransfer();
    expect(await screen.findByRole('button', { name: 'Nhận 1.900.000đ vào Ví' })).toBeEnabled();
    expect(screen.queryByText(/Khấu trừ thuế TNCN/)).toBeNull();
  });

  it('Q2: màn chuyển giải thích đúng cách tính thuế: cộng dồn các lần chuyển trong tháng, từ ngưỡng thì khấu trừ', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 500_000,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await openTransfer();
    expect(
      await screen.findByText(
        'Thuế TNCN 10% tính trên tổng hoa hồng bạn chuyển trong tháng (giờ Việt Nam). Khi tổng từ 2.000.000đ trở lên, thuế của các lần chuyển trước trong tháng chưa bị trừ sẽ được trừ bù vào lần chuyển này (tối đa bằng số tiền lần này).',
      ),
    ).toBeInTheDocument();
  });

  it('SELLER-11: lần chuyển bị khấu trừ mà chưa khai MST/CCCD → bắt nhập (10 hoặc 12 số) rồi gửi kèm', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 3_000_000,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await openTransfer();
    const submit = await screen.findByRole('button', { name: 'Nhận 2.700.000đ vào Ví' });
    expect(submit).toBeDisabled();
    fireEvent.change(inputNear('Mã số thuế cá nhân hoặc số CCCD'), { target: { value: '07920100' } });
    expect(submit).toBeDisabled();
    expect(screen.getByText('Mã số thuế cá nhân gồm 10 chữ số, hoặc số CCCD 12 chữ số.')).toBeInTheDocument();
    fireEvent.change(inputNear('Mã số thuế cá nhân hoặc số CCCD'), { target: { value: '079201001234' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(1));
    expect(requestPayout).toHaveBeenCalledWith(3_000_000, expect.any(String), '079201001234');
  });

  it('SELLER-11: đã khai MST/CCCD → không hỏi lại, ghi rõ số dùng để kê khai', async () => {
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0, personalTaxId: '079201001234' });
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 3_000_000,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await openTransfer();
    const submit = await screen.findByRole('button', { name: 'Nhận 2.700.000đ vào Ví' });
    expect(screen.queryByText('Mã số thuế cá nhân hoặc số CCCD')).toBeNull();
    expect(screen.getByText('Kê khai khấu trừ theo MST/CCCD 079201001234')).toBeInTheDocument();
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(1));
    expect(requestPayout).toHaveBeenCalledWith(3_000_000, expect.any(String));
  });

});

describe('Dashboard CTV — thưởng mốc là Điểm Xanh (PD-3)', () => {
  const milestone = {
    id: 'M2', title: 'Mốc 10 triệu', threshold: 10_000_000, rewardPoints: 200, description: 'Doanh số đã chốt 10 triệu',
    achieved: true, claimed: false, canClaim: true, progressPct: 100,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    vi.mocked(getCtvMilestones).mockResolvedValue({
      monthKey: '2026-10', currentRevenue: 12_000_000, pendingRevenue: 0, holdDays: 20,
      milestones: [milestone, { ...milestone, id: 'M1', title: 'Mốc 3 triệu', rewardPoints: 50, claimed: true, canClaim: false }],
      previousMonth: null,
    });
    vi.mocked(getCtvTiers).mockResolvedValue({
      revenue: 12_000_000,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
      allTiers: [
        { name: 'Hạt Giống', emoji: '🌱', min: 0, milestoneRewardPoints: null },
        { name: 'Chồi Non', emoji: '🌿', min: 10_000_000, milestoneRewardPoints: 200 },
      ],
    } as Awaited<ReturnType<typeof getCtvTiers>>);
  });

  it('mỗi mốc hiện thưởng bằng điểm, mốc đã nhận ghi "Đã cộng vào Điểm Xanh", không còn chữ xu', async () => {
    renderPage();
    expect(await screen.findByText('+200 điểm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả 2 mốc' }));
    expect(screen.getByText('+50 điểm')).toBeInTheDocument();
    expect(screen.getByText('Đã cộng vào Điểm Xanh')).toBeInTheDocument();
    expect(screen.queryByText(/xu\b/i)).toBeNull();
  });

  it('bảng 5 bậc đọc milestoneRewardPoints', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Bảng 5 bậc CTV & thưởng mốc Điểm Xanh/ }));
    expect(await screen.findByText('Thưởng mốc +200 điểm')).toBeInTheDocument();
    expect(screen.getByText('Bậc khởi đầu')).toBeInTheDocument();
  });

  it('nhận thưởng mốc: gọi API đúng mốc/tháng và làm mới Điểm Xanh (không còn làm mới xu)', async () => {
    vi.mocked(claimCtvMilestone).mockResolvedValue({
      success: true, message: 'Chúc mừng bạn đã nhận 200 Điểm Xanh', rewardPoints: 200, monthKey: '2026-10',
    });
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Nhận thưởng' }));
    await waitFor(() => expect(claimCtvMilestone).toHaveBeenCalledWith('M2', '2026-10'));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['loyalty'] }));
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['coins'] });
    invalidate.mockRestore();
  });
});

describe('Trang CTV — đại lý (D3-03)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('đại lý đã có gian hàng CTV hoặc hoa hồng: API trả isAffiliate nên vào thẳng dashboard, không hiện form đăng ký', async () => {
    mocks.getAffiliateMe.mockResolvedValue({
      isAffiliate: true, canRegister: false, canOrderForCustomer: false, referralCode: 'TUBU88', walletBalance: 0,
    });
    renderPage();
    expect(await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đăng ký miễn phí ngay' })).toBeNull();
  });

  it('đại lý chưa được lên đơn hộ: dashboard không có lối tắt Lên đơn hộ khách (API sẽ từ chối)', async () => {
    mocks.getAffiliateMe.mockResolvedValue({
      isAffiliate: true, canRegister: false, canOrderForCustomer: false, referralCode: 'TUBU88', walletBalance: 0,
    });
    renderPage();
    await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    expect(screen.queryByRole('button', { name: /Lên đơn hộ khách/ })).toBeNull();
  });

  it('đại lý thuần (không đăng ký CTV được): không đưa form đăng ký ngõ cụt, có đường về Hồ sơ', async () => {
    mocks.getAffiliateMe.mockResolvedValue({
      isAffiliate: false, canRegister: false, canOrderForCustomer: false, referralCode: 'TUBU88', walletBalance: 0,
    });
    renderPage();
    expect(await screen.findByText('Tài khoản này không đăng ký CTV được')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đăng ký miễn phí ngay' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Về Hồ sơ' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/profile');
  });

  it('khách thường (canRegister=true) vẫn thấy form đăng ký', async () => {
    mocks.getAffiliateMe.mockResolvedValue({
      isAffiliate: false, canRegister: true, canOrderForCustomer: false, referralCode: 'TUBU88', walletBalance: 0,
    });
    renderPage();
    expect(await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' })).toBeInTheDocument();
  });
});

describe('Trang CTV — bố cục mới: lối tắt dưới thẻ hoa hồng (D7 việc 9)', () => {
  const before = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, canOrderForCustomer: true, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.copyText.mockResolvedValue(true);
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 125_000, pendingCommission: 30_000, withdrawableCommission: 200_000,
      totalClicks: 4, totalConversions: 1, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
  });

  it('ba lối tắt ngay dưới thẻ hoa hồng, trước các tab, bậc, thưởng mốc và mã giới thiệu', async () => {
    vi.mocked(getCtvMilestones).mockResolvedValue({
      monthKey: '2026-10', currentRevenue: 0, pendingRevenue: 0, holdDays: 20, previousMonth: null,
      milestones: [{ id: 'M1', title: 'Mốc 3 triệu', threshold: 3_000_000, rewardPoints: 50, description: '', achieved: false, claimed: false, canClaim: false, progressPct: 0 }],
    });
    renderPage();
    const group = await screen.findByRole('group', { name: 'Lối tắt của CTV' });
    const names = Array.from(group.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Chia sẻ link và mã giới thiệu', 'Gian hàng của tôi', 'Lên đơn hộ khách']);
    expect(screen.queryByTestId('partner-earn-pills')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Kênh đại lý sỉ' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/dealer');
    expect(before(await screen.findByText('Có thể chuyển vào Ví'), group)).toBe(true);
    expect(before(await screen.findByRole('tablist'), await screen.findByRole('button', { name: /Bảng 5 bậc CTV/ }))).toBe(true);
    expect(before(group, screen.getByRole('tablist'))).toBe(true);
    expect(before(group, await screen.findByRole('button', { name: /Bảng 5 bậc CTV/ }))).toBe(true);
    expect(before(group, await screen.findByText('Thưởng mốc doanh số tháng'))).toBe(true);
    openTab('Chia sẻ');
    expect(before(group, await screen.findByRole('heading', { level: 2, name: 'Mã giới thiệu của bạn' }))).toBe(true);
  });

  it('đại lý (chưa lên đơn hộ được) chỉ có ba lối tắt', async () => {
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, canOrderForCustomer: false, referralCode: 'TUBU88', walletBalance: 0 });
    renderPage();
    const group = await screen.findByRole('group', { name: 'Lối tắt của CTV' });
    expect(group.querySelectorAll('button')).toHaveLength(2);
    expect(group.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))');
  });

  it('đại lý chưa có gian hàng CTV (canOpenStorefront=false): không có lối tắt Gian hàng vì builder trả 400, vẫn có Chia sẻ và Chuyển vào Ví', async () => {
    mocks.getAffiliateMe.mockResolvedValue({
      isAffiliate: true, canOrderForCustomer: false, canOpenStorefront: false, referralCode: 'TUBU88', walletBalance: 0,
    });
    renderPage();
    const group = await screen.findByRole('group', { name: 'Lối tắt của CTV' });
    expect(Array.from(group.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Chia sẻ link và mã giới thiệu',
    ]);
    expect(group.style.gridTemplateColumns).toBe('repeat(1, minmax(0, 1fr))');
    const transfer = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    await waitFor(() => expect(transfer.closest('[data-surface="inverse"]')).not.toBeNull());
    expect(transfer.querySelector<HTMLElement>(':scope > *')!.style.fontWeight).toBe('600');
  });

  it('đại lý có gian hàng CTV (canOpenStorefront=true) và API cũ thiếu cờ: vẫn có lối tắt Gian hàng', async () => {
    mocks.getAffiliateMe.mockResolvedValue({
      isAffiliate: true, canOrderForCustomer: false, canOpenStorefront: true, referralCode: 'TUBU88', walletBalance: 0,
    });
    const { unmount } = renderPage();
    expect(await screen.findByRole('button', { name: 'Gian hàng của tôi' })).toBeInTheDocument();
    unmount();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    renderPage();
    expect(await screen.findByRole('button', { name: 'Gian hàng của tôi' })).toBeInTheDocument();
  });

  it('Chia sẻ mở bảng chia sẻ link kèm mã; Gian hàng đi tới trình dựng gian hàng', async () => {
    mocks.shareLink.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Chia sẻ link và mã giới thiệu' }));
    fireEvent.click(await screen.findByRole('button', { name: /Chia sẻ qua Zalo/ }));
    await waitFor(() => expect(mocks.shareLink).toHaveBeenCalledTimes(1));
    expect(mocks.shareLink.mock.calls[0]![0].path).toBe('/?ref=TUBU88');
    fireEvent.click(screen.getByRole('button', { name: 'Gian hàng của tôi' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/storefront');
  });

  it('Chuyển vào Ví luôn bấm được: chưa có số chuyển được thì mở hộp nói vì sao và số đang chờ, không có form chuyển', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 9_520, pendingCommission: 9_520, withdrawableCommission: 0,
      autoWalletTransfer: true,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    expect(btn).toBeEnabled();
    await screen.findByText(/Đang chờ: 9\.520đ ·/);
    fireEvent.click(btn);
    expect(await screen.findByText('Hoa hồng được duyệt khi đơn đã giao và hết thời gian đổi/trả, rồi tự vào Ví Tubu lúc 8:00 sáng kế tiếp. Đang chờ: 9.520đ.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /vào Ví$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Đã hiểu' }));
    expect(screen.queryByText(/Hoa hồng tự vào Ví Tubu mỗi sáng 8:00 khi đơn đã giao/)).toBeNull();
  });

  it('cờ tự chuyển tắt: hộp không hứa tự vào Ví', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 9_520, pendingCommission: 9_520, withdrawableCommission: 0, autoWalletTransfer: false,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    await screen.findByText(/Đang chờ: 9\.520đ ·/);
    fireEvent.click(btn);
    expect(await screen.findByText('Hoa hồng chuyển được vào Ví Tubu khi đơn đã giao và hết thời gian đổi/trả. Đang chờ: 9.520đ.')).toBeInTheDocument();
  });

  it('còn hoa hồng có thể chuyển: dưới số to có dòng nói sẽ tự vào Ví lúc 8:00 và bấm được để nhận ngay; hết thì không có dòng đó', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 50_000,
      autoWalletTransfer: true,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    expect(await screen.findByText(/Tự vào Ví Tubu lúc 8:00 sáng/)).toBeInTheDocument();
  });

  it('bị khấu trừ thuế mà chưa khai MST: dòng dưới số to nhắc mã số thuế thay vì hứa 8:00', async () => {
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0, personalTaxId: null });
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 3_000_000,
      autoWalletTransfer: true,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    expect(await screen.findByText(/chưa tự vào Ví được vì cần mã số thuế/)).toBeInTheDocument();
    expect(screen.queryByText(/Tự vào Ví Tubu lúc 8:00 sáng/)).toBeNull();
  });

  it('dashboard đang tải: hero là khung chờ, không hiện "Đang chờ: 0đ"; về rồi mới hiện số', async () => {
    let release!: (v: Awaited<ReturnType<typeof getAffiliateDashboard>>) => void;
    vi.mocked(getAffiliateDashboard).mockReturnValue(new Promise((r) => (release = r)));
    renderPage();
    await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    expect(screen.getByRole('status', { name: 'Đang tải hoa hồng' })).toBeInTheDocument();
    expect(screen.queryByText(/Đang chờ:/)).toBeNull();
    release({
      todayCommission: 0, monthCommission: 0, pendingCommission: 30_000, withdrawableCommission: 0,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    expect(await screen.findByText(/Đang chờ: 30\.000đ/)).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Đang tải hoa hồng' })).toBeNull();
  });

  it('tự chuyển bật và không còn gì chờ chuyển: số to là số dư Ví', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 0, autoWalletTransfer: true,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    expect(await screen.findByText('Số dư Ví Tubu')).toBeInTheDocument();
  });

  it('bấm Chuyển vào Ví khi dashboard còn đang tải: hộp hiện khung chờ, không nói "Đang chờ: 0đ" rồi đổi', async () => {
    let release!: (v: Awaited<ReturnType<typeof getAffiliateDashboard>>) => void;
    vi.mocked(getAffiliateDashboard).mockReturnValue(new Promise((r) => (release = r)));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Chuyển hoa hồng vào Ví' })).toBeInTheDocument();
    const busy = document.querySelector('[aria-busy="true"]');
    expect(busy).not.toBeNull();
    // Trong hộp (không tính thẻ hoa hồng phía sau) không có câu "Đang chờ".
    expect(busy!.parentElement!.textContent).not.toContain('Đang chờ');
    expect(screen.queryByText(/Hoa hồng tự vào Ví Tubu mỗi sáng 8:00 khi đơn/)).toBeNull();
    release({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 0,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  });

  const ZERO_DASH = {
    todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 0, autoWalletTransfer: true,
    totalClicks: 0, totalConversions: 0, monthRevenue: 0,
    tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
  } as Awaited<ReturnType<typeof getAffiliateDashboard>>;

  it('dashboard về trước Ví: hero giữ khung chờ, không vẽ "Có thể chuyển vào Ví 0đ" rồi đổi; Ví về mới hiện số dư', async () => {
    let release!: (v: Awaited<ReturnType<typeof getWallet>>) => void;
    vi.mocked(getWallet).mockReturnValueOnce(new Promise((r) => (release = r)) as ReturnType<typeof getWallet>);
    vi.mocked(getAffiliateDashboard).mockResolvedValue(ZERO_DASH);
    renderPage();
    await waitFor(() => expect(getAffiliateDashboard).toHaveBeenCalled());
    await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    expect(await screen.findByRole('status', { name: 'Đang tải hoa hồng' })).toBeInTheDocument();
    expect(screen.queryByText('Có thể chuyển vào Ví')).toBeNull();
    release({ walletBalance: 5_400_000 } as Awaited<ReturnType<typeof getWallet>>);
    expect(await screen.findByText('Số dư Ví Tubu')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Đang tải hoa hồng' })).toBeNull();
  });

  it('sau khi chuyển vào Ví: số to không nhảy qua số dư Ví cũ, đợi Ví mới về rồi mới đổi sang số dư mới', async () => {
    let release!: (v: Awaited<ReturnType<typeof getWallet>>) => void;
    vi.mocked(getWallet)
      .mockResolvedValueOnce({ walletBalance: 50_000 } as Awaited<ReturnType<typeof getWallet>>)
      .mockReturnValueOnce(new Promise((r) => (release = r)) as ReturnType<typeof getWallet>);
    vi.mocked(getAffiliateDashboard)
      .mockResolvedValueOnce({ ...ZERO_DASH, withdrawableCommission: 120_000 })
      .mockResolvedValue(ZERO_DASH);
    vi.mocked(requestPayout).mockResolvedValue({ note: 'Đã chuyển hoa hồng vào Ví Tubu.' } as Awaited<ReturnType<typeof requestPayout>>);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    await waitFor(() => expect(screen.getByText('Có thể chuyển vào Ví')).toBeInTheDocument());
    fireEvent.click(btn);
    fireEvent.click(await screen.findByRole('button', { name: 'Nhận 120.000đ vào Ví' }));
    await waitFor(() => expect(getWallet).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Số dư Ví Tubu')).toBeNull();
    release({ walletBalance: 170_000 } as Awaited<ReturnType<typeof getWallet>>);
    expect(await screen.findByText('Số dư Ví Tubu')).toBeInTheDocument();
    expect(screen.getByText('170.000đ')).toBeInTheDocument();
  });

  it('vừa chuyển vào Ví: nút Chuyển vào Ví mờ tới khi dashboard tải lại, rồi bấm lại được', async () => {
    let release!: (v: Awaited<ReturnType<typeof getAffiliateDashboard>>) => void;
    vi.mocked(getAffiliateDashboard)
      .mockResolvedValueOnce({ ...ZERO_DASH, withdrawableCommission: 120_000 })
      .mockReturnValueOnce(new Promise((r) => (release = r)) as ReturnType<typeof getAffiliateDashboard>);
    vi.mocked(requestPayout).mockResolvedValue({ note: 'Đã chuyển hoa hồng vào Ví Tubu.' } as Awaited<ReturnType<typeof requestPayout>>);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    await waitFor(() => expect(screen.getByText('Có thể chuyển vào Ví')).toBeInTheDocument());
    fireEvent.click(btn);
    fireEvent.click(await screen.findByRole('button', { name: 'Nhận 120.000đ vào Ví' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chuyển vào Ví Tubu' })).toBeDisabled());
    release(ZERO_DASH);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chuyển vào Ví Tubu' })).toBeEnabled());
  });

  it('số to là số dư Ví: số dư chỉ hiện một lần, dòng lối sang Ví không lặp số', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue(ZERO_DASH);
    renderPage();
    expect(await screen.findByText('Số dư Ví Tubu')).toBeInTheDocument();
    expect(screen.getAllByText('75.000đ')).toHaveLength(1);
    expect(screen.queryByText(/Số dư Ví:/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Xem Ví Tubu' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/wallet');
  });

  it('dòng "Số dư Ví" trong thẻ đầu, chạm là sang Ví', async () => {
    renderPage();
    const row = await screen.findByRole('button', { name: /Số dư Ví/ });
    await waitFor(() => expect(row).toHaveTextContent('75.000đ'));
    fireEvent.click(row);
    expect(mocks.navigate).toHaveBeenCalledWith('/wallet');
  });

  it('CTV mới chưa có đơn: thẻ "Việc đầu tiên" có ba việc; có đơn rồi thì không hiện', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 0,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    mocks.fetchCourses.mockResolvedValue([{ id: 'c1', title: 'Bắt đầu' }]);
    const { unmount } = renderPage();
    expect(await screen.findByRole('heading', { level: 2, name: 'Việc đầu tiên' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Học khoá đầu tiên/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Chia sẻ mã giới thiệu/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mở gian hàng của bạn/ })).toBeInTheDocument();
    unmount();
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 0,
      totalClicks: 2, totalConversions: 1, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await screen.findByRole('tab', { name: 'Tổng quan' });
    await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument());
    expect(screen.queryByRole('heading', { level: 2, name: 'Việc đầu tiên' })).toBeNull();
  });

  it('mở trang chỉ gọi dữ liệu của tab Tổng quan; hoa hồng và link chỉ tải khi mở tab của chúng', async () => {
    renderPage();
    await screen.findByRole('tab', { name: 'Hoa hồng' });
    await waitFor(() => expect(getCtvMilestones).toHaveBeenCalled());
    expect(getCommissions).not.toHaveBeenCalled();
    expect(getMyPayouts).not.toHaveBeenCalled();
    expect(getAffiliateLinks).not.toHaveBeenCalled();
    openTab('Hoa hồng');
    await waitFor(() => expect(getCommissions).toHaveBeenCalledTimes(1));
    expect(getAffiliateLinks).not.toHaveBeenCalled();
    openTab('Chia sẻ');
    await waitFor(() => expect(getAffiliateLinks).toHaveBeenCalledTimes(1));
  });

  it('thưởng mốc: đang tải có khung chờ, lỗi tải có nút Thử lại gọi lại API', async () => {
    vi.mocked(getCtvMilestones).mockRejectedValueOnce(new Error('mạng lỗi')).mockResolvedValue({
      monthKey: '2026-10', currentRevenue: 0, pendingRevenue: 0, holdDays: 20, previousMonth: null,
      milestones: [{ id: 'M1', title: 'Mốc 3 triệu', threshold: 3_000_000, rewardPoints: 50, description: '', achieved: false, claimed: false, canClaim: false, progressPct: 0 }],
    });
    renderPage();
    const retry = await screen.findByRole('button', { name: 'Thử lại' });
    fireEvent.click(retry);
    expect(await screen.findByText('Mốc 3 triệu')).toBeInTheDocument();
    expect(getCtvMilestones).toHaveBeenCalledTimes(2);
  });

  it('dòng link ghi lượt bấm, đơn, tỉ lệ ra đơn và doanh số của riêng link; link chưa có đơn không ghi tỉ lệ', async () => {
    vi.mocked(getAffiliateLinks).mockResolvedValueOnce([
      { id: 'L1', shortCode: 'abc123', targetType: 'HOMEPAGE', targetId: null, clicks: 1, conversions: 0, revenue: 0, createdAt: '2026-10-20T00:00:00Z' },
      { id: 'L2', shortCode: 'prod01', targetType: 'PRODUCT', targetId: 'p1', targetSlug: 'nuoc-rua-chen', targetLabel: 'Nước rửa chén', targetAvailable: true, clicks: 12, conversions: 3, revenue: 1_250_000, createdAt: '2026-10-21T00:00:00Z' },
    ]);
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    expect(await screen.findByText('1 lượt bấm · 0 đơn')).toBeInTheDocument();
    expect(screen.getByText('12 lượt bấm · 3 đơn (25%) · 1.250.000đ')).toBeInTheDocument();
  });

  it('nút QR của từng link mở bảng ảnh QR trỏ web kèm mã CTV và mã link', async () => {
    vi.mocked(getAffiliateLinks).mockResolvedValueOnce([
      { id: 'L2', shortCode: 'prod01', targetType: 'PRODUCT', targetId: 'p1', targetSlug: 'nuoc-rua-chen', targetLabel: 'Nước rửa chén', targetAvailable: true, clicks: 12, conversions: 3, revenue: 1_250_000, createdAt: '2026-10-21T00:00:00Z' },
    ]);
    renderPage();
    await screen.findByRole('tab', { name: 'Chia sẻ' });
    openTab('Chia sẻ');
    fireEvent.click(await screen.findByRole('button', { name: 'Ảnh QR của link' }));
    const poster = await screen.findByTestId('poster');
    expect(JSON.parse(poster.textContent ?? '{}')).toMatchObject({ kind: 'product', slug: 'nuoc-rua-chen', name: 'Nước rửa chén', referralCode: 'TUBU88', linkCode: 'prod01' });
  });
});

describe('CTV: đăng ký, tạo link, chuyển vào Ví khoá chạm đúp trong cùng một khung hình (W73A)', () => {
  const deferred = () => {
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const dashboard = (withdrawableCommission: number) =>
    ({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    }) as Awaited<ReturnType<typeof getAffiliateDashboard>>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.registerAffiliate.mockResolvedValue({ ok: true, referralCode: 'TUBU88' });
    vi.mocked(getAffiliateDashboard).mockResolvedValue(dashboard(200_000));
    vi.mocked(getAffiliateLinks).mockResolvedValue([]);
    vi.mocked(requestPayout).mockResolvedValue({ note: 'Đã chuyển hoa hồng vào Ví Tubu.' } as Awaited<ReturnType<typeof requestPayout>>);
  });

  it('chạm đúp "Đăng ký miễn phí ngay" chỉ đăng ký một lần', async () => {
    const d = deferred();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: false, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.registerAffiliate.mockReturnValueOnce(d.promise);
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
    fireEvent.click(screen.getByRole('checkbox', { name: /đồng ý với điều khoản hoa hồng/ }));
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(mocks.registerAffiliate).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve({ ok: true, referralCode: 'TUBU88' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' })));
    expect(mocks.registerAffiliate).toHaveBeenCalledTimes(1);
  });

  it('khách vãng lai chạm đúp đăng ký: chỉ xin SĐT một lần và đăng ký một lần', async () => {
    const d = deferred();
    mocks.user = { id: 'g1', phone: null, zaloId: 'guest_dev-1' };
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: false, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.ensurePhone.mockReturnValueOnce(d.promise);
    try {
      renderPage();
      const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
      fireEvent.click(screen.getByRole('checkbox', { name: /đồng ý với điều khoản hoa hồng/ }));
      await act(async () => {
        fireEvent.click(btn);
        fireEvent.click(btn);
      });
      expect(mocks.ensurePhone).toHaveBeenCalledTimes(1);
      await act(async () => d.resolve('0901234567'));
      await waitFor(() => expect(mocks.registerAffiliate).toHaveBeenCalledTimes(1));
      expect(mocks.ensurePhone).toHaveBeenCalledTimes(1);
    } finally {
      mocks.user = { id: 'u1', phone: '0901234567', zaloId: '8412345' };
    }
  });

  it('đăng ký lỗi thì nhả khoá, bấm lại đăng ký lần hai', async () => {
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: false, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.registerAffiliate.mockRejectedValueOnce(new Error('Máy chủ bận'));
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
    fireEvent.click(screen.getByRole('checkbox', { name: /đồng ý với điều khoản hoa hồng/ }));
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.registerAffiliate).toHaveBeenCalledTimes(2));
  });

  it('chạm đúp "Tạo link" (đích Giờ vàng) chỉ tạo một link; đang tạo nút aria-busy; xong thì sheet đóng', async () => {
    const d = deferred();
    vi.mocked(createAffiliateLink).mockReturnValueOnce(d.promise as ReturnType<typeof createAffiliateLink>);
    renderPage();
    const btn = await openLinkBuilder('Giờ vàng');
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(createAffiliateLink).toHaveBeenCalledTimes(1);
    expect(createAffiliateLink).toHaveBeenCalledWith('DEAL', undefined);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo link' })).toHaveAttribute('aria-busy', 'true'));
    await act(async () => d.resolve({ id: 'l2' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã tạo link, chạm Sao chép để gửi khách.', type: 'success' })));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Tạo link' })).toBeNull());
    expect(createAffiliateLink).toHaveBeenCalledTimes(1);
  });

  it('chạm đúp "Nhận ... vào Ví" chỉ gửi một lệnh chuyển', async () => {
    const d = deferred();
    vi.mocked(requestPayout).mockReturnValueOnce(d.promise as ReturnType<typeof requestPayout>);
    renderPage();
    const open = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    const submit = await screen.findByRole('button', { name: 'Nhận 200.000đ vào Ví' });
    await act(async () => {
      fireEvent.click(submit);
      fireEvent.click(submit);
    });
    expect(requestPayout).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(submit).toHaveAttribute('aria-busy', 'true'));
    expect(submit).not.toBeDisabled();
    expect(submit.closest('.tubu-nums')).not.toBeNull();
    await act(async () => d.resolve({ note: 'Đã chuyển hoa hồng vào Ví Tubu.' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã chuyển hoa hồng vào Ví Tubu.', type: 'success' })));
    expect(requestPayout).toHaveBeenCalledTimes(1);
  });
});

describe('CTV: đăng ký, tạo link, chuyển vào Ví bị máy chủ từ chối thì giữ khoá tới khi dữ liệu mới về (W111A)', () => {
  const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const rejectedWith = (status: number, message: string) =>
    new HttpError(message, 'ERR_BAD_REQUEST', { status, data: { statusCode: status, message } } as never);
  const networkError = () => new HttpError('Network Error', 'ERR_NETWORK');
  // TanStack báo cache qua setTimeout(0): đợi một nhịp để `isPending` kịp về false.
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  const errorSnackbars = () => mocks.openSnackbar.mock.calls.filter(([arg]) => arg.type === 'error');
  const dashboard = (withdrawableCommission: number) =>
    ({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    }) as Awaited<ReturnType<typeof getAffiliateDashboard>>;

  let inv: MockInstance<QueryClient['invalidateQueries']> | undefined;
  /** Thay `invalidateQueries` của client để soi khoá tải lại và giữ lời hứa tải lại trong tay. */
  const holdRefresh = (qc: QueryClient, hang = false) => {
    let finish!: () => void;
    const pending = hang ? new Promise<void>(() => undefined) : new Promise<void>((resolve) => (finish = resolve));
    inv = vi.spyOn(qc, 'invalidateQueries').mockImplementation((() => pending) as never);
    return { finish: () => finish() };
  };
  const refreshed = () => (inv?.mock.calls ?? []).map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    mocks.registerAffiliate.mockResolvedValue({ ok: true, referralCode: 'TUBU88' });
    vi.mocked(getAffiliateDashboard).mockResolvedValue(dashboard(200_000));
    vi.mocked(getAffiliateLinks).mockResolvedValue([]);
    vi.mocked(createAffiliateLink).mockResolvedValue({ id: 'l2' } as Awaited<ReturnType<typeof createAffiliateLink>>);
    vi.mocked(requestPayout).mockResolvedValue({ note: 'Đã chuyển hoa hồng vào Ví Tubu.' } as Awaited<ReturnType<typeof requestPayout>>);
  });
  afterEach(() => {
    inv?.mockRestore();
    inv = undefined;
    vi.useRealTimers();
  });

  describe('đăng ký CTV', () => {
    beforeEach(() => mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: false, referralCode: 'TUBU88', walletBalance: 0 }));
    const registerBtn = async (qc: QueryClient) => {
      renderPage(qc);
      const btn = await screen.findByRole('button', { name: 'Đăng ký miễn phí ngay' });
      fireEvent.click(screen.getByRole('checkbox', { name: /đồng ý với điều khoản hoa hồng/ }));
      return btn;
    };

    it.each([
      [400, 'Hồ sơ đã được đăng ký'],
      [404, 'Không tìm thấy hồ sơ'],
      [409, 'Bạn đã là CTV rồi'],
    ])('bị từ chối %i: báo lỗi một lần, tải lại vai trò và Học viện, khoá giữ tới khi dữ liệu về rồi mới nhả', async (status, message) => {
      const qc = newClient();
      const refresh = holdRefresh(qc);
      mocks.registerAffiliate.mockRejectedValueOnce(rejectedWith(status, message));
      const btn = await registerBtn(qc);
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: message, type: 'error' }));
      expect(refreshed()).toEqual(['["affiliate-me"]', '["academy-courses"]']);
      expect(errorSnackbars()).toHaveLength(1);
      await settle();
      expect(btn).toHaveAttribute('aria-busy', 'true');
      await act(async () => {
        fireEvent.click(btn);
      });
      expect(mocks.registerAffiliate).toHaveBeenCalledTimes(1);
      expect(errorSnackbars()).toHaveLength(1);

      await act(async () => refresh.finish());
      await settle();
      await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy', 'true'));
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.registerAffiliate).toHaveBeenCalledTimes(2));
    });

    it.each([
      ['mất mạng', networkError()],
      ['máy chủ lỗi 503', rejectedWith(503, 'Máy chủ bận')],
      ['hết phiên 401', rejectedWith(401, 'Hết phiên')],
    ])('%s: không tải lại, khoá nhả ngay', async (_label, error) => {
      const qc = newClient();
      holdRefresh(qc, true);
      mocks.registerAffiliate.mockRejectedValueOnce(error);
      const btn = await registerBtn(qc);
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
      await settle();
      await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy', 'true'));
      expect(refreshed()).toEqual([]);
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.registerAffiliate).toHaveBeenCalledTimes(2));
    });

    it('tải lại treo mãi: khoá nhả sau LOCK_REFRESH_WAIT_MS', async () => {
      const qc = newClient();
      holdRefresh(qc, true);
      mocks.registerAffiliate.mockRejectedValueOnce(rejectedWith(409, 'Bạn đã là CTV rồi'));
      const btn = await registerBtn(qc);
      vi.useFakeTimers();
      fireEvent.click(btn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 1);
      });
      expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
      expect(btn).toHaveAttribute('aria-busy', 'true');
      fireEvent.click(btn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mocks.registerAffiliate).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2);
      });
      expect(btn).not.toHaveAttribute('aria-busy', 'true');
      fireEvent.click(btn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mocks.registerAffiliate).toHaveBeenCalledTimes(2);
    });
  });

  describe('tạo link chia sẻ', () => {
    const createBtn = async (qc: QueryClient) => {
      renderPage(qc);
      return openLinkBuilder();
    };

    it.each([
      [400, 'Link này đã tồn tại'],
      [404, 'Không tìm thấy gian hàng'],
      [409, 'Danh sách link vừa đổi'],
    ])('bị từ chối %i: báo lỗi một lần, tải lại danh sách link, khoá giữ tới khi dữ liệu về rồi mới nhả', async (status, message) => {
      const qc = newClient();
      const refresh = holdRefresh(qc);
      vi.mocked(createAffiliateLink).mockRejectedValueOnce(rejectedWith(status, message));
      const btn = await createBtn(qc);
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: message, type: 'error' }));
      expect(refreshed()).toEqual(['["affiliate-links"]']);
      expect(errorSnackbars()).toHaveLength(1);
      await settle();
      expect(btn).toHaveAttribute('aria-busy', 'true');
      await act(async () => {
        fireEvent.click(btn);
      });
      expect(createAffiliateLink).toHaveBeenCalledTimes(1);

      await act(async () => refresh.finish());
      await settle();
      await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy', 'true'));
      fireEvent.click(btn);
      await waitFor(() => expect(createAffiliateLink).toHaveBeenCalledTimes(2));
    });

    it.each([
      ['mất mạng', networkError()],
      ['máy chủ lỗi 503', rejectedWith(503, 'Máy chủ bận')],
      ['hết phiên 401', rejectedWith(401, 'Hết phiên')],
    ])('%s: không tải lại, khoá nhả ngay', async (_label, error) => {
      const qc = newClient();
      holdRefresh(qc, true);
      vi.mocked(createAffiliateLink).mockRejectedValueOnce(error);
      const btn = await createBtn(qc);
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
      await settle();
      await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy', 'true'));
      expect(refreshed()).toEqual([]);
      fireEvent.click(btn);
      await waitFor(() => expect(createAffiliateLink).toHaveBeenCalledTimes(2));
    });

    it('tải lại treo mãi: khoá nhả sau LOCK_REFRESH_WAIT_MS', async () => {
      const qc = newClient();
      holdRefresh(qc, true);
      vi.mocked(createAffiliateLink).mockRejectedValueOnce(rejectedWith(409, 'Danh sách link vừa đổi'));
      const btn = await createBtn(qc);
      vi.useFakeTimers();
      fireEvent.click(btn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 1);
      });
      expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
      expect(btn).toHaveAttribute('aria-busy', 'true');
      fireEvent.click(btn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(createAffiliateLink).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2);
      });
      expect(btn).not.toHaveAttribute('aria-busy', 'true');
      fireEvent.click(btn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(createAffiliateLink).toHaveBeenCalledTimes(2);
    });
  });

  describe('chuyển hoa hồng vào Ví', () => {
    const sendBtn = async (qc: QueryClient) => {
      renderPage(qc);
      const open = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
      await waitFor(() => expect(open).toBeEnabled());
      fireEvent.click(open);
      return screen.findByRole('button', { name: 'Nhận 200.000đ vào Ví' });
    };

    it.each([
      [400, 'Hoa hồng có thể chuyển đã thay đổi'],
      [404, 'Không tìm thấy hồ sơ CTV'],
      [409, 'Lệnh chuyển khác đang xử lý'],
    ])('bị từ chối %i: báo lỗi một lần, tải lại dữ liệu đường thành công làm mới (Ví trước dashboard), khoá giữ tới khi về rồi mới nhả', async (status, message) => {
      const qc = newClient();
      const refresh = holdRefresh(qc);
      vi.mocked(requestPayout).mockRejectedValueOnce(rejectedWith(status, message));
      const btn = await sendBtn(qc);
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: message, type: 'error' }));
      expect(errorSnackbars()).toHaveLength(1);
      // Dashboard chờ Ví về trước để số to không nhảy hai lần: chưa có khoá dashboard khi Ví còn treo.
      expect(refreshed()).toEqual([
        '["affiliate-commissions"]',
        '["affiliate-payouts"]',
        '["affiliate-tax-statement"]',
        '["affiliate-me"]',
        '["wallet"]',
      ]);
      await settle();
      expect(btn).toHaveAttribute('aria-busy', 'true');
      await act(async () => {
        fireEvent.click(btn);
      });
      expect(requestPayout).toHaveBeenCalledTimes(1);
      expect(errorSnackbars()).toHaveLength(1);

      await act(async () => refresh.finish());
      await settle();
      expect(refreshed()).toContain('["affiliate-dashboard"]');
      // W114A: 404/409 đóng tấm sau khi số liệu về, mở lại là form mới với Idempotency-Key mới (lệnh 4xx chưa ghi gì nên khoá cũ không cần giữ); 400 giữ tấm và khoá cũ.
      const closes = status !== 400;
      let again = btn;
      if (closes) {
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Nhận 200.000đ vào Ví' })).toBeNull());
        fireEvent.click(screen.getByRole('button', { name: 'Chuyển vào Ví Tubu' }));
        again = await screen.findByRole('button', { name: 'Nhận 200.000đ vào Ví' });
      }
      await waitFor(() => expect(again).not.toHaveAttribute('aria-busy', 'true'));
      fireEvent.click(again);
      await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(2));
      const keys = vi.mocked(requestPayout).mock.calls.map((c) => c[1]);
      if (closes) expect(keys[1]).not.toBe(keys[0]);
      else expect(keys[1]).toBe(keys[0]);
    });

    it.each([
      ['mất mạng', networkError()],
      ['máy chủ lỗi 503', rejectedWith(503, 'Máy chủ bận')],
      ['hết phiên 401', rejectedWith(401, 'Hết phiên')],
    ])('%s: không tải lại, khoá nhả ngay, gửi lại cùng Idempotency-Key', async (_label, error) => {
      const qc = newClient();
      holdRefresh(qc, true);
      vi.mocked(requestPayout).mockRejectedValueOnce(error);
      const btn = await sendBtn(qc);
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
      await settle();
      await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy', 'true'));
      expect(refreshed()).toEqual([]);
      fireEvent.click(btn);
      await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(2));
      const keys = vi.mocked(requestPayout).mock.calls.map((c) => c[1]);
      expect(keys[1]).toBe(keys[0]);
    });

    it('tải lại treo mãi: khoá nhả sau LOCK_REFRESH_WAIT_MS', async () => {
      const qc = newClient();
      holdRefresh(qc, true);
      vi.mocked(requestPayout).mockRejectedValueOnce(rejectedWith(409, 'Lệnh chuyển khác đang xử lý'));
      const btn = await sendBtn(qc);
      vi.useFakeTimers();
      fireEvent.click(btn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 1);
      });
      expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
      expect(btn).toHaveAttribute('aria-busy', 'true');
      fireEvent.click(btn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(requestPayout).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2);
      });
      // W114A: 409 đóng tấm cùng lúc khoá nhả; mở lại (truy vấn đồng bộ vì đồng hồ giả chặn findBy) để soi nút.
      expect(screen.queryByRole('button', { name: 'Nhận 200.000đ vào Ví' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Chuyển vào Ví Tubu' }));
      const again = screen.getByRole('button', { name: 'Nhận 200.000đ vào Ví' });
      expect(again).not.toHaveAttribute('aria-busy', 'true');
      fireEvent.click(again);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(requestPayout).toHaveBeenCalledTimes(2);
    });
  });
});

// W114A: tấm "Chuyển hoa hồng vào Ví" có ô MST/CCCD nên chỉ đóng khi lệnh không còn đúng với số dư thật (404/409), đóng SAU khi số liệu mới về (nút báo bận tới lúc đó); 400/422 là lỗi ở ô nhập, giữ tấm. Mất mạng, quá hạn, 5xx, 401: tấm ở lại, nhả khoá ngay.
describe('CTV: tấm Chuyển hoa hồng vào Ví đóng khi lệnh không còn đúng với số dư thật (W114A)', () => {
  const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const rejectedWith = (status: number, message: string) =>
    new HttpError(message, 'ERR_BAD_REQUEST', { status, data: { statusCode: status, message } } as never);
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  const errorSnackbars = () => mocks.openSnackbar.mock.calls.filter(([arg]) => arg.type === 'error');
  const SEND = { name: 'Nhận 200.000đ vào Ví' };
  const dashboard = (withdrawableCommission: number) =>
    ({
      todayCommission: 0, monthCommission: 0, pendingCommission: 0, withdrawableCommission,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    }) as Awaited<ReturnType<typeof getAffiliateDashboard>>;

  let inv: MockInstance<QueryClient['invalidateQueries']> | undefined;
  const holdRefresh = (qc: QueryClient, hang = false) => {
    let finish!: () => void;
    const pending = hang ? new Promise<void>(() => undefined) : new Promise<void>((resolve) => (finish = resolve));
    inv = vi.spyOn(qc, 'invalidateQueries').mockImplementation((() => pending) as never);
    return { finish: () => finish() };
  };
  const refreshed = () => (inv?.mock.calls ?? []).map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
  const sheetGone = () => waitFor(() => expect(screen.queryByRole('button', SEND)).toBeNull());
  const openSheet = async () => {
    const open = await screen.findByRole('button', { name: 'Chuyển vào Ví Tubu' });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    return screen.findByRole('button', SEND);
  };
  const sendBtn = async (qc: QueryClient) => {
    renderPage(qc);
    return openSheet();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAffiliateMe.mockResolvedValue({ isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 });
    vi.mocked(getAffiliateDashboard).mockResolvedValue(dashboard(200_000));
    vi.mocked(getAffiliateLinks).mockResolvedValue([]);
    vi.mocked(requestPayout).mockReset().mockResolvedValue({ note: 'Đã chuyển hoa hồng vào Ví Tubu.' } as Awaited<ReturnType<typeof requestPayout>>);
  });
  afterEach(() => {
    inv?.mockRestore();
    inv = undefined;
    vi.useRealTimers();
  });

  it.each([
    [404, 'Không tìm thấy hồ sơ CTV'],
    [409, 'Lệnh chuyển khác đang xử lý'],
  ])('bị từ chối %i: báo lỗi một lần, tải lại số liệu, tấm còn mở và nút bận tới khi về, rồi đóng và nhả khoá (mở lại là form mới, khoá mới)', async (status, message) => {
    const qc = newClient();
    const refresh = holdRefresh(qc);
    vi.mocked(requestPayout).mockRejectedValueOnce(rejectedWith(status, message));
    const btn = await sendBtn(qc);
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: message, type: 'error' }));
    expect(errorSnackbars()).toHaveLength(1);
    expect(refreshed()).toEqual(['["affiliate-commissions"]', '["affiliate-payouts"]', '["affiliate-tax-statement"]', '["affiliate-me"]', '["wallet"]']);
    await settle();
    // Số liệu chưa về: tấm còn mở, nút bận, chạm thêm không gọi API.
    expect(screen.getByRole('button', SEND)).toBe(btn);
    expect(btn).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(requestPayout).toHaveBeenCalledTimes(1);

    await act(async () => refresh.finish());
    await sheetGone();
    expect(errorSnackbars()).toHaveLength(1);
    const again = await openSheet();
    expect(again).not.toHaveAttribute('aria-busy', 'true');
    fireEvent.click(again);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(2));
    const keys = vi.mocked(requestPayout).mock.calls.map((c) => c[1]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('bị từ chối 400: tải lại và giữ khoá tới khi về nhưng tấm ở lại, bấm lại gửi cùng Idempotency-Key', async () => {
    const qc = newClient();
    const refresh = holdRefresh(qc);
    vi.mocked(requestPayout).mockRejectedValueOnce(rejectedWith(400, 'Hoa hồng có thể chuyển đã thay đổi'));
    const btn = await sendBtn(qc);
    fireEvent.click(btn);
    await waitFor(() => expect(errorSnackbars()).toHaveLength(1));
    await settle();
    expect(refreshed()).toContain('["wallet"]');
    expect(btn).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(requestPayout).toHaveBeenCalledTimes(1);
    await act(async () => refresh.finish());
    await settle();
    await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy', 'true'));
    expect(screen.getByRole('button', SEND)).toBe(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(2));
    const keys = vi.mocked(requestPayout).mock.calls.map((c) => c[1]);
    expect(keys[1]).toBe(keys[0]);
  });

  it('bị từ chối 422: tấm ở lại, báo lỗi một lần, không tải lại, khoá nhả ngay, gửi lại cùng Idempotency-Key', async () => {
    const qc = newClient();
    holdRefresh(qc, true);
    vi.mocked(requestPayout).mockRejectedValueOnce(rejectedWith(422, 'Mã số thuế không hợp lệ'));
    const btn = await sendBtn(qc);
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: 'Mã số thuế không hợp lệ', type: 'error' }));
    await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy', 'true'));
    await settle();
    expect(screen.getByRole('button', SEND)).toBe(btn);
    expect(refreshed()).toEqual([]);
    expect(errorSnackbars()).toHaveLength(1);
    fireEvent.click(btn);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(2));
    const keys = vi.mocked(requestPayout).mock.calls.map((c) => c[1]);
    expect(keys[1]).toBe(keys[0]);
  });

  it.each([
    ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
    ['hết thời gian (ECONNABORTED)', new HttpError('timeout of 15000ms exceeded', 'ECONNABORTED')],
    ['máy chủ lỗi 503', rejectedWith(503, 'Máy chủ bận')],
    ['hết phiên 401', rejectedWith(401, 'Hết phiên')],
  ])('%s: tấm ở lại, khoá nhả ngay, không tải lại, gửi lại cùng Idempotency-Key', async (_label, error) => {
    const qc = newClient();
    holdRefresh(qc, true);
    vi.mocked(requestPayout).mockRejectedValueOnce(error);
    const btn = await sendBtn(qc);
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    await waitFor(() => expect(btn).not.toHaveAttribute('aria-busy', 'true'));
    await settle();
    expect(screen.getByRole('button', SEND)).toBe(btn);
    expect(refreshed()).toEqual([]);
    fireEvent.click(btn);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(2));
    const keys = vi.mocked(requestPayout).mock.calls.map((c) => c[1]);
    expect(keys[1]).toBe(keys[0]);
  });

  it('tải lại treo mãi: tấm còn mở và bận ở LOCK_REFRESH_WAIT_MS - 500, hết hạn thì đóng và nhả khoá', async () => {
    const qc = newClient();
    holdRefresh(qc, true);
    vi.mocked(requestPayout).mockRejectedValueOnce(rejectedWith(409, 'Lệnh chuyển khác đang xử lý'));
    const btn = await sendBtn(qc);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(btn);
      await waitFor(() => expect(errorSnackbars()).toHaveLength(1));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 500);
      });
      expect(screen.getByRole('button', SEND)).toBe(btn);
      expect(btn).toHaveAttribute('aria-busy', 'true');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      await sheetGone();
    } finally {
      vi.useRealTimers();
    }
    const again = await openSheet();
    expect(again).not.toHaveAttribute('aria-busy', 'true');
    fireEvent.click(again);
    await waitFor(() => expect(requestPayout).toHaveBeenCalledTimes(2));
  });

  it('khách đã đóng tấm rồi mở lại lúc lệnh bay: lỗi 409 của form cũ không đóng tấm mới', async () => {
    const qc = newClient();
    const refresh = holdRefresh(qc);
    let reject!: (e: unknown) => void;
    vi.mocked(requestPayout).mockReturnValueOnce(new Promise((_, rej) => { reject = rej; }));
    const btn = await sendBtn(qc);
    await act(async () => {
      fireEvent.click(btn);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    await sheetGone();
    const reopened = await openSheet();
    expect(reopened).not.toBe(btn);
    await act(async () => reject(rejectedWith(409, 'Lệnh chuyển khác đang xử lý')));
    await waitFor(() => expect(errorSnackbars()).toHaveLength(1));
    await act(async () => refresh.finish());
    await settle();
    expect(screen.getByRole('button', SEND)).toBe(reopened);
  });
});

describe('Dashboard CTV: câu giải thích tiền nói một lần', () => {
  it('tab Tổng quan có giải thích; tab khác chỉ còn số đang chờ; tiêu đề thẻ dùng chữ giao diện', async () => {
    vi.mocked(getAffiliateDashboard).mockResolvedValue({
      todayCommission: 0, monthCommission: 0, pendingCommission: 30_000, withdrawableCommission: 50_000, autoWalletTransfer: true,
      totalClicks: 0, totalConversions: 0, monthRevenue: 0,
      tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
    } as Awaited<ReturnType<typeof getAffiliateDashboard>>);
    renderPage();
    await screen.findByText(/Đang chờ: 30\.000đ · đơn chưa giao/);
    expect(screen.getByText(/lúc 8:00 sáng/)).toBeInTheDocument();
    openTab('Hoa hồng');
    expect(screen.getByText('Đang chờ: 30.000đ')).toBeInTheDocument();
    expect(screen.queryByText(/lúc 8:00 sáng/)).toBeNull();
    const h2 = await screen.findByRole('heading', { level: 2, name: 'Lịch sử hoa hồng' });
    expect(h2.style.fontFamily).toBe('var(--font-ui)');
  });
});
