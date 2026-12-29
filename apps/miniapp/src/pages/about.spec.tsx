import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  getPublicConfig: vi.fn(),
  logout: vi.fn(),
  openSnackbar: vi.fn(),
  callPhone: vi.fn(),
  openExternal: vi.fn(),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  Sheet: ({ visible, children }: { visible: boolean; children: ReactNode }) => (visible ? <div>{children}</div> : null),
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/about', search: '', state: null }),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/api', () => ({ api: { get: mocks.apiGet }, getErrorMessage: () => 'lỗi', getLoadErrorMessage: () => 'lỗi' }));
vi.mock('../services/shop-api', () => ({ getPublicConfig: mocks.getPublicConfig }));
vi.mock('../services/zmp-bridge', () => ({ hasOA: false, openOAChat: vi.fn(), callPhone: mocks.callPhone, openExternal: mocks.openExternal }));
vi.mock('../store/auth', () => ({ useAuthStore: () => ({ logout: mocks.logout }) }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import AboutPage from './about';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><AboutPage /></QueryClientProvider>);
}

const SUPPORT = { hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null };

describe('Trang Về Tubu Tree (C-019)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPublicConfig.mockResolvedValue({ freeshipThreshold: 200000, support: SUPPORT });
    mocks.apiGet.mockImplementation(async (url: string) => {
      if (url === '/faqs') {
        return { data: [{ id: 'f1', category: 'Vận chuyển', question: 'Bao lâu thì nhận hàng?', answer: '2-4 ngày.' }] };
      }
      throw new Error(`unexpected ${url}`);
    });
  });

  it('hotline/email lấy từ cấu hình, không còn số mẫu 1900 1234; chưa có Zalo OA thì ẩn dòng', async () => {
    renderPage();
    expect(await screen.findByText('0984 606 774')).toBeInTheDocument();
    expect(screen.getByText('tubutree@gmail.com')).toBeInTheDocument();
    expect(screen.queryByText('Zalo OA')).toBeNull();
    expect(document.body.textContent).not.toMatch(/1900 1234|hotro@tubutree\.com/);
  });

  it('FAQ hiển thị từ FAQ admin (GET /faqs), nhóm lọc theo danh mục admin', async () => {
    renderPage();
    expect(await screen.findByText('Bao lâu thì nhận hàng?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vận chuyển' })).toBeInTheDocument();
    expect(mocks.apiGet).toHaveBeenCalledWith('/faqs');
    expect(screen.queryByText('Tubu Tree bán những gì?')).toBeNull();
  });

  it('admin chưa nhập FAQ → dùng bản dự phòng, câu thanh toán không còn ZaloPay', async () => {
    mocks.apiGet.mockResolvedValue({ data: [] });
    renderPage();
    expect(await screen.findByText('Tubu Tree bán những gì?')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('ZaloPay');
  });

  // D5-10: bản dự phòng đọc số từ cấu hình công khai, không còn "10.000đ", "20%", "12 tháng", "7 ngày" viết cứng.
  it('FAQ dự phòng: câu Điểm Xanh và đổi/trả nói đúng số trong cấu hình admin đặt', async () => {
    mocks.apiGet.mockResolvedValue({ data: [] });
    mocks.getPublicConfig.mockResolvedValue({
      support: SUPPORT,
      loyalty: { earnPct: 3, vndPerPoint: 33, vndPerPointRedeem: 1_000, maxRedeemPct: 0.3, pointExpireMonths: 6 },
      returnWindowDays: 14,
    });
    renderPage();
    await waitFor(() => expect(mocks.getPublicConfig).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: /Điểm Xanh là gì/ }));
    expect(await screen.findByText(/Mỗi đơn đã giao tích 3% tiền hàng thành Điểm Xanh\. 1 Điểm Xanh đổi 1\.000đ khi thanh toán, tối đa 30% giá trị đơn\. Điểm có hạn 6 tháng\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Chính sách đổi\/trả/ }));
    expect(await screen.findByText(/trong vòng 14 ngày từ khi nhận/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/10\.000đ|tối đa 20%|12 tháng|7 ngày/);
  });

  it('FAQ dự phòng khi cấu hình không có số: không hiện con số mặc định thay cho số thật', async () => {
    mocks.apiGet.mockResolvedValue({ data: [] });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Điểm Xanh là gì/ }));
    expect(await screen.findByText(/Mỗi đơn đã giao được tích Điểm Xanh\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/10\.000đ|tối đa 20%|12 tháng/);
  });

  it('admin để trống hết liên hệ → ẩn cả khối Hỗ trợ', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: { hotline: null, email: null, zaloOaName: null } });
    renderPage();
    await waitFor(() => expect(mocks.getPublicConfig).toHaveBeenCalled());
    await screen.findByText('Câu hỏi thường gặp');
    expect(screen.queryByText('Hỗ trợ khách hàng')).toBeNull();
  });
});

