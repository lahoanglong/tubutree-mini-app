import { act, render as rtlRender, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openSnackbar: vi.fn(),
  fetchNotifyPrefs: vi.fn(),
  saveNotifyPrefs: vi.fn(),
  saveLegacyOptOuts: vi.fn(),
  stored: undefined as string | undefined,
  user: { phone: '0900000000', zaloId: 'z123' } as { phone: string | null; zaloId: string | null },
  storageReads: 0,
  setStorage: vi.fn(),
  applyFontScale: vi.fn(),
  logout: vi.fn(),
  hasOA: false,
  getOaPromptState: vi.fn(),
  followOA: vi.fn(),
  requestNotifyPermission: vi.fn(),
  setOaPromptState: vi.fn(),
  requestAccountDeletion: vi.fn(),
  getWallet: vi.fn(),
  apiPost: vi.fn(),
  orderZaloEnabled: false,
  seasonalTheme: 'none' as string,
  coreGet: vi.fn(),
  corePatch: vi.fn(),
}));
vi.mock('../hooks/use-public-config', async (importOriginal) => {
  const orig = await importOriginal<{ usePublicConfig: () => Record<string, unknown> }>();
  return { ...orig, usePublicConfig: () => ({ ...orig.usePublicConfig(), orderZaloEnabled: mocks.orderZaloEnabled, seasonalTheme: mocks.seasonalTheme }) };
});
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.coreGet, patch: mocks.corePatch } }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/settings', search: '', state: null }),
  // Giống zmp-ui thật: mỗi lần render trả về hàm openSnackbar MỚI (hook không memo).
  useSnackbar: () => ({ openSnackbar: (opt: unknown) => mocks.openSnackbar(opt), closeSnackbar: vi.fn() }),
}));
vi.mock('zmp-sdk/apis', () => ({
  getStorage: () => {
    mocks.storageReads += 1;
    if (mocks.storageReads > 40) return new Promise(() => undefined);
    return Promise.resolve(mocks.stored === undefined ? {} : { tubu_prefs: mocks.stored });
  },
  setStorage: mocks.setStorage,
}));
vi.mock('./settings-notify-prefs', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchNotifyPrefs: mocks.fetchNotifyPrefs,
  saveNotifyPrefs: mocks.saveNotifyPrefs,
  saveLegacyOptOuts: mocks.saveLegacyOptOuts,
}));
vi.mock('../store/auth', () => ({ useAuthStore: () => ({ logout: mocks.logout, user: mocks.user }) }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../utils/font-scale', () => ({ applyFontScale: mocks.applyFontScale }));
vi.mock('../services/zmp-bridge', () => ({
  get hasOA() {
    return mocks.hasOA;
  },
  followOA: mocks.followOA,
  requestNotifyPermission: mocks.requestNotifyPermission,
  getOaPromptState: mocks.getOaPromptState,
  setOaPromptState: mocks.setOaPromptState,
}));

vi.mock('../services/account-api', () => ({ requestAccountDeletion: mocks.requestAccountDeletion, getWallet: mocks.getWallet }));
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getErrorMessage: () => 'lỗi',
  api: { post: mocks.apiPost },
}));

import SettingsPage from './settings';
import { HttpError } from '../services/http';
import { LOCK_REFRESH_WAIT_MS } from '../utils/settle-within';

const render = (ui: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};

const promoSwitch = () => screen.getByRole('switch', { name: 'Khuyến mãi & mã giảm giá' });

