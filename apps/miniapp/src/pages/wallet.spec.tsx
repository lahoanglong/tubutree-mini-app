import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openSnackbar: vi.fn(),
  getWallet: vi.fn(),
  getReferral: vi.fn(),
  getLoyalty: vi.fn(),
  getWalletTransactions: vi.fn(),
  shareLink: vi.fn(),
  copyText: vi.fn(),
  features: { cashback: false },
  role: 'CUSTOMER' as string,
}));

vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/wallet', search: '', state: null }),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/account-api', () => ({
  getWallet: mocks.getWallet,
  getReferral: mocks.getReferral,
  getLoyalty: mocks.getLoyalty,
  getWalletTransactions: mocks.getWalletTransactions,
}));
vi.mock('../services/zmp-bridge', () => ({ shareLink: mocks.shareLink }));
vi.mock('../utils/clipboard', () => ({ copyText: mocks.copyText }));
vi.mock('../utils/features', () => ({
  get CASHBACK_ENABLED() {
    return mocks.features.cashback;
  },
}));
vi.mock('../store/auth', () => {
  return {
    useAuthStore: (sel?: (s: { status: string; user: { role: string } }) => unknown) => {
      const state = { status: 'authenticated', user: { role: mocks.role } };
      return sel ? sel(state) : state;
    },
  };
});
vi.mock('../utils/idempotency', () => {
  let n = 0;
  return { newIdempotencyKey: () => `key-${++n}` };
});

import WalletPage from './wallet';

const WALLET = {
  walletBalance: 1_250_000,
  cashbackPending: 45_000,
  commissionApproved: 520_000,
  commissionPending: 30_000,
};
const REFERRAL = {
  referralCode: 'TUBU1234',
  successCount: 2,
  earnedPoints: 20,
  milestones: [{ count: 5, bonusPoints: 50 }],
  nextMilestone: { count: 5, bonusPoints: 50 },
};
const LOYALTY = { pointsBalance: 48_000, pointsConvertedBalance: 2_000, tier: { name: 'Bạc' } };
const TXN_PAGE_1 = {
  data: [
    { id: 't1', delta: 50_000, balanceAfter: 1_250_000, type: 'CASHBACK', reason: null, orderId: null, createdAt: '2026-10-05T07:04:00' },
    { id: 't2', delta: -100_000, balanceAfter: 1_200_000, type: 'WITHDRAW', reason: 'Rút về ngân hàng', orderId: null, createdAt: '2026-10-04T10:00:00' },
  ],
  meta: { page: 1, limit: 2, total: 3 },
};
const TXN_PAGE_2 = {
  data: [{ id: 't3', delta: 10_000, balanceAfter: 1_300_000, type: 'ADJUST', reason: null, orderId: null, createdAt: '2026-10-03T10:00:00' }],
  meta: { page: 2, limit: 2, total: 3 },
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <WalletPage />
    </QueryClientProvider>,
  );
}

function stubLoaded(wallet: object = WALLET, firstPage: object = TXN_PAGE_1) {
  mocks.getWallet.mockResolvedValue(wallet);
  mocks.getReferral.mockResolvedValue(REFERRAL);
  mocks.getLoyalty.mockResolvedValue(LOYALTY);
  mocks.getWalletTransactions.mockImplementation((page: number) => Promise.resolve(page === 1 ? firstPage : TXN_PAGE_2));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.features.cashback = false;
  mocks.role = 'CUSTOMER';
});