describe('Liên hệ hỗ trợ (Q-17)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiGet.mockResolvedValue({ data: [] });
  });

  it('có tên Zalo OA thì hiện dòng Zalo OA giữa Hotline và Email', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: { ...SUPPORT, zaloOaName: 'Tubu Tree OA' } });
    renderPage();
    expect(await screen.findByText('Tubu Tree OA')).toBeInTheDocument();
    expect(screen.getAllByText(/^(Hotline|Zalo OA|Email)$/).map((n) => n.textContent)).toEqual(['Hotline', 'Zalo OA', 'Email']);
  });

  it('chỉ có email thì chỉ hiện dòng Email (dòng chưa có giá trị thì ẩn)', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: { hotline: null, email: 'tubutree@gmail.com', zaloOaName: null } });
    renderPage();
    expect(await screen.findByText('tubutree@gmail.com')).toBeInTheDocument();
    expect(screen.queryByText('Hotline')).toBeNull();
    expect(screen.queryByText('Zalo OA')).toBeNull();
  });

  it('hotline toàn khoảng trắng từ cấu hình không để lại dòng Hotline trống', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: { hotline: '   ', email: 'tubutree@gmail.com', zaloOaName: null } });
    renderPage();
    await screen.findByText('tubutree@gmail.com');
    expect(screen.queryByText('Hotline')).toBeNull();
  });
});

describe('Liên hệ hỗ trợ khi /config/public lỗi và gọi hotline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiGet.mockResolvedValue({ data: [] });
  });

  it('/config/public lỗi → vẫn hiện hotline và email mặc định Q-17', async () => {
    mocks.getPublicConfig.mockRejectedValue(new Error('429'));
    renderPage();
    expect(await screen.findByText('Hỗ trợ khách hàng')).toBeInTheDocument();
    expect(screen.getByText('0984 606 774')).toBeInTheDocument();
    expect(screen.getByText('tubutree@gmail.com')).toBeInTheDocument();
    expect(screen.queryByText('Zalo OA')).toBeNull();
  });

  it('chạm dòng Hotline mở cuộc gọi, vùng chạm >= 44px', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT });
    renderPage();
    const btn = await screen.findByRole('button', { name: /Hotline/ });
    expect(btn.style.minHeight).toBe('44px');
    fireEvent.click(btn);
    expect(mocks.callPhone).toHaveBeenCalledWith('0984 606 774');
  });

  it('hai cú chạm cùng nhịp khi cuộc gọi còn treo: chỉ gọi một lần; xong thì chạm lại được', async () => {
    let finish!: () => void;
    mocks.callPhone.mockReturnValueOnce(new Promise<void>((r) => (finish = r)));
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT });
    renderPage();
    const btn = await screen.findByRole('button', { name: /Hotline/ });
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(mocks.callPhone).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
    });
    fireEvent.click(btn);
    expect(mocks.callPhone).toHaveBeenCalledTimes(2);
  });
});