describe('Cài đặt thông báo lưu trên server (C-022)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stored = undefined;
    mocks.user = { phone: '0900000000', zaloId: 'z123' };
    mocks.storageReads = 0;
    mocks.seasonalTheme = 'none';
    localStorage.removeItem('tubu_snow_off');
    mocks.apiPost.mockReset().mockResolvedValue({});
    mocks.requestAccountDeletion.mockResolvedValue({ message: 'Đã ghi nhận yêu cầu' });
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
    mocks.fetchNotifyPrefs.mockResolvedValue({ notifyPromo: true, notifyGarden: true });
    mocks.saveNotifyPrefs.mockImplementation(async (patch: object) => ({ notifyPromo: true, notifyGarden: true, ...patch }));
  });

  it('hiển thị trạng thái từ server, tắt khuyến mãi thì gọi API lưu', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(mocks.saveNotifyPrefs).toHaveBeenCalledWith({ notifyPromo: false }));
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'false');
  });

  it('mở Cài đặt chỉ tải tuỳ chọn thông báo một lần, không lặp khi render lại (BUYERMINI-4)', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    fireEvent.click(screen.getByRole('radio', { name: /Lớn/ }));
    await new Promise((r) => setTimeout(r, 50));
    expect(mocks.fetchNotifyPrefs).toHaveBeenCalledTimes(1);
    expect(mocks.storageReads).toBe(1);
  });

  it('lưu lỗi → trả công tắc về như cũ và báo lỗi', async () => {
    mocks.saveNotifyPrefs.mockRejectedValue(new Error('net'));
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'true');
  });

  it('khách từng tắt trên máy (bản cũ) → đẩy lựa chọn tắt lên server một lần (câu chữ cũ), xoá khỏi máy', async () => {
    mocks.stored = JSON.stringify({ notifyOrders: true, notifyPromo: false, notifyGarden: true, fontScale: 'large' });
    mocks.saveLegacyOptOuts.mockImplementation(async (patch: object) => ({ notifyPromo: true, notifyGarden: true, ...patch }));
    render(<SettingsPage />);
    await waitFor(() => expect(mocks.saveLegacyOptOuts).toHaveBeenCalledWith({ notifyPromo: false }));
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'false'));
    expect(mocks.setStorage).toHaveBeenCalledWith({ data: { tubu_prefs: JSON.stringify({ fontScale: 'large' }) } });
  });

  it('bấm hai lần liên tiếp khi đang lưu → chỉ gửi một yêu cầu', async () => {
    let resolveSave: (v: object) => void = () => undefined;
    mocks.saveNotifyPrefs.mockReturnValue(new Promise((r) => (resolveSave = r)));
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    fireEvent.click(promoSwitch());
    fireEvent.click(promoSwitch());
    expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(1);
    expect(promoSwitch()).toHaveAttribute('aria-disabled', 'true');
    resolveSave({ notifyPromo: false, notifyGarden: true });
    await waitFor(() => expect(promoSwitch()).not.toHaveAttribute('aria-disabled'));
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'false');
  });

  it('tin đơn hàng không còn công tắc giả; công tắc khoá cho tới khi tải xong', async () => {
    mocks.fetchNotifyPrefs.mockReturnValue(new Promise(() => undefined));
    render(<SettingsPage />);
    expect(screen.queryByRole('switch', { name: /đơn hàng/i })).toBeNull();
    expect(screen.getByText('Cập nhật đơn hàng')).toBeInTheDocument();
    expect(promoSwitch()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(promoSwitch());
    expect(mocks.saveNotifyPrefs).not.toHaveBeenCalled();
  });
});

describe('Hàng điều hướng ở Cài đặt (C-078)', () => {
  it('dùng ListRow role=button cao >= 44px, mũi tên là icon chứ không phải ký tự ›', async () => {
    mocks.fetchNotifyPrefs.mockResolvedValue({ notifyPromo: true, notifyGarden: true });
    const { container } = render(<SettingsPage />);
    const row = screen.getByRole('button', { name: /Sổ địa chỉ/ });
    expect(row.style.minHeight).toBe('44px');
    expect(row.querySelector('svg')).not.toBeNull();
    expect(container.textContent).not.toContain('›');
    fireEvent.click(row);
    expect(mocks.navigate).toHaveBeenCalledWith('/addresses');
  });

  // Q-19 (C-118): chương trình Beta Tester không có tác dụng nên bỏ lối vào; nhóm Tài khoản kết thúc ở Sổ địa chỉ.
  it('không còn hàng Beta Tester; Sổ địa chỉ là hàng cuối và không có viền dưới', async () => {
    mocks.fetchNotifyPrefs.mockResolvedValue({ notifyPromo: true, notifyGarden: true });
    const { container } = render(<SettingsPage />);
    expect(container.textContent).not.toMatch(/Beta/i);
    expect(screen.queryByRole('button', { name: /Beta/i })).toBeNull();
    const rows = within(screen.getByRole('heading', { level: 2, name: 'Tài khoản' }).parentElement!).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual(['Chỉnh sửa hồ sơ', 'Sổ địa chỉ']);
    expect(rows[0]!.getAttribute('style')).toMatch(/border-bottom: 1px solid/);
    expect(rows[1]!.getAttribute('style')).not.toMatch(/border-bottom: 1px solid/);
  });
});