describe('WalletPage — hiển thị (hành vi giữ nguyên khi chuyển DS v2)', () => {
  it('có đúng một h1 ở mọi trạng thái: đang tải, lỗi, đã tải (C-114)', async () => {
    mocks.getWallet.mockReturnValue(new Promise(() => {}));
    mocks.getReferral.mockReturnValue(new Promise(() => {}));
    mocks.getLoyalty.mockReturnValue(new Promise(() => {}));
    const loading = renderPage();
    expect(loading.container.querySelectorAll('h1')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ví Tubu');
    loading.unmount();

    vi.clearAllMocks();
    mocks.getWallet.mockRejectedValue(new Error('boom'));
    mocks.getReferral.mockResolvedValue(REFERRAL);
    mocks.getLoyalty.mockResolvedValue(LOYALTY);
    mocks.getWalletTransactions.mockResolvedValue(TXN_PAGE_1);
    const failed = renderPage();
    await screen.findByRole('button', { name: 'Thử lại' });
    expect(failed.container.querySelectorAll('h1')).toHaveLength(1);
    failed.unmount();

    vi.clearAllMocks();
    stubLoaded();
    const loaded = renderPage();
    await screen.findByText('Ví Tubu (số dư khả dụng)');
    expect(loaded.container.querySelectorAll('h1')).toHaveLength(1);
  });

  it('hiện số dư Ví, Điểm Xanh (tổng hai lô), ba nguồn tiền chờ và sao kê đúng số liệu', async () => {
    stubLoaded();
    renderPage();
    expect(await screen.findByText('Ví Tubu (số dư khả dụng)')).toBeInTheDocument();
    expect(screen.getAllByText('1.250.000đ').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Điểm Xanh (đổi giảm giá)')).toBeInTheDocument();
    expect(screen.getByText('50.000 điểm')).toBeInTheDocument();
    expect(screen.getByText('Bạc')).toBeInTheDocument();
    expect(screen.getByText('Hoa hồng đang chờ')).toBeInTheDocument();
    expect(screen.getByText('30.000đ')).toBeInTheDocument();
    expect(screen.getByText('Hoa hồng có thể chuyển vào Ví')).toBeInTheDocument();
    expect(screen.getByText('520.000đ')).toBeInTheDocument();
    expect(screen.getByText('Hoàn tiền đã duyệt, chờ về Ví')).toBeInTheDocument();
    expect(screen.getByText('45.000đ')).toBeInTheDocument();
    expect(await screen.findByText('Hoàn tiền sàn ngoài')).toBeInTheDocument();
    expect(screen.getByText('+50.000đ')).toBeInTheDocument();
    expect(screen.getByText('−100.000đ')).toBeInTheDocument();
    expect(screen.getByText('Số dư 1.200.000đ')).toBeInTheDocument();
  });

  it('Ví âm sau khi thu hồi hoa hồng đơn trả hàng: số dư hiện đúng dấu "-", chú thích nói vì sao âm và việc cần làm, dòng sổ có nhãn tiếng Việt', async () => {
    stubLoaded(
      { ...WALLET, walletBalance: -50_000 },
      {
        data: [{ id: 't9', delta: -80_000, balanceAfter: -50_000, type: 'COMMISSION_REVERSAL', reason: 'Thu hồi hoa hồng đơn TUBU1 (trả hàng)', orderId: null, createdAt: '2026-10-05T07:04:00' }],
        meta: { page: 1, limit: 2, total: 1 },
      },
    );
    renderPage();
    expect(await screen.findByText('Ví Tubu (số dư khả dụng)')).toBeInTheDocument();
    expect(screen.getAllByText('-50.000đ').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Ví đang âm vì hoa hồng của đơn trả hàng đã được thu hồi/)).toBeInTheDocument();
    expect(await screen.findByText('Thu hồi hoa hồng')).toBeInTheDocument();
    expect(screen.getByText('−80.000đ')).toBeInTheDocument();
    expect(screen.getByText('Số dư -50.000đ')).toBeInTheDocument();
  });

  it('Điểm Xanh có phần quy đổi: nói rõ phần không hết hạn dùng ở đâu, không ra tiền (PD-3)', async () => {
    stubLoaded();
    renderPage();
    expect(await screen.findByText('trong đó 2.000 điểm không hết hạn')).toBeInTheDocument();
    expect(
      screen.getByText('Điểm không hết hạn dùng trả đơn hàng tới 100% giá trị hàng và góp quỹ trồng cây. Không rút ra tiền.'),
    ).toBeInTheDocument();
  });

  it('không có điểm quy đổi: không hiện dòng "không hết hạn"', async () => {
    mocks.getWallet.mockResolvedValue(WALLET);
    mocks.getReferral.mockResolvedValue(REFERRAL);
    mocks.getLoyalty.mockResolvedValue({ pointsBalance: 48_000, tier: { name: 'Bạc' } });
    mocks.getWalletTransactions.mockResolvedValue(TXN_PAGE_1);
    renderPage();
    expect(await screen.findByText('48.000 điểm')).toBeInTheDocument();
    expect(screen.queryByText(/không hết hạn/)).toBeNull();
  });

  it('lỗi tải ví KHÔNG hiện 0đ mà báo lỗi kèm Thử lại gọi lại getWallet', async () => {
    mocks.getWallet.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue(WALLET);
    mocks.getReferral.mockResolvedValue(REFERRAL);
    mocks.getLoyalty.mockResolvedValue(LOYALTY);
    mocks.getWalletTransactions.mockResolvedValue(TXN_PAGE_1);
    renderPage();
    const retry = await screen.findByRole('button', { name: 'Thử lại' });
    expect(screen.queryByText('Ví Tubu (số dư khả dụng)')).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText('Ví Tubu (số dư khả dụng)')).toBeInTheDocument();
  });

  it('điểm Xanh chưa về (đang tải hoặc lỗi): thẻ KHÔNG hiện "0 điểm", chỉ hiện "—"; số về rồi mới hiện số', async () => {
    stubLoaded();
    let resolveLoyalty: (v: object) => void = () => undefined;
    mocks.getLoyalty.mockReturnValue(new Promise((r) => { resolveLoyalty = r; }));
    renderPage();
    expect(await screen.findByText('Ví Tubu (số dư khả dụng)')).toBeInTheDocument();
    expect(screen.queryByText('0 điểm')).toBeNull();
    resolveLoyalty(LOYALTY);
    expect(await screen.findByText('50.000 điểm')).toBeInTheDocument();
  });

  it('lỗi tải điểm Xanh: không hiện "0 điểm"', async () => {
    stubLoaded();
    mocks.getLoyalty.mockRejectedValue(new Error('mất mạng'));
    renderPage();
    expect(await screen.findByText('Ví Tubu (số dư khả dụng)')).toBeInTheDocument();
    await waitFor(() => expect(mocks.getLoyalty).toHaveBeenCalled());
    expect(screen.queryByText('0 điểm')).toBeNull();
  });

  it('sao kê phân trang: "Xem thêm" nạp trang 2', async () => {
    stubLoaded();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => expect(mocks.getWalletTransactions).toHaveBeenCalledWith(2));
    expect(await screen.findByText('Điều chỉnh')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  });

  it('"Xem thêm" lỗi: các dòng đã tải ở lại và có lời báo, không thay cả danh sách bằng thẻ lỗi', async () => {
    stubLoaded();
    mocks.getWalletTransactions.mockImplementation((page: number) => (page === 1 ? Promise.resolve(TXN_PAGE_1) : Promise.reject(new Error('mất mạng'))));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));
    expect(await screen.findByText('Không tải thêm được lịch sử. Bạn thử lại nhé.')).toBeInTheDocument();
    expect(screen.getAllByText('Số dư 1.200.000đ')).toHaveLength(1);
  });

  it('sao kê phân trang theo con trỏ: trang 2 gửi nextCursor của trang 1, dòng mới chen đầu không làm lặp dòng', async () => {
    stubLoaded();
    const t2 = TXN_PAGE_1.data[1]!;
    mocks.getWalletTransactions.mockImplementation((page: number, _limit?: number, cursor?: string) =>
      Promise.resolve(
        cursor === 'cur-1'
          ? { data: [t2, TXN_PAGE_2.data[0]], meta: { page: 2, limit: 2, total: 4, nextCursor: null } }
          : { ...TXN_PAGE_1, meta: { ...TXN_PAGE_1.meta, nextCursor: 'cur-1' } },
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => expect(mocks.getWalletTransactions).toHaveBeenCalledWith(2, 20, 'cur-1'));
    expect(await screen.findByText('Điều chỉnh')).toBeInTheDocument();
    expect(screen.getAllByText('Số dư 1.200.000đ')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  });

  it('sao kê phân trang theo số trang: có biến động mới chen vào giữa hai lần tải thì dòng cuối trang 1 lặp lại ở đầu trang 2 — mỗi dòng chỉ hiện một lần, không cảnh báo key trùng', async () => {
    stubLoaded();
    const t2 = TXN_PAGE_1.data[1]!;
    mocks.getWalletTransactions.mockImplementation((page: number) =>
      Promise.resolve(page === 1 ? TXN_PAGE_1 : { data: [t2, TXN_PAGE_2.data[0]], meta: { page: 2, limit: 2, total: 4 } }),
    );
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));
      expect(await screen.findByText('Điều chỉnh')).toBeInTheDocument();
      expect(screen.getAllByText('Số dư 1.200.000đ')).toHaveLength(1);
      expect(errors.mock.calls.filter((c) => /same key|unique "key"/.test(String(c[0])))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('sao kê trống → báo chưa có biến động', async () => {
    stubLoaded();
    mocks.getWalletTransactions.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    renderPage();
    expect(await screen.findByText('Chưa có biến động nào trong Ví.')).toBeInTheDocument();
  });
});

describe('WalletPage — điều hướng', () => {
  it('thẻ Điểm Xanh mở /loyalty; "Chuyển vào Ví" mở /affiliate khi hoa hồng đã duyệt > 0', async () => {
    stubLoaded();
    renderPage();
    fireEvent.click(await screen.findByText('Điểm Xanh (đổi giảm giá)'));
    expect(mocks.navigate).toHaveBeenCalledWith('/loyalty');
    fireEvent.click(screen.getByText('Hoa hồng có thể chuyển vào Ví'));
    expect(mocks.navigate).toHaveBeenCalledWith('/affiliate');
  });

  it('"Hoa hồng đang chờ" cùng câu với trang CTV, có tiền chờ thì chạm mở tab Hoa hồng; bằng 0 thì không bấm được (R-60)', async () => {
    stubLoaded();
    renderPage();
    expect(await screen.findByText('đơn chưa giao hoặc trong thời gian đổi/trả')).toBeInTheDocument();
    expect(screen.queryByText('Hoa hồng chờ duyệt')).toBeNull();
    fireEvent.click(screen.getByText('Hoa hồng đang chờ'));
    expect(mocks.navigate).toHaveBeenCalledWith('/affiliate?tab=commission');
    mocks.navigate.mockClear();
  });

  it('hoa hồng đang chờ = 0 → thẻ không bấm được, không có gợi ý "Xem chi tiết"', async () => {
    stubLoaded({ ...WALLET, commissionPending: 0 });
    renderPage();
    await screen.findByText('Hoa hồng đang chờ');
    expect(screen.queryByText(/Xem chi tiết/)).toBeNull();
    fireEvent.click(screen.getByText('Hoa hồng đang chờ'));
    expect(mocks.navigate).not.toHaveBeenCalledWith('/affiliate?tab=commission');
  });

  it('hạng dài không đẩy vỡ thẻ Điểm Xanh: nhãn hạng bị cắt bằng dấu ba chấm trong khung của thẻ (R-139)', async () => {
    const longTier = 'Đại Thụ Xanh Thượng Hạng Vĩnh Cửu Của Rừng Già';
    stubLoaded();
    mocks.getLoyalty.mockResolvedValue({ pointsBalance: 48_000, tier: { name: longTier } });
    renderPage();
    const badge = await screen.findByText(longTier);
    expect(badge.style.overflow).toBe('hidden');
    expect(badge.style.textOverflow).toBe('ellipsis');
    expect(badge.style.maxWidth).toBe('100%');
  });

  it('hoa hồng đã duyệt = 0 → thẻ không bấm được, không có gợi ý "Chuyển vào Ví"', async () => {
    stubLoaded({ ...WALLET, commissionApproved: 0 });
    renderPage();
    await screen.findByText('Hoa hồng có thể chuyển vào Ví');
    expect(screen.queryByText(/Chuyển vào Ví/)).toBeNull();
    fireEvent.click(screen.getByText('Hoa hồng có thể chuyển vào Ví'));
    expect(mocks.navigate).not.toHaveBeenCalledWith('/affiliate');
  });

});

describe('WalletPage — số Điểm Xanh không gãy dòng (D6-11)', () => {
  it('số điểm không xuống dòng và hạng thành viên nằm dưới số, không chen vào hàng làm cột số hẹp lại', async () => {
    stubLoaded();
    renderPage();
    const points = await screen.findByText('50.000 điểm');
    expect(points.style.whiteSpace).toBe('nowrap');
    const column = points.parentElement as HTMLElement;
    expect(column.contains(screen.getByText('Bạc'))).toBe(true);
    expect(column.style.minWidth).toBe('0px');
  });
});

describe('WalletPage — xu đã gộp vào Điểm Xanh, không còn đường vào TubuXu (Q-26, PD-3)', () => {
  it('không còn nút/sheet đổi Ví sang xu, thẻ TubuXu hay mẹo ×1.2', async () => {
    stubLoaded();
    renderPage();
    await screen.findByText('Ví Tubu (số dư khả dụng)');
    expect(screen.queryByRole('button', { name: /Đổi/ })).toBeNull();
    expect(screen.queryByText(/TubuXu/)).toBeNull();
    expect(screen.queryByText(/×1[.,]2/)).toBeNull();
    expect(document.body.textContent ?? '').not.toMatch(/(?<![\p{L}_])xu(?![\p{L}_])/iu);
  });

  it('Mời bạn nằm ở trang Cá nhân, không còn trong Ví: Ví không hiện khối mời bạn và không gọi /me/referral', async () => {
    stubLoaded();
    renderPage();
    await screen.findByText('Ví Tubu (số dư khả dụng)');
    expect(mocks.getReferral).not.toHaveBeenCalled();
    expect(screen.queryByText('Mời bạn — nhận Điểm Xanh')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chia sẻ' })).toBeNull();
  });

  it('Ví 0đ và chưa có biến động: nói tiền vào Ví từ đâu, không lặp thêm khối Mẹo', async () => {
    stubLoaded({ ...WALLET, walletBalance: 0 }, { data: [], meta: { page: 1, limit: 20, total: 0 } });
    renderPage();
    const note = await screen.findByText('Tiền hoàn đơn và hoa hồng CTV về Ví Tubu, dùng để trả đơn trên website.');
    expect(note.textContent).not.toMatch(/rút|ngân hàng/i);
    expect(screen.queryByText(/Mẹo:/)).toBeNull();
  });

  it('Ví 0đ nhưng đã có biến động: giữ chú thích cũ và khối Mẹo', async () => {
    stubLoaded({ ...WALLET, walletBalance: 0 });
    renderPage();
    expect(await screen.findByText(/Mẹo:/)).toBeInTheDocument();
    expect(screen.queryByText(/về Ví Tubu, dùng để trả đơn/)).toBeNull();
  });

  it('mẹo dưới ví nói đúng việc Ví làm được: trả đơn, không nhắc rút ra ngân hàng', async () => {
    stubLoaded();
    renderPage();
    const tip = await screen.findByText(/Mẹo:/);
    expect(tip.textContent).toBe('Mẹo: tiền hoàn đơn và hoa hồng CTV vào Ví Tubu, dùng trả đơn sau ở bước thanh toán trên website.');
    expect(tip.textContent).not.toMatch(/rút|ngân hàng|3\.000đ/i);
  });

  it('không còn nút hay sheet rút về ngân hàng (chính sách Zalo 4.5)', async () => {
    stubLoaded();
    renderPage();
    await screen.findByText('Ví Tubu (số dư khả dụng)');
    expect(screen.queryByRole('button', { name: /Rút/ })).toBeNull();
    expect(screen.queryByText(/ngân hàng/i, { selector: 'button, a, label' })).toBeNull();
  });

});

describe('WalletPage — vùng chạm >= 44px, nhãn form và biểu tượng (C-076, C-113)', () => {
  it('thẻ Điểm Xanh bấm được bằng bàn phím (role=button, Enter mở /loyalty)', async () => {
    stubLoaded();
    renderPage();
    const row = (await screen.findByText('Điểm Xanh (đổi giảm giá)')).closest('[role="button"]') as HTMLElement | null;
    expect(row).not.toBeNull();
    fireEvent.keyDown(row!, { key: 'Enter' });
    expect(mocks.navigate).toHaveBeenCalledWith('/loyalty');
    expect(within(row!).getByText('Bạc')).toBeInTheDocument();
  });

});

describe('WalletPage — ẩn lối vào Hoàn tiền sàn ngoài (C-086, Q-15)', () => {
  it('chú thích dưới số dư không mời khách kiếm tiền từ hoàn tiền sàn ngoài', async () => {
    stubLoaded();
    renderPage();
    const caption = await screen.findByText(/Tiền thật từ hoa hồng/);
    expect(caption.textContent).toBe('Tiền thật từ hoa hồng — dùng để trả tiền hàng trên website.');
  });

  it('hết khoản đã duyệt chờ về Ví: không còn thẻ "Hoàn tiền đã duyệt, chờ về Ví"', async () => {
    stubLoaded({ ...WALLET, cashbackPending: 0 });
    renderPage();
    await screen.findByText('Hoa hồng đang chờ');
    expect(screen.queryByText('Hoàn tiền đã duyệt, chờ về Ví')).toBeNull();
  });

  it('còn khoản đã duyệt chờ về Ví: vẫn hiện số tiền của khách', async () => {
    stubLoaded();
    renderPage();
    expect(await screen.findByText('Hoàn tiền đã duyệt, chờ về Ví')).toBeInTheDocument();
    expect(screen.getByText('45.000đ')).toBeInTheDocument();
  });

  it('sao kê cũ vẫn gọi đúng tên loại giao dịch CASHBACK', async () => {
    stubLoaded();
    renderPage();
    expect(await screen.findByText('Hoàn tiền sàn ngoài')).toBeInTheDocument();
  });

  describe('khi bật cờ CASHBACK_ENABLED', () => {
    beforeEach(() => {
      mocks.features.cashback = true;
    });

    it('chú thích nhắc lại hoàn tiền sàn ngoài; thẻ chờ về Ví hiện cả khi 0đ', async () => {
      stubLoaded({ ...WALLET, cashbackPending: 0, walletBalance: 0 });
      renderPage();
      expect((await screen.findByText(/Tiền thật từ hoa hồng/)).textContent).toMatch(/hoàn tiền sàn ngoài/);
      expect(screen.getByText('Hoàn tiền đã duyệt, chờ về Ví')).toBeInTheDocument();
    });
  });
});

describe('WalletPage — khách thường (R6-BUYER-13)', () => {
  const PLAIN_WALLET = { ...WALLET, commissionApproved: 0, commissionPending: 0, cashbackPending: 0 };
  const REFUND_TXNS = {
    data: [
      { id: 'r1', delta: 40_000, balanceAfter: 90_000, type: 'ORDER_REFUND', reason: 'Hoàn tiền trả hàng đơn TT001', orderId: null, createdAt: '2026-10-05T07:04:00' },
      { id: 'r2', delta: 50_000, balanceAfter: 50_000, type: 'ORDER_REFUND', reason: 'Hoàn tiền đơn TT002', orderId: 'o2', createdAt: '2026-10-04T07:04:00' },
      { id: 'r3', delta: -20_000, balanceAfter: 0, type: 'ORDER_PAY', reason: 'Thanh toán đơn TT003', orderId: 'o3', createdAt: '2026-10-03T07:04:00' },
    ],
    meta: { page: 1, limit: 20, total: 3 },
  };

  it('không phải CTV và chưa có hoa hồng: ẩn hai thẻ hoa hồng, mô tả nói về thanh toán đơn', async () => {
    stubLoaded(PLAIN_WALLET, REFUND_TXNS);
    renderPage();
    expect(await screen.findByText('Dùng để trả tiền hàng ở bước thanh toán trên website')).toBeInTheDocument();
    expect(screen.queryByText('Hoa hồng đang chờ')).toBeNull();
    expect(screen.queryByText('Hoa hồng có thể chuyển vào Ví')).toBeNull();
    expect(screen.queryByText(/Tiền thật từ hoa hồng/)).toBeNull();
  });

  it('CTV hoặc đại lý vẫn thấy khối hoa hồng dù đang 0đ', async () => {
    for (const role of ['AFFILIATE', 'DEALER']) {
      mocks.role = role;
      stubLoaded(PLAIN_WALLET, REFUND_TXNS);
      const view = renderPage();
      expect(await screen.findByText('Hoa hồng đang chờ')).toBeInTheDocument();
      expect(screen.getByText('Hoa hồng có thể chuyển vào Ví')).toBeInTheDocument();
      view.unmount();
    }
  });

  it('lịch sử đặt tiêu đề theo nguồn chắc chắn: trả hàng một phần, thanh toán đơn; hoàn còn lại giữ "Hoàn tiền đơn hàng"', async () => {
    stubLoaded(PLAIN_WALLET, REFUND_TXNS);
    renderPage();
    expect(await screen.findByText('Hoàn tiền trả hàng')).toBeInTheDocument();
    expect(screen.queryByText('Hoàn tiền huỷ đơn')).toBeNull();
    expect(screen.getByText('Hoàn tiền đơn hàng')).toBeInTheDocument();
    expect(screen.getByText('Thanh toán đơn')).toBeInTheDocument();
  });
});

describe('WalletPage — "Xem thêm" khoá chạm đúp, onPress trả Promise (W88A)', () => {
  const stubSecondPageHeld = () => {
    stubLoaded();
    let release!: (v: unknown) => void;
    mocks.getWalletTransactions.mockImplementation((page: number) =>
      page === 1 ? Promise.resolve(TXN_PAGE_1) : new Promise((r) => (release = r)),
    );
    return { release: (v: unknown) => release(v) };
  };
  const page2Calls = () => mocks.getWalletTransactions.mock.calls.filter(([p]) => p === 2).length;

  it('hai cú chạm sát nhau trong cùng một khung hình chỉ tải trang 2 một lần; nút báo bận, trang về thì mỗi dòng hiện một lần', async () => {
    const held = stubSecondPageHeld();
    renderPage();
    const more = await screen.findByRole('button', { name: 'Xem thêm' });
    await act(async () => {
      fireEvent.click(more);
      fireEvent.click(more);
    });
    expect(page2Calls()).toBe(1);
    await waitFor(() => expect(more).toHaveAttribute('aria-busy', 'true'));
    await act(async () => held.release(TXN_PAGE_2));
    expect(await screen.findAllByText('Điều chỉnh')).toHaveLength(1);
    expect(page2Calls()).toBe(1);
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  });

  it('hai cú chạm ở hai lượt act liên tiếp, lúc React chưa kịp nhận isFetchingNextPage từ query-core (đo được: không có khoá của Button thì gọi hai lần), vẫn chỉ tải một lần', async () => {
    const held = stubSecondPageHeld();
    renderPage();
    const more = await screen.findByRole('button', { name: 'Xem thêm' });
    await act(async () => {
      fireEvent.click(more);
    });
    await act(async () => {
      fireEvent.click(more);
    });
    expect(page2Calls()).toBe(1);
    await act(async () => held.release(TXN_PAGE_2));
    expect(await screen.findAllByText('Điều chỉnh')).toHaveLength(1);
  });
});