describe('Trang Về Tubu Tree — DS v2 (C-076, C-114)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT });
    mocks.apiGet.mockResolvedValue({
      data: [
        { id: 'f1', category: 'Vận chuyển', question: 'Bao lâu thì nhận hàng?', answer: '2-4 ngày.' },
        { id: 'f2', category: 'Vận chuyển', question: 'Phí ship bao nhiêu?', answer: 'Miễn phí từ 200k.' },
        { id: 'f3', category: 'Đổi trả', question: 'Đổi hàng thế nào?', answer: 'Trong 7 ngày.' },
      ],
    });
  });

  it('đúng một h1 "Về Tubu Tree"; các khối nội dung là h2', async () => {
    renderPage();
    await screen.findByText('Bao lâu thì nhận hàng?');
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Về Tubu Tree']);
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(h2).toEqual(expect.arrayContaining(['Sống Xanh An Lành', 'Câu hỏi thường gặp', 'Hỗ trợ khách hàng', 'Điều khoản & Chính sách']));
  });

  it('câu hỏi là nút có aria-expanded: câu đầu mở sẵn, mở câu khác thì câu cũ gập', async () => {
    renderPage();
    const q1 = await screen.findByRole('button', { name: /Bao lâu thì nhận hàng\?/ });
    const q2 = screen.getByRole('button', { name: /Phí ship bao nhiêu\?/ });
    expect(q1).toHaveAttribute('aria-expanded', 'true');
    expect(q2).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('2-4 ngày.')).toBeInTheDocument();
    expect(screen.queryByText('Miễn phí từ 200k.')).toBeNull();
    fireEvent.click(q2);
    expect(q2).toHaveAttribute('aria-expanded', 'true');
    expect(q1).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Miễn phí từ 200k.')).toBeInTheDocument();
    fireEvent.click(q2);
    expect(q2).toHaveAttribute('aria-expanded', 'false');
  });

  it('chọn nhóm lọc → chỉ còn câu hỏi của nhóm và gập hết câu đang mở', async () => {
    renderPage();
    await screen.findByText('Bao lâu thì nhận hàng?');
    const chip = screen.getByRole('button', { name: 'Đổi trả' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Bao lâu thì nhận hàng?')).toBeNull();
    expect(screen.getByRole('button', { name: /Đổi hàng thế nào\?/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('dòng chính sách mở nội dung ngay trong app, "Đã hiểu" đóng lại', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chính sách đổi trả/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Chính sách đổi trả' })).toBeInTheDocument();
    await screen.findByText(/Thời hạn đổi trả/);
    fireEvent.click(screen.getByRole('button', { name: 'Đã hiểu' }));
    await waitFor(() => expect(screen.queryByText(/Thời hạn đổi trả/)).toBeNull());
  });

  it('chưa duyệt: bản nháp đọc số ngày từ vars của endpoint, có biển BẢN NHÁP (D8-4)', async () => {
    mocks.apiGet.mockImplementation(async (url: string) =>
      url === '/config/legal/doi-tra' ? { data: { content: null, vars: { returnWindowDays: 14, legalName: 'Công ty Tubu' } } } : { data: [] },
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chính sách đổi trả/ }));
    expect(await screen.findByTestId('legal-draft-banner')).toHaveTextContent('BẢN NHÁP — chờ Tubu Tree duyệt');
    const body = screen.getByTestId('legal-markdown');
    expect(body.textContent).toContain('trong vòng 14 ngày');
    expect(body.textContent).toContain('Đơn vị vận hành: Công ty Tubu');
    expect(body.textContent).toContain('hư hỏng, đổ vỡ');
    expect(body.textContent).toContain('Tubu Tree chịu phí vận chuyển đổi trả');
  });

  it('bản nháp đổi trả nói đúng kênh hoàn: Ví Tubu hoặc tài khoản ngân hàng khách chọn (D8-4)', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chính sách đổi trả/ }));
    expect((await screen.findByTestId('legal-markdown')).textContent).toMatch(
      /về Ví Tubu ngay khi yêu cầu được duyệt, hoặc về tài khoản ngân hàng bạn chọn/,
    );
  });

  it('không còn nút Xoá tài khoản và Đăng xuất ở trang Về Tubu Tree (chỉ có ở Cài đặt)', async () => {
    renderPage();
    await screen.findByText('Câu hỏi thường gặp');
    expect(screen.queryByRole('button', { name: 'Xoá tài khoản' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Đăng xuất' })).toBeNull();
  });

  it('đang tải FAQ: chưa hiện bản dự phòng (tránh nháy sang nội dung khác)', async () => {
    mocks.apiGet.mockReturnValue(new Promise(() => {}));
    renderPage();
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('/faqs'));
    expect(screen.queryByText('Tubu Tree bán những gì?')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Câu hỏi thường gặp' })).toBeInTheDocument();
  });
});

describe('Điều khoản & Chính sách hiện trong app, không mở web (Zalo 4.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT });
    mocks.apiGet.mockResolvedValue({ data: [] });
  });

  it.each([
    ['Điều khoản sử dụng', 'dieu-khoan'],
    ['Chính sách bảo mật', 'bao-mat'],
    ['Chính sách đổi trả', 'doi-tra'],
    ['Chính sách vận chuyển', 'van-chuyen'],
    ['Chính sách và hình thức thanh toán', 'thanh-toan'],
  ])('"%s": sheet gọi /config/legal/%s, hiện nội dung đã duyệt, không có nút mở web', async (label, slug) => {
    mocks.apiGet.mockImplementation(async (url: string) => {
      if (url === `/config/legal/${slug}`) return { data: { content: `## Mục 1\nNội dung đã duyệt của ${slug}` } };
      return { data: [] };
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(label) }));
    expect(await screen.findByText(`Nội dung đã duyệt của ${slug}`)).toBeInTheDocument();
    expect(screen.getByText('Mục 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /trên web/ })).toBeNull();
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });

  it('admin chưa nhập nội dung: hiện bản tóm tắt kèm biển BẢN NHÁP và địa chỉ bản đầy đủ (chỉ chữ, không mở web)', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chính sách vận chuyển/ }));
    expect(await screen.findByTestId('legal-draft-banner')).toHaveTextContent('bản đầy đủ đăng tại tubutree.com/chinh-sach/van-chuyen');
    expect(screen.getByText('1. Phạm vi giao hàng')).toBeInTheDocument();
    expect(screen.getByTestId('legal-markdown').textContent).toContain('Bản đầy đủ đăng tại tubutree.com/chinh-sach/van-chuyen.');
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });

  it('đủ năm mục chính sách, theo thứ tự', async () => {
    renderPage();
    await screen.findByText('Điều khoản & Chính sách');
    const labels = ['Điều khoản sử dụng', 'Chính sách bảo mật', 'Chính sách đổi trả', 'Chính sách vận chuyển', 'Chính sách và hình thức thanh toán'];
    const rows = labels.map((l) => screen.getByRole('button', { name: new RegExp(l) }));
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.compareDocumentPosition(rows[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('bản nháp chính sách thanh toán: nêu COD, VietQR, Ví Tubu và thương nhân đã đăng ký (tên, MST, địa chỉ)', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chính sách và hình thức thanh toán/ }));
    expect(await screen.findByTestId('legal-draft-banner')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Chính sách và hình thức thanh toán' })).toBeInTheDocument();
    expect(document.body.textContent).toContain('Thanh toán khi nhận hàng (COD)');
    expect(document.body.textContent).toContain('VietQR');
    expect(document.body.textContent).toContain('Đơn vị vận hành: CÔNG TY TNHH TUBU TREE');
    expect(document.body.textContent).toContain('Mã số thuế: 0319585995');
    expect(document.body.textContent).not.toContain('[Tên công ty]');
  });

  it('bản nháp chính sách vận chuyển có tiểu mục "Chính sách kiểm hàng khi nhận hàng"', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chính sách vận chuyển/ }));
    expect(await screen.findByText('Chính sách kiểm hàng khi nhận hàng')).toBeInTheDocument();
  });

  it('liên kết nội bộ /chinh-sach/<loại> trong bản nháp mở popup chính sách đó, không mở web', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Điều khoản sử dụng/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Chính sách vận chuyển' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Chính sách vận chuyển' })).toBeInTheDocument();
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });

  it('đang tải hiện khung chờ', async () => {
    mocks.apiGet.mockImplementation((url: string) =>
      url.startsWith('/config/legal/') ? new Promise(() => {}) : Promise.resolve({ data: [] }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Điều khoản sử dụng/ }));
    expect(await screen.findByTestId('policy-loading')).toBeInTheDocument();
  });

  it('lỗi mạng: báo lỗi và có nút Thử lại', async () => {
    mocks.apiGet.mockImplementation(async (url: string) => {
      if (url.startsWith('/config/legal/')) throw new Error('x');
      return { data: [] };
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Điều khoản sử dụng/ }));
    expect(await screen.findByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
  });

  it('lỗi mạng: vẫn hiện bản tóm tắt với đơn vị vận hành đã đăng ký và hotline, không có biển BẢN NHÁP, không in số mặc định như thể đang áp dụng', async () => {
    mocks.apiGet.mockImplementation(async (url: string) => {
      if (url.startsWith('/config/legal/')) throw new Error('x');
      return { data: [] };
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Chính sách đổi trả/ }));
    await screen.findByRole('button', { name: 'Thử lại' });
    const body = screen.getByTestId('legal-markdown').textContent ?? '';
    expect(body).toContain('Thời hạn đổi trả đang áp dụng ghi trong bản đầy đủ tại');
    expect(body).not.toMatch(/trong vòng \d+ ngày|\d+\.000đ/);
    expect(body).toContain('Đơn vị vận hành: CÔNG TY TNHH TUBU TREE');
    expect(body).toContain('Mã số thuế: 0319585995');
    expect(body).toContain(`Hotline: ${SUPPORT.hotline}`);
    expect(screen.queryByTestId('legal-draft-banner')).toBeNull();
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });

  it('nút "Đã hiểu" đóng sheet và không mở web', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Điều khoản sử dụng/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Đã hiểu' }));
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });
});