describe('Cài đặt theo DS v2 (C-076, C-114)', () => {
  beforeEach(() => {
    mocks.user = { phone: '0900000000', zaloId: 'z123' };
    vi.clearAllMocks();
    mocks.stored = undefined;
    mocks.hasOA = false;
    mocks.fetchNotifyPrefs.mockResolvedValue({ notifyPromo: true, notifyGarden: true });
    mocks.getOaPromptState.mockResolvedValue({ followed: false, promptSeen: false });
    mocks.followOA.mockResolvedValue(true);
    mocks.requestNotifyPermission.mockResolvedValue(true);
    mocks.setOaPromptState.mockResolvedValue(undefined);
  });

  it('có đúng một h1 "Cài đặt" và mỗi nhóm là h2', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Cài đặt']);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Thông báo',
      'Hiển thị · Cỡ chữ',
      'Tài khoản',
    ]);
  });

  it('cỡ chữ là nhóm radio cao >= 44px; chọn Lớn thì áp dụng và lưu trên máy', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    const group = screen.getByRole('radiogroup', { name: 'Cỡ chữ' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual(['ANhỏ', 'AVừa', 'ALớn']);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    radios.forEach((r) => expect(parseInt(r.style.minHeight, 10)).toBeGreaterThanOrEqual(44));
    fireEvent.click(radios[2]!);
    expect(mocks.applyFontScale).toHaveBeenCalledWith('large');
    expect(mocks.setStorage).toHaveBeenCalledWith({ data: { tubu_prefs: JSON.stringify({ fontScale: 'large' }) } });
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
  });

  it('mùa Noel: công tắc "Tuyết rơi mùa Noel" trong nhóm Hiển thị (khung chạm 44px), nhớ cùng khoá với nút ❄️ ở Trang chủ; ngoài mùa thì không có', async () => {
    mocks.seasonalTheme = 'christmas';
    localStorage.setItem('tubu_snow_off', '1');
    const { unmount } = render(<SettingsPage />);
    const sw = await screen.findByRole('switch', { name: 'Tuyết rơi mùa Noel' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(parseInt(sw.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
    // Cùng thẻ Hiển thị, ngay sau nhóm Cỡ chữ.
    expect(sw.parentElement).toBe(screen.getByRole('radiogroup', { name: 'Cỡ chữ' }).parentElement);
    fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(localStorage.getItem('tubu_snow_off')).toBe('0');
    fireEvent.click(sw);
    expect(localStorage.getItem('tubu_snow_off')).toBe('1');
    unmount();
    mocks.seasonalTheme = 'none';
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    expect(screen.queryByRole('switch', { name: 'Tuyết rơi mùa Noel' })).toBeNull();
  });

  it('cỡ chữ chọn được bằng bàn phím (Enter)', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    const small = within(screen.getByRole('radiogroup', { name: 'Cỡ chữ' })).getAllByRole('radio')[0]!;
    expect(small).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(small, { key: 'Enter' });
    expect(mocks.applyFontScale).toHaveBeenCalledWith('small');
  });

  it('"Nhắc Vườn Xanh" và "Tương tác bài viết" là hai công tắc riêng, mỗi công tắc chỉ lưu nhóm của nó', async () => {
    mocks.fetchNotifyPrefs.mockResolvedValue({ notifyPromo: true, notifyGarden: true, notifySocial: true });
    render(<SettingsPage />);
    const social = () => screen.getByRole('switch', { name: 'Tương tác bài viết' });
    await waitFor(() => expect(social()).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByRole('switch', { name: 'Nhắc Vườn Xanh' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('switch', { name: /tương tác bài viết/ })).toBeNull();
    fireEvent.click(social());
    await waitFor(() => expect(mocks.saveNotifyPrefs).toHaveBeenCalledWith({ notifySocial: false }));
    expect(screen.getByRole('switch', { name: 'Nhắc Vườn Xanh' })).toHaveAttribute('aria-checked', 'true');
  });

  it('công tắc bật/tắt được bằng bàn phím (Space)', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    fireEvent.keyDown(promoSwitch(), { key: ' ' });
    await waitFor(() => expect(mocks.saveNotifyPrefs).toHaveBeenCalledWith({ notifyPromo: false }));
  });

  it('Xoá tài khoản (R-111): bấm → hỏi lại → "Gửi yêu cầu xoá" gọi API đúng một lần, "Huỷ" quay về', async () => {
    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xoá tài khoản' }));
    expect(screen.getByText('Xoá tài khoản vĩnh viễn?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ' }));
    expect(screen.queryByText('Xoá tài khoản vĩnh viễn?')).toBeNull();
    expect(mocks.requestAccountDeletion).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Xoá tài khoản' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi yêu cầu xoá' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu xoá' }));
    await waitFor(() => expect(mocks.requestAccountDeletion).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: 'Đã ghi nhận yêu cầu', type: 'info' }));
    await waitFor(() => expect(screen.queryByText('Xoá tài khoản vĩnh viễn?')).toBeNull());
    expect(mocks.requestAccountDeletion).toHaveBeenCalledWith(undefined, undefined);
  });

  it('Ví còn tiền: hiện số dư mất, nút gửi bị khoá tới khi tick đồng ý, rồi gửi kèm đúng số dư đã thấy', async () => {
    mocks.getWallet.mockResolvedValue({ walletBalance: 20000 });
    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xoá tài khoản' }));
    expect(await screen.findByText('Ví Tubu còn 20.000đ. Xoá tài khoản thì số dư này mất và không hoàn lại.')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Gửi yêu cầu xoá' });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đồng ý bỏ số dư Ví Tubu/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi yêu cầu xoá' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu xoá' }));
    await waitFor(() => expect(mocks.requestAccountDeletion).toHaveBeenCalledTimes(1));
    expect(mocks.requestAccountDeletion).toHaveBeenCalledWith(undefined, { acknowledgedWalletBalance: 20000, acceptWalletForfeit: true });
  });

  it('máy chủ từ chối vì số dư đã đổi: bỏ tick, tải lại số dư, khách phải đồng ý lại với số mới', async () => {
    mocks.getWallet.mockResolvedValueOnce({ walletBalance: 20000 }).mockResolvedValue({ walletBalance: 30000 });
    mocks.requestAccountDeletion.mockRejectedValueOnce(new Error('đổi'));
    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xoá tài khoản' }));
    await screen.findByText(/Ví Tubu còn 20\.000đ/);
    fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đồng ý bỏ số dư Ví Tubu/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Gửi yêu cầu xoá' }));
    expect(await screen.findByText(/Ví Tubu còn 30\.000đ/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi yêu cầu xoá' })).toBeDisabled());
    expect(screen.getByRole('checkbox', { name: /Tôi đồng ý bỏ số dư Ví Tubu/ })).not.toBeChecked();
  });

  it('chưa biết số dư (tải lỗi): không cho gửi', async () => {
    mocks.getWallet.mockRejectedValue(new Error('mạng'));
    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xoá tài khoản' }));
    expect(await screen.findByText('Chưa tải được số dư Ví Tubu. Bạn thử lại sau khi tải xong.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gửi yêu cầu xoá' })).toBeDisabled();
  });

  it('tài khoản khách tạm: không có nút Xoá tài khoản', () => {
    mocks.user = { phone: null, zaloId: 'guest_abc' };
    render(<SettingsPage />);
    expect(screen.queryByRole('button', { name: 'Xoá tài khoản' })).toBeNull();
  });

  it('tài khoản khách tạm (chưa có SĐT, chưa liên kết Zalo): không có nút Đăng xuất', () => {
    mocks.user = { phone: null, zaloId: 'guest_abc' };
    render(<SettingsPage />);
    expect(screen.queryByRole('button', { name: 'Đăng xuất' })).toBeNull();
  });

  it('hàng Chỉnh sửa hồ sơ, Sổ địa chỉ điều hướng; Đăng xuất gọi logout', async () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: /Chỉnh sửa hồ sơ/ }));
    expect(mocks.navigate).toHaveBeenCalledWith('/edit-profile');
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(mocks.logout).toHaveBeenCalled();
  });

  it('Đăng xuất mọi thiết bị: hỏi xác nhận, gọi logout-all rồi đăng xuất máy này', async () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất mọi thiết bị' }));
    expect(mocks.apiPost).not.toHaveBeenCalled();
    expect(screen.getByText('Đăng xuất khỏi mọi thiết bị?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất mọi máy' }));
    await waitFor(() => expect(mocks.logout).toHaveBeenCalledTimes(1));
    expect(mocks.apiPost).toHaveBeenCalledWith('/auth/logout-all');
  });

  it('Đăng xuất mọi thiết bị: bấm Huỷ thì không gọi gì; máy chủ lỗi thì giữ phiên và báo lỗi', async () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất mọi thiết bị' }));
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ' }));
    expect(mocks.apiPost).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Đăng xuất mọi thiết bị' })).toBeInTheDocument();
    mocks.apiPost.mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất mọi thiết bị' }));
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất mọi máy' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: 'lỗi', type: 'error' }));
    expect(mocks.logout).not.toHaveBeenCalled();
  });

  it('khách tạm không có nút Đăng xuất mọi thiết bị', () => {
    mocks.user = { phone: null, zaloId: 'guest_abc' };
    render(<SettingsPage />);
    expect(screen.queryByRole('button', { name: 'Đăng xuất mọi thiết bị' })).toBeNull();
  });

  it('có OA: hàng Theo dõi Zalo OA hiện nút Theo dõi, bấm xong báo "Đã theo dõi" bằng icon, không ký tự ✓', async () => {
    mocks.hasOA = true;
    const { container } = render(<SettingsPage />);
    const follow = await screen.findByRole('button', { name: 'Theo dõi' });
    fireEvent.click(follow);
    expect(await screen.findByText('Đã theo dõi')).toBeInTheDocument();
    expect(mocks.setOaPromptState).toHaveBeenCalledWith({ followed: true, promptSeen: true });
    expect(container.textContent).not.toContain('✓');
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

describe('Cài đặt: chạm đúp cùng nhịp không gọi lặp (W78A)', () => {
  const gardenSwitch = () => screen.getByRole('switch', { name: 'Nhắc Vườn Xanh' });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stored = undefined;
    mocks.user = { phone: '0900000000', zaloId: 'z123' };
    mocks.storageReads = 0;
    mocks.hasOA = false;
    mocks.fetchNotifyPrefs.mockResolvedValue({ notifyPromo: true, notifyGarden: true });
    mocks.saveNotifyPrefs.mockImplementation(async (patch: object) => ({ notifyPromo: true, notifyGarden: true, ...patch }));
    mocks.getOaPromptState.mockResolvedValue({ followed: false, promptSeen: false });
    mocks.followOA.mockResolvedValue(true);
    mocks.requestNotifyPermission.mockResolvedValue(true);
    mocks.setOaPromptState.mockResolvedValue(undefined);
    mocks.logout.mockReset();
  });

  it('chạm đúp cùng nhịp vào một công tắc: chỉ gửi một PATCH, công tắc báo bận tới khi lưu xong', async () => {
    const d = deferred<object>();
    mocks.saveNotifyPrefs.mockReturnValue(d.promise);
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    await act(async () => {
      fireEvent.click(promoSwitch());
      fireEvent.click(promoSwitch());
    });
    expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(1);
    expect(mocks.saveNotifyPrefs).toHaveBeenCalledWith({ notifyPromo: false });
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-disabled', 'true'));
    await act(async () => {
      d.resolve({ notifyPromo: false, notifyGarden: true });
    });
    await waitFor(() => expect(promoSwitch()).not.toHaveAttribute('aria-disabled'));
    expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(1);
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'false');
  });

  it('chạm hai công tắc khác nhau cùng nhịp: chỉ công tắc đầu được lưu, công tắc sau giữ nguyên', async () => {
    const d = deferred<object>();
    mocks.saveNotifyPrefs.mockReturnValue(d.promise);
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    await act(async () => {
      fireEvent.click(promoSwitch());
      fireEvent.click(gardenSwitch());
    });
    expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(1);
    expect(mocks.saveNotifyPrefs).toHaveBeenCalledWith({ notifyPromo: false });
    await act(async () => {
      d.resolve({ notifyPromo: false, notifyGarden: true });
    });
    expect(gardenSwitch()).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(gardenSwitch()).not.toHaveAttribute('aria-disabled'));
  });

  it('lưu lỗi thì nhả khoá: bấm lại gửi PATCH lần nữa và lần này lưu được', async () => {
    mocks.saveNotifyPrefs.mockRejectedValueOnce(new Error('net'));
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    await waitFor(() => expect(promoSwitch()).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'false'));
  });

  it('chạm đúp cùng nhịp vào Theo dõi Zalo OA: chỉ mở hộp theo dõi một lần, nút báo bận tới khi xong', async () => {
    mocks.hasOA = true;
    const d = deferred<boolean>();
    mocks.followOA.mockReturnValue(d.promise);
    render(<SettingsPage />);
    const follow = await screen.findByRole('button', { name: 'Theo dõi' });
    await act(async () => {
      fireEvent.click(follow);
      fireEvent.click(follow);
    });
    expect(mocks.followOA).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(follow).toHaveAttribute('aria-busy', 'true'));
    await act(async () => {
      d.resolve(true);
    });
    expect(await screen.findByText('Đã theo dõi')).toBeInTheDocument();
    expect(mocks.followOA).toHaveBeenCalledTimes(1);
    expect(mocks.requestNotifyPermission).toHaveBeenCalledTimes(1);
    expect(mocks.setOaPromptState).toHaveBeenCalledTimes(1);
    expect(mocks.setOaPromptState).toHaveBeenCalledWith({ followed: true, promptSeen: true });
  });

  it('không theo dõi được (khách từ chối) thì nhả khoá: bấm lại mở hộp theo dõi lần nữa', async () => {
    mocks.hasOA = true;
    mocks.followOA.mockResolvedValueOnce(false).mockResolvedValue(true);
    render(<SettingsPage />);
    const follow = await screen.findByRole('button', { name: 'Theo dõi' });
    fireEvent.click(follow);
    await waitFor(() => expect(mocks.setOaPromptState).toHaveBeenCalledWith({ followed: false, promptSeen: true }));
    await waitFor(() => expect(follow).not.toHaveAttribute('aria-busy'));
    expect(mocks.requestNotifyPermission).not.toHaveBeenCalled();
    fireEvent.click(follow);
    await waitFor(() => expect(mocks.followOA).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Đã theo dõi')).toBeInTheDocument();
  });

  it('chạm đúp cùng nhịp vào Đăng xuất: chỉ gọi logout một lần; xong rồi bấm lại thì gọi tiếp', async () => {
    const d = deferred<void>();
    mocks.logout.mockReturnValueOnce(d.promise).mockResolvedValue(undefined);
    render(<SettingsPage />);
    const out = screen.getByRole('button', { name: 'Đăng xuất' });
    await act(async () => {
      fireEvent.click(out);
      fireEvent.click(out);
    });
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    await act(async () => {
      d.resolve();
    });
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    fireEvent.click(out);
    await waitFor(() => expect(mocks.logout).toHaveBeenCalledTimes(2));
  });
});

describe('Cài đặt thông báo: lưu bị từ chối thì tải lại tuỳ chọn, giữ khoá tới khi về (W115A)', () => {
  const serverError = (message: string, status: number) => new HttpError(message, undefined, { status, data: { message }, headers: {} });
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  const errorToasts = () => mocks.openSnackbar.mock.calls.filter(([o]) => (o as { type: string }).type === 'error').length;
  const loaded = async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'true'));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stored = undefined;
    mocks.user = { phone: '0900000000', zaloId: 'z123' };
    mocks.storageReads = 0;
    mocks.hasOA = false;
    mocks.fetchNotifyPrefs.mockReset().mockResolvedValue({ notifyPromo: true, notifyGarden: true });
    mocks.saveNotifyPrefs.mockReset().mockImplementation(async (patch: object) => ({ notifyPromo: true, notifyGarden: true, ...patch }));
  });

  it.each([
    [400, 'Tuỳ chọn không hợp lệ'],
    [404, 'Không tìm thấy hồ sơ'],
    [409, 'Cài đặt vừa đổi ở máy khác'],
  ])('bị từ chối %i: công tắc trả về như cũ, báo lỗi một lần, tải lại đúng hàm lúc mở màn, công tắc khoá tới khi dữ liệu về rồi hiện số mới', async (status, message) => {
    mocks.saveNotifyPrefs.mockRejectedValueOnce(serverError(message, status));
    await loaded();
    const refresh = deferred<{ notifyPromo: boolean; notifyGarden: boolean }>();
    mocks.fetchNotifyPrefs.mockReturnValueOnce(refresh.promise);
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(errorToasts()).toBe(1));
    await waitFor(() => expect(mocks.fetchNotifyPrefs).toHaveBeenCalledTimes(2));
    await settle();
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(promoSwitch()).toHaveAttribute('aria-disabled', 'true');
    await act(async () => {
      fireEvent.click(promoSwitch());
    });
    expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(1);
    await act(async () => refresh.resolve({ notifyPromo: false, notifyGarden: true }));
    await waitFor(() => expect(promoSwitch()).not.toHaveAttribute('aria-disabled'));
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(errorToasts()).toBe(1);
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(2));
  });

  it.each([
    ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
    ['hết thời gian', new HttpError('timeout', 'ECONNABORTED')],
    ['máy chủ lỗi 503', serverError('Service Unavailable', 503)],
    ['hết phiên 401', serverError('Unauthorized', 401)],
  ])('%s: không nói gì về trạng thái thật nên không tải lại, công tắc nhả ngay', async (_label, error) => {
    mocks.saveNotifyPrefs.mockRejectedValueOnce(error);
    await loaded();
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(errorToasts()).toBe(1));
    await waitFor(() => expect(promoSwitch()).not.toHaveAttribute('aria-disabled'));
    await settle();
    expect(mocks.fetchNotifyPrefs).toHaveBeenCalledTimes(1);
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(2));
  });

  it('tải lại treo mãi: công tắc còn khoá ở LOCK_REFRESH_WAIT_MS - 500, nhả ở LOCK_REFRESH_WAIT_MS + 100', async () => {
    mocks.saveNotifyPrefs.mockRejectedValueOnce(serverError('Cài đặt vừa đổi ở máy khác', 409));
    await loaded();
    mocks.fetchNotifyPrefs.mockReturnValueOnce(new Promise(() => undefined));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(promoSwitch());
      await waitFor(() => expect(mocks.fetchNotifyPrefs).toHaveBeenCalledTimes(2));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 500);
      });
      expect(promoSwitch()).toHaveAttribute('aria-disabled', 'true');
      await act(async () => {
        fireEvent.click(promoSwitch());
      });
      expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      await waitFor(() => expect(promoSwitch()).not.toHaveAttribute('aria-disabled'));
    } finally {
      vi.useRealTimers();
    }
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(mocks.saveNotifyPrefs).toHaveBeenCalledTimes(2));
  });

  it('kết quả tải lại về muộn (sau hạn chờ, sau một lần lưu mới) không đè lên số mới hơn', async () => {
    mocks.saveNotifyPrefs.mockRejectedValueOnce(serverError('Cài đặt vừa đổi ở máy khác', 409));
    await loaded();
    const late = deferred<{ notifyPromo: boolean; notifyGarden: boolean }>();
    mocks.fetchNotifyPrefs.mockReturnValueOnce(late.promise);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(promoSwitch());
      await waitFor(() => expect(mocks.fetchNotifyPrefs).toHaveBeenCalledTimes(2));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS + 100);
      });
      await waitFor(() => expect(promoSwitch()).not.toHaveAttribute('aria-disabled'));
    } finally {
      vi.useRealTimers();
    }
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(promoSwitch()).toHaveAttribute('aria-checked', 'false'));
    await act(async () => late.resolve({ notifyPromo: true, notifyGarden: true }));
    await settle();
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'false');
  });

  it('tải lại cũng lỗi: không ném, công tắc vẫn nhả và giữ số đã trả về, chỉ một lời báo lỗi', async () => {
    mocks.saveNotifyPrefs.mockRejectedValueOnce(serverError('Cài đặt vừa đổi ở máy khác', 409));
    await loaded();
    mocks.fetchNotifyPrefs.mockRejectedValueOnce(new HttpError('Network Error', 'ERR_NETWORK'));
    fireEvent.click(promoSwitch());
    await waitFor(() => expect(mocks.fetchNotifyPrefs).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(promoSwitch()).not.toHaveAttribute('aria-disabled'));
    expect(promoSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(errorToasts()).toBe(1);
  });
});