describe('Đơn vị vận hành trên trang Về Tubu Tree', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiGet.mockResolvedValue({ data: [] });
  });

  it('chưa nhập thì nêu thương nhân đã đăng ký của Tubu Tree và KHÔNG có huy hiệu Bộ Công Thương', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { legalName: null, taxCode: null, address: null, bctNoticeUrl: null } });
    renderPage();
    expect(await screen.findByText('Đơn vị vận hành: CÔNG TY TNHH TUBU TREE · MST 0319585995 · Số 33, đường 1B, phường Long Bình, Thành phố Hồ Chí Minh')).toBeInTheDocument();
    expect(screen.queryByText('Đã thông báo Bộ Công Thương')).toBeNull();
  });

  it('huy hiệu BCT: nhãn chủ điền thay chữ cũ; ảnh chỉ hiện khi API gửi ảnh cùng link xác nhận', async () => {
    const company = { legalName: 'Công ty TNHH Tubu', taxCode: '0312345678', address: null };
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { ...company, bctNoticeUrl: 'https://online.gov.vn/Home/WebDetails/123', bctNoticeLabel: 'Đã thông báo website thương mại điện tử', bctBadgeImageUrl: 'https://online.gov.vn/Content/logo-bct.png' } });
    const { container, unmount } = renderPage();
    expect(await screen.findByText('Đã thông báo website thương mại điện tử')).toBeInTheDocument();
    expect(screen.queryByText('Đã thông báo Bộ Công Thương')).toBeNull();
    expect(container.querySelector('[data-testid="about-bct-badge-image"]')).not.toBeNull();
    unmount();
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { ...company, bctNoticeUrl: 'https://online.gov.vn/Home/AppDetail/9', bctBadgeImageUrl: 'https://online.gov.vn/Content/logo-bct.png' } });
    const second = renderPage();
    expect(await screen.findByText('Đã thông báo Bộ Công Thương')).toBeInTheDocument();
    expect(second.container.querySelector('[data-testid="about-bct-badge-image"]')).toBeNull();
  });

  it.each([
    ['rỗng', ''],
    ['http không mã hoá', 'http://online.gov.vn/x'],
    ['tên miền lạ', 'https://example.com/online.gov.vn'],
    ['giả hậu tố', 'https://online.gov.vn.evil.com/x'],
    ['có @ lừa host', 'https://online.gov.vn@evil.com/x'],
  ])('huy hiệu Bộ Công Thương KHÔNG hiện khi link %s', async (_name, url) => {
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { legalName: 'Công ty TNHH Tubu', taxCode: '0312345678', address: null, bctNoticeUrl: url } });
    renderPage();
    await screen.findByText('Đơn vị vận hành: Công ty TNHH Tubu · MST 0312345678');
    expect(screen.queryByText('Đã thông báo Bộ Công Thương')).toBeNull();
  });

  it('huy hiệu hiện với link của cổng online.gov.vn và tên miền *.gov.vn', async () => {
    for (const url of ['https://online.gov.vn/Home/WebDetails/123', 'https://tmdt.gov.vn/xac-nhan']) {
      mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { legalName: null, taxCode: '0312345678', address: null, bctNoticeUrl: url } });
      const { unmount } = renderPage();
      expect(await screen.findByText('Đã thông báo Bộ Công Thương')).toBeInTheDocument();
      unmount();
    }
  });

  it('có thông tin thì hiện đúng một dòng "Đơn vị vận hành: tên · MST mã · địa chỉ"', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { legalName: 'Công ty TNHH Tubu', taxCode: '0312345678', address: '1 Đường A, Quận B', bctNoticeUrl: null } });
    renderPage();
    expect(await screen.findByText('Đơn vị vận hành: Công ty TNHH Tubu · MST 0312345678 · 1 Đường A, Quận B')).toBeInTheDocument();
  });

  it('công ty chưa nhập số ĐKDN: số là MST (mã số doanh nghiệp), không bịa người đại diện, ngày hay nơi cấp', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { legalName: 'Công ty TNHH Tubu', taxCode: '0312345678', address: null, bctNoticeUrl: null, representative: null, registrationNumber: null, registrationDate: null, registrationPlace: null } });
    renderPage();
    await screen.findByText('Đơn vị vận hành: Công ty TNHH Tubu · MST 0312345678');
    expect(screen.getByTestId('about-company-legal')).toHaveTextContent(/^Giấy chứng nhận đăng ký doanh nghiệp số 0312345678$/);
  });

  it('hộ kinh doanh chưa nhập người đại diện / ĐKDN thì KHÔNG có dòng hồ sơ pháp lý (không bịa)', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { legalName: 'Hộ kinh doanh Tubu', taxCode: '8123456789', address: null, bctNoticeUrl: null, representative: null, registrationNumber: null, registrationDate: null, registrationPlace: null } });
    renderPage();
    await screen.findByText('Đơn vị vận hành: Hộ kinh doanh Tubu · MST 8123456789');
    expect(screen.queryByTestId('about-company-legal')).toBeNull();
  });

  it('đã nhập: hiện người đại diện và số, nơi cấp, ngày cấp ĐKDN', async () => {
    mocks.getPublicConfig.mockResolvedValue({
      support: SUPPORT,
      company: { legalName: 'Công ty TNHH Tubu', taxCode: '0312345678', address: null, bctNoticeUrl: null, representative: 'Nguyễn Văn A', registrationNumber: '0312345678', registrationDate: '12/03/2020', registrationPlace: 'Sở Tài chính Thành phố Hồ Chí Minh' },
    });
    renderPage();
    expect(
      await screen.findByText('Người đại diện theo pháp luật: Nguyễn Văn A · Giấy chứng nhận đăng ký doanh nghiệp số 0312345678 do Sở Tài chính Thành phố Hồ Chí Minh cấp ngày 12/03/2020'),
    ).toBeInTheDocument();
  });

  it('ẩn phần còn trống; Bộ Công Thương chỉ là chữ, không bấm được và không mở link', async () => {
    mocks.getPublicConfig.mockResolvedValue({ support: SUPPORT, company: { legalName: null, taxCode: '0312345678', address: null, bctNoticeUrl: 'https://online.gov.vn/x' } });
    renderPage();
    expect(await screen.findByText('Đơn vị vận hành: MST 0312345678')).toBeInTheDocument();
    const bct = screen.getByText('Đã thông báo Bộ Công Thương');
    expect(bct.closest('a, button, [role="button"]')).toBeNull();
    fireEvent.click(bct);
    expect(mocks.openExternal).not.toHaveBeenCalled();
  });
});