describe('Cài đặt: công tắc "Hành trình đơn hàng qua Zalo" (wave tubu-mss-consent-ui)', () => {
  const STATUS = { enabled: true, prechecked: false, choice: null, phoneMasked: '090•••4567', tubuZaloPhone: '0899149229' };
  const zaloSwitch = () => screen.findByRole('switch', { name: 'Hành trình đơn hàng qua Zalo' });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stored = undefined;
    mocks.storageReads = 0;
    mocks.orderZaloEnabled = false;
    mocks.fetchNotifyPrefs.mockResolvedValue({ notifyPromo: true, notifyGarden: true });
    mocks.coreGet.mockResolvedValue(STATUS);
  });

  it('cờ tắt: không hỏi máy chủ, không có công tắc mới', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(promoSwitch()).toBeInTheDocument());
    expect(mocks.coreGet).not.toHaveBeenCalled();
    expect(screen.queryByRole('switch', { name: 'Hành trình đơn hàng qua Zalo' })).toBeNull();
  });

  it('cờ bật: công tắc riêng, tách khỏi Khuyến mãi; bật → PATCH /me/order-zalo-updates {enabled:true}', async () => {
    mocks.orderZaloEnabled = true;
    mocks.corePatch.mockResolvedValue({ enabled: true, updatedAt: '2026-11-17T01:00:00.000Z', source: 'account_settings' });
    render(<SettingsPage />);
    const sw = await zaloSwitch();
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'));
    expect(mocks.corePatch).toHaveBeenCalledWith('/me/order-zalo-updates', { enabled: true });
    expect(mocks.saveNotifyPrefs).not.toHaveBeenCalled();
  });

  it('lưu lỗi: giữ trạng thái cũ, báo lỗi, nhả khoá', async () => {
    mocks.orderZaloEnabled = true;
    mocks.coreGet.mockResolvedValue({ ...STATUS, choice: true });
    mocks.corePatch.mockRejectedValue(new Error('mạng'));
    render(<SettingsPage />);
    const sw = await zaloSwitch();
    fireEvent.click(sw);
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(sw).not.toHaveAttribute('aria-disabled'));
  });

  it('khách đã đồng ý nhưng ra khỏi nhóm triển khai (enabled false, không số): vẫn có công tắc để rút đồng ý', async () => {
    mocks.orderZaloEnabled = true;
    mocks.coreGet.mockResolvedValue({ ...STATUS, enabled: false, phoneMasked: null, choice: true });
    mocks.corePatch.mockResolvedValue({ enabled: false, updatedAt: '2026-11-17T01:00:00.000Z', source: 'account_settings' });
    render(<SettingsPage />);
    const sw = await zaloSwitch();
    expect(sw).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(sw);
    await waitFor(() => expect(mocks.corePatch).toHaveBeenCalledWith('/me/order-zalo-updates', { enabled: false }));
  });
});
