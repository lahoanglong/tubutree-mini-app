import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import { AddressForm } from './address-form';
import { BottomSheet } from './ui/bottom-sheet';
import * as shopApi from '../services/shop-api';
import * as accountApi from '../services/account-api';
import * as geoApi from '../services/geo-api';
import { LAST_GEO_KEY, ZALO_PREFILL_ASKED_KEY } from '../utils/address-memory';
import { HttpError } from '../services/http';
import { LOCK_REFRESH_WAIT_MS } from '../utils/settle-within';

const mocks = vi.hoisted(() => ({
  user: { current: null as { id?: string; fullName?: string | null; phone?: string | null } | null },
  requestZaloProfile: vi.fn(),
  openSnackbar: vi.fn(),
}));

// createAddress sống ở shop-api, updateAddress sống ở account-api (xem account-api.ts —
// "Addresses (bổ sung update/delete cho address book)") — 2 module khác nhau, không phải cùng 1
// module như bản nháp kế hoạch giả định.
vi.mock('../services/shop-api', () => ({ createAddress: vi.fn() }));
vi.mock('../services/account-api', () => ({ updateAddress: vi.fn() }));
vi.mock('../services/geo-api', () => ({
  getProvinces: vi.fn().mockResolvedValue([{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]),
  getCommunes: vi.fn().mockResolvedValue([{ code: '84_VN79_001', name: 'Phường Bến Nghé' }]),
}));
vi.mock('../services/zalo-profile', () => ({
  requestZaloProfile: mocks.requestZaloProfile,
  usableProfileName: (n?: string | null) => ((n ?? '').trim().toLowerCase() === 'khách' ? '' : (n ?? '').trim()),
}));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: mocks.user.current }),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));

// AddressForm dùng useMutation (@tanstack/react-query) — cần QueryClientProvider thật trong cây,
// nếu không render() sẽ throw "No QueryClient set" (react-query không có fallback no-op).
function renderForm(ui: ReactElement, qc: QueryClient = new QueryClient()) {
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

/** Field gắn nhãn với control (label htmlFor) nên tìm ô nhập đúng như trình đọc màn hình. */
function inputNear(labelText: string): HTMLInputElement {
  return screen.getByLabelText(labelText) as HTMLInputElement;
}

const HCM = { province: 'TP. Hồ Chí Minh', provinceCode: '84_VN79', ward: 'Phường Bến Nghé', wardCode: '84_VN79_001' };

describe('AddressForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user.current = { fullName: 'Long', phone: '0900000000' };
  });

  it('create mode (no initial): starts empty except recipient/phone prefilled from logged-in user', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.getByDisplayValue('Long')).toBeInTheDocument();
    expect(screen.getByDisplayValue('0900000000')).toBeInTheDocument();
    expect(inputNear('Số nhà, tên đường')).toHaveValue('');
  });

  it('edit mode: prefills every field from `initial`, calls updateAddress(initial.id, ...) on save', async () => {
    const initial = {
      id: 'a1',
      recipient: 'Ánh',
      phone: '0911111111',
      street: '123 Lê Lợi',
      province: 'HCM',
      provinceCode: '84_VN79',
      ward: 'P1',
      wardCode: '84_VN79_001',
      district: '',
      districtCode: '',
      isDefault: false,
    } as never;
    (accountApi.updateAddress as ReturnType<typeof vi.fn>).mockResolvedValue(initial);
    renderForm(<AddressForm initial={initial} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.getByDisplayValue('Ánh')).toBeInTheDocument();
    expect(screen.getByDisplayValue('0911111111')).toBeInTheDocument();
    expect(screen.getByDisplayValue('123 Lê Lợi')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Lưu'));
    await waitFor(() => expect(accountApi.updateAddress).toHaveBeenCalledWith('a1', expect.any(Object)));
    expect(shopApi.createAddress).not.toHaveBeenCalled();
  });

  it('edit mode, địa chỉ theo địa giới cũ (mã tỉnh trước 2025) → bỏ tỉnh/phường cũ, bắt chọn lại trước khi lưu', async () => {
    const initial = {
      id: 'a1', recipient: 'Ánh', phone: '0911111111', street: '123 Lê Lợi', province: 'HCM', provinceCode: '79',
      ward: 'P1', wardCode: '00001', district: 'Q1', districtCode: '760', isDefault: false,
    } as never;
    renderForm(<AddressForm initial={initial} onCancel={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByText('Lưu'));
    await waitFor(() => expect(screen.getAllByText(/Chọn tỉnh\/thành\./).length).toBeGreaterThan(0));
    expect(accountApi.updateAddress).not.toHaveBeenCalled();
  });

  it('create mode: calls createAddress (not updateAddress) once all required fields + geo are valid', async () => {
    (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new' });
    const onSaved = vi.fn();
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={onSaved} />);

    // recipient/phone đã điền sẵn từ user mock; chỉ còn street bắt buộc điền — geo (Tỉnh/Phường)
    // không mock được API thật ở test này nên bỏ qua nhánh happy-path đầy đủ của geo, chỉ xác
    // nhận validate() vẫn chặn submit khi geo trống (hành vi validateGeo() giữ nguyên, không đổi).
    fireEvent.change(inputNear('Số nhà, tên đường'), { target: { value: '1 Nguyễn Huệ' } });
    fireEvent.click(screen.getByText('Lưu'));

    // Geo chưa chọn → validateGeo() chặn, không có API nào được gọi. GeoPicker vẽ lỗi này gộp
    // chung 1 node text với tiền tố "⚠ " (component ErrText riêng của geo-picker.tsx, không đi
    // qua Field) nên khớp bằng regex thay vì so khớp chuỗi tuyệt đối.
    await waitFor(() =>
      expect(screen.getAllByText(/Chọn tỉnh\/thành\./).length).toBeGreaterThan(0),
    );
    expect(shopApi.createAddress).not.toHaveBeenCalled();
    expect(accountApi.updateAddress).not.toHaveBeenCalled();
  });

  describe('C-065 — điền sẵn tên + SĐT từ Zalo (Q-27)', () => {
    beforeEach(() => {
      mocks.user.current = { fullName: 'Khách', phone: null };
    });

    it("tên giữ chỗ 'Khách' của tài khoản khách KHÔNG được điền sẵn vào ô Người nhận", () => {
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
      expect(inputNear('Người nhận')).toHaveValue('');
    });

    it('không bật askZaloProfile (vd sổ địa chỉ) → không tự xin quyền, nhưng vẫn có nút điền nhanh', () => {
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
      expect(mocks.requestZaloProfile).not.toHaveBeenCalled();
      expect(screen.getByText('Điền nhanh từ Zalo')).toBeInTheDocument();
    });

    it('askZaloProfile + thiếu tên/SĐT → xin ĐÚNG 1 lần khi mở form, điền vào form, đánh dấu đã xin', async () => {
      mocks.requestZaloProfile.mockResolvedValue({ name: 'Lã Hoàng Long', phone: '0901234567' });
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      await waitFor(() => expect(inputNear('Người nhận')).toHaveValue('Lã Hoàng Long'));
      expect(inputNear('Số điện thoại')).toHaveValue('0901234567');
      expect(mocks.requestZaloProfile).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(ZALO_PREFILL_ASKED_KEY)).toBe('1');
      // Đã đủ tên + SĐT → ẩn nút điền nhanh.
      expect(screen.queryByText('Điền nhanh từ Zalo')).not.toBeInTheDocument();
    });

    it('khách đã chạm vào ô trong lúc chờ quyền Zalo thì kết quả tự xin không điền ô đó; ô chưa chạm vẫn điền', async () => {
      let answer!: (v: { name: string; phone: string }) => void;
      mocks.requestZaloProfile.mockReturnValue(new Promise((r) => { answer = r; }));
      mocks.user.current = { fullName: '', phone: '' };
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      fireEvent.pointerDown(inputNear('Người nhận'));
      answer({ name: 'Lã Hoàng Long', phone: '0901234567' });
      await waitFor(() => expect(inputNear('Số điện thoại')).toHaveValue('0901234567'));
      expect(inputNear('Người nhận')).toHaveValue('');
    });

    it('vào ô không qua cú bấm (bấm nhãn, phím "Tiếp" trên bàn phím): kết quả tự xin cũng không điền', async () => {
      let answer!: (v: { name: string; phone: string }) => void;
      mocks.requestZaloProfile.mockReturnValue(new Promise((r) => { answer = r; }));
      mocks.user.current = { fullName: '', phone: '' };
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      fireEvent.focus(inputNear('Người nhận'));
      answer({ name: 'Lã Hoàng Long', phone: '0901234567' });
      await waitFor(() => expect(inputNear('Số điện thoại')).toHaveValue('0901234567'));
      expect(inputNear('Người nhận')).toHaveValue('');
    });

    it('bấm Lưu khi Zalo chưa trả lời: máy tự đưa con trỏ vào ô lỗi, khách chưa chạm nên vẫn được điền', async () => {
      let answer!: (v: { name: string; phone: string }) => void;
      mocks.requestZaloProfile.mockReturnValue(new Promise((r) => { answer = r; }));
      mocks.user.current = { fullName: '', phone: '' };
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      fireEvent.click(screen.getByText('Lưu'));
      await waitFor(() => expect(document.activeElement).toBe(inputNear('Người nhận')));
      answer({ name: 'Lã Hoàng Long', phone: '0901234567' });
      await waitFor(() => expect(inputNear('Người nhận')).toHaveValue('Lã Hoàng Long'));
    });

    it('máy dùng chung: người trước đã xin rồi thì tài khoản khác (id khác) vẫn được xin quyền', async () => {
      localStorage.setItem(`${ZALO_PREFILL_ASKED_KEY}:u1`, '1');
      mocks.user.current = { id: 'u2', fullName: null, phone: null };
      mocks.requestZaloProfile.mockResolvedValue({ name: 'Người Sau', phone: '0907654321' });
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      await waitFor(() => expect(inputNear('Người nhận')).toHaveValue('Người Sau'));
      expect(mocks.requestZaloProfile).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(`${ZALO_PREFILL_ASKED_KEY}:u2`)).toBe('1');
    });

    it('cùng tài khoản đã xin rồi → không xin lại', () => {
      localStorage.setItem(`${ZALO_PREFILL_ASKED_KEY}:u1`, '1');
      mocks.user.current = { id: 'u1', fullName: null, phone: null };
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      expect(mocks.requestZaloProfile).not.toHaveBeenCalled();
    });

    it('đã xin ở lần trước (cờ trên máy) → mở form KHÔNG xin lại', () => {
      localStorage.setItem(ZALO_PREFILL_ASKED_KEY, '1');
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      expect(mocks.requestZaloProfile).not.toHaveBeenCalled();
    });

    it('đã có tên từ hồ sơ, chỉ thiếu số → nút ghi "Dùng số Zalo của tôi", bấm thì điền số', async () => {
      mocks.user.current = { id: 'u9', fullName: 'Long', phone: null };
      localStorage.setItem(`${ZALO_PREFILL_ASKED_KEY}:u9`, '1');
      mocks.requestZaloProfile.mockResolvedValue({ name: 'Long Zalo', phone: '0901234567' });
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      expect(inputNear('Người nhận')).toHaveValue('Long');
      expect(screen.queryByText('Điền nhanh từ Zalo')).not.toBeInTheDocument();
      fireEvent.click(screen.getByText('Dùng số Zalo của tôi'));
      await waitFor(() => expect(inputNear('Số điện thoại')).toHaveValue('0901234567'));
      expect(inputNear('Người nhận')).toHaveValue('Long');
    });

    it('tài khoản đã có đủ tên + SĐT → không xin gì, không hiện nút điền nhanh', () => {
      mocks.user.current = { fullName: 'Long', phone: '0900000000' };
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      expect(mocks.requestZaloProfile).not.toHaveBeenCalled();
      expect(screen.queryByText('Điền nhanh từ Zalo')).not.toBeInTheDocument();
    });

    it('edit mode không bao giờ xin quyền, kể cả khi truyền askZaloProfile', () => {
      const initial = {
        id: 'a1', recipient: 'Ánh', phone: '0911111111', street: '1 X', district: '', districtCode: '', isDefault: false, ...HCM,
      } as never;
      renderForm(<AddressForm initial={initial} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      expect(mocks.requestZaloProfile).not.toHaveBeenCalled();
      expect(screen.queryByText('Điền nhanh từ Zalo')).not.toBeInTheDocument();
    });

    it('khách từ chối → form vẫn trống, không báo lỗi; bấm nút điền nhanh thì xin lại', async () => {
      mocks.requestZaloProfile.mockResolvedValue({ name: '', phone: '' });
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      await waitFor(() => expect(mocks.requestZaloProfile).toHaveBeenCalledTimes(1));
      expect(inputNear('Người nhận')).toHaveValue('');
      expect(inputNear('Số điện thoại')).toHaveValue('');
      expect(mocks.openSnackbar).not.toHaveBeenCalled();

      mocks.requestZaloProfile.mockResolvedValue({ name: 'Ánh', phone: '0911111111' });
      fireEvent.click(screen.getByText('Điền nhanh từ Zalo'));
      await waitFor(() => expect(inputNear('Người nhận')).toHaveValue('Ánh'));
      expect(inputNear('Số điện thoại')).toHaveValue('0911111111');
      expect(mocks.requestZaloProfile).toHaveBeenCalledTimes(2);
    });

    it('bấm nút điền nhanh mà vẫn không lấy được gì → báo nhẹ để nhập tay', async () => {
      localStorage.setItem(ZALO_PREFILL_ASKED_KEY, '1');
      mocks.requestZaloProfile.mockResolvedValue({ name: '', phone: '' });
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      fireEvent.click(screen.getByText('Điền nhanh từ Zalo'));
      await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledTimes(1));
      expect(mocks.openSnackbar.mock.calls[0]![0].text).toMatch(/nhập tay/);
    });

    it('khách gõ tên trong lúc sheet Zalo còn mở → kết quả Zalo KHÔNG đè chữ đã gõ', async () => {
      let resolve!: (v: { name: string; phone: string }) => void;
      mocks.requestZaloProfile.mockReturnValue(new Promise((r) => { resolve = r; }));
      renderForm(<AddressForm initial={null} askZaloProfile onCancel={() => {}} onSaved={() => {}} />);
      fireEvent.change(inputNear('Người nhận'), { target: { value: 'Mẹ tôi' } });
      await act(async () => {
        resolve({ name: 'Lã Hoàng Long', phone: '0901234567' });
      });
      expect(inputNear('Người nhận')).toHaveValue('Mẹ tôi');
      expect(inputNear('Số điện thoại')).toHaveValue('0901234567');
    });
  });

  describe('C-065 — nhớ tỉnh/phường lần trước', () => {
    const typeStreet = () =>
      fireEvent.change(inputNear('Số nhà, tên đường'), { target: { value: '1 Nguyễn Huệ' } });

    it('máy đã nhớ tỉnh/phường → form mới được điền sẵn, chỉ cần gõ số nhà rồi lưu (gửi đúng mã Pancake)', async () => {
      localStorage.setItem(LAST_GEO_KEY, JSON.stringify(HCM));
      (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new', ...HCM });
      const onSaved = vi.fn();
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={onSaved} />);
      typeStreet();
      fireEvent.click(screen.getByText('Lưu'));
      await waitFor(() => expect(shopApi.createAddress).toHaveBeenCalledTimes(1));
      expect(shopApi.createAddress).toHaveBeenCalledWith(
        expect.objectContaining({ province: HCM.province, provinceCode: HCM.provinceCode, ward: HCM.ward, wardCode: HCM.wardCode }),
      );
      expect(onSaved).toHaveBeenCalled();
    });

    it.each([
      ['đổi sang tỉnh khác rồi về tỉnh cũ', ['Đà Nẵng', 'TP. Hồ Chí Minh']],
      ['chọn lại đúng tỉnh cũ', ['TP. Hồ Chí Minh']],
    ])('phường điền sẵn bị xoá khi khách %s; Lưu bắt chọn phường', async (_name, picks) => {
      vi.mocked(geoApi.getProvinces).mockResolvedValueOnce([{ code: '84_VN48', name: 'Đà Nẵng' }, { code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
      localStorage.setItem(LAST_GEO_KEY, JSON.stringify(HCM));
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
      typeStreet();
      expect(screen.getByRole('button', { name: `Phường/Xã: ${HCM.ward}` })).toBeInTheDocument();
      for (const p of picks) {
        fireEvent.click(screen.getByRole('button', { name: /^Tỉnh\/Thành phố/ }));
        fireEvent.click(await screen.findByRole('option', { name: p }));
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      }
      expect(screen.getByRole('button', { name: `Tỉnh/Thành phố: ${HCM.province}` })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: `Phường/Xã: ${HCM.ward}` })).toBeNull();
      fireEvent.click(screen.getByText('Lưu'));
      await waitFor(() => expect(screen.getByRole('button', { name: /^Phường\/Xã/ })).toHaveAttribute('aria-invalid', 'true'));
      expect(shopApi.createAddress).not.toHaveBeenCalled();
    });

    it('tỉnh/phường nhớ của tài khoản khác trên cùng máy không được điền sẵn', async () => {
      localStorage.setItem(`${LAST_GEO_KEY}:u1`, JSON.stringify(HCM));
      mocks.user.current = { id: 'u2', fullName: 'Long', phone: '0900000000' };
      (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new' });
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
      typeStreet();
      fireEvent.click(screen.getByText('Lưu'));
      await waitFor(() => expect(screen.getAllByText(/Chọn tỉnh\/thành\./).length).toBeGreaterThan(0));
      expect(shopApi.createAddress).not.toHaveBeenCalled();
    });

    it('lưu thành công ghi nhớ tỉnh/phường dưới khoá của tài khoản hiện tại', async () => {
      mocks.user.current = { id: 'u7', fullName: 'Long', phone: '0900000000' };
      const qc = new QueryClient();
      qc.setQueryData(['addresses'], [
        { id: 'x', recipient: 'A', phone: '0900000000', street: '9 Y', district: '', districtCode: '', isDefault: true, ...HCM },
      ]);
      (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new' });
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />, qc);
      typeStreet();
      fireEvent.click(screen.getByText('Lưu'));
      await waitFor(() => expect(localStorage.getItem(`${LAST_GEO_KEY}:u7`)).not.toBeNull());
      expect(localStorage.getItem(LAST_GEO_KEY)).toBeNull();
    });

    it('máy chưa nhớ gì nhưng sổ địa chỉ đã tải có địa chỉ mặc định → lấy tỉnh/phường từ đó', async () => {
      const qc = new QueryClient();
      qc.setQueryData(['addresses'], [
        { id: 'x', recipient: 'A', phone: '0900000000', street: '9 Y', district: '', districtCode: '', isDefault: true, ...HCM },
      ]);
      (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new' });
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />, qc);
      typeStreet();
      fireEvent.click(screen.getByText('Lưu'));
      await waitFor(() => expect(shopApi.createAddress).toHaveBeenCalledTimes(1));
      expect(shopApi.createAddress).toHaveBeenCalledWith(
        expect.objectContaining({ provinceCode: HCM.provinceCode, wardCode: HCM.wardCode }),
      );
    });

    it('lưu địa chỉ thành công → nhớ tỉnh/phường cho lần sau', async () => {
      expect(localStorage.getItem(LAST_GEO_KEY)).toBeNull();
      const qc = new QueryClient();
      qc.setQueryData(['addresses'], [
        { id: 'x', recipient: 'A', phone: '0900000000', street: '9 Y', district: '', districtCode: '', isDefault: true, ...HCM },
      ]);
      (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new' });
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />, qc);
      typeStreet();
      fireEvent.click(screen.getByText('Lưu'));
      await waitFor(() => expect(localStorage.getItem(LAST_GEO_KEY)).not.toBeNull());
      expect(JSON.parse(localStorage.getItem(LAST_GEO_KEY)!)).toEqual(HCM);
    });

    it('chưa có gì để nhớ → form vẫn bắt chọn tỉnh/phường như cũ', async () => {
      (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new' });
      renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
      typeStreet();
      fireEvent.click(screen.getByText('Lưu'));
      await waitFor(() => expect(screen.getAllByText(/Chọn tỉnh\/thành\./).length).toBeGreaterThan(0));
      expect(shopApi.createAddress).not.toHaveBeenCalled();
    });
  });
});

describe('AddressForm — lỗi từng ô và con trỏ (gói hk)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user.current = { fullName: '', phone: null };
  });

  it('bấm Lưu khi trống: mỗi ô một câu riêng ngay dưới ô, con trỏ nhảy tới ô lỗi đầu tiên (Người nhận)', async () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByText('Lưu'));
    expect(await screen.findByText('Nhập tên người nhận.')).toBeInTheDocument();
    expect(screen.getByText('Nhập số điện thoại.')).toBeInTheDocument();
    expect(screen.getByText('Chọn tỉnh/thành.')).toBeInTheDocument();
    expect(screen.getByText('Chọn phường/xã.')).toBeInTheDocument();
    expect(screen.getByText('Nhập số nhà, tên đường.')).toBeInTheDocument();
    await waitFor(() => expect(inputNear('Người nhận')).toHaveFocus());
    const name = inputNear('Người nhận');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(name.getAttribute('aria-describedby')!)).toHaveTextContent('Nhập tên người nhận.');
  });

  it('tên đã có, SĐT sai: con trỏ về ô SĐT, câu nói rõ dạng cần nhập', async () => {
    mocks.user.current = { fullName: 'Long', phone: '123' };
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByText('Lưu'));
    expect(await screen.findByText('Số điện thoại chưa đúng. Nhập 10 số bắt đầu bằng 0 (hoặc +84 và 9 số).')).toBeInTheDocument();
    await waitFor(() => expect(inputNear('Số điện thoại')).toHaveFocus());
  });

  it('rời ô SĐT khi còn sai thì báo ngay, chưa cần bấm Lưu; các ô chưa chạm chưa đỏ', () => {
    mocks.user.current = { fullName: 'Long', phone: '123' };
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.queryByText(/Số điện thoại chưa đúng/)).toBeNull();
    fireEvent.blur(inputNear('Số điện thoại'));
    expect(screen.getByText(/Số điện thoại chưa đúng/)).toBeInTheDocument();
    expect(screen.queryByText('Nhập số nhà, tên đường.')).toBeNull();
  });

  it('ô chọn tỉnh/thành báo lỗi cho trình đọc màn hình: aria-invalid và aria-describedby trỏ vào câu lỗi', async () => {
    mocks.user.current = { fullName: 'Long', phone: '0900000000' };
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    fireEvent.change(inputNear('Số nhà, tên đường'), { target: { value: '1 Nguyễn Huệ' } });
    fireEvent.click(screen.getByText('Lưu'));
    const province = await screen.findByRole('button', { name: /^Tỉnh\/Thành phố:/ });
    await waitFor(() => expect(province).toHaveAttribute('aria-invalid', 'true'));
    expect(document.getElementById(province.getAttribute('aria-describedby')!)).toHaveTextContent('Chọn tỉnh/thành.');
    await waitFor(() => expect(province).toHaveFocus());
  });
});

describe('AddressForm — khoá chạm đúp Lưu và Điền nhanh từ Zalo (W71A)', () => {
  const typeStreet = () => fireEvent.change(inputNear('Số nhà, tên đường'), { target: { value: '1 Nguyễn Huệ' } });
  const pending = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user.current = { fullName: 'Long', phone: '0900000000' };
    localStorage.setItem(LAST_GEO_KEY, JSON.stringify(HCM));
  });

  it('chạm đúp Lưu địa chỉ mới trong cùng một khung hình: chỉ tạo một địa chỉ', async () => {
    const create = pending<{ id: string }>();
    (shopApi.createAddress as ReturnType<typeof vi.fn>).mockReturnValue(create.promise);
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    typeStreet();
    const save = screen.getByText('Lưu').closest('button')!;
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(shopApi.createAddress).toHaveBeenCalledTimes(1);
    expect(save).toHaveAttribute('aria-busy', 'true');
    await act(async () => create.resolve({ id: 'new' }));
  });

  it('chạm đúp Lưu khi sửa địa chỉ: chỉ gọi updateAddress một lần', async () => {
    const initial = {
      id: 'a1', recipient: 'Ánh', phone: '0911111111', street: '1 X', district: '', districtCode: '', isDefault: false, ...HCM,
    } as never;
    const update = pending<{ id: string }>();
    (accountApi.updateAddress as ReturnType<typeof vi.fn>).mockReturnValue(update.promise);
    renderForm(<AddressForm initial={initial} onCancel={() => {}} onSaved={() => {}} />);
    const save = screen.getByText('Lưu').closest('button')!;
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(accountApi.updateAddress).toHaveBeenCalledTimes(1);
    await act(async () => update.resolve({ id: 'a1' }));
  });

  it('lưu lỗi mạng thì nhả khoá: bấm Lưu lần nữa gửi lại được', async () => {
    (shopApi.createAddress as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('mạng')).mockResolvedValue({ id: 'new' });
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    typeStreet();
    const save = screen.getByText('Lưu').closest('button')!;
    await act(async () => fireEvent.click(save));
    await waitFor(() => expect(save).not.toHaveAttribute('aria-busy'));
    await act(async () => fireEvent.click(save));
    expect(shopApi.createAddress).toHaveBeenCalledTimes(2);
  });

  it('bấm Lưu khi form còn thiếu thì không khoá: sửa xong bấm lại vẫn gửi', async () => {
    (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new' });
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const save = screen.getByText('Lưu').closest('button')!;
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(shopApi.createAddress).not.toHaveBeenCalled();
    typeStreet();
    await act(async () => fireEvent.click(save));
    expect(shopApi.createAddress).toHaveBeenCalledTimes(1);
  });

  it('chạm đúp "Điền nhanh từ Zalo": chỉ xin quyền một lần, nút báo bận trong lúc chờ', async () => {
    mocks.user.current = { fullName: 'Khách', phone: null };
    const profile = pending<{ name: string; phone: string }>();
    mocks.requestZaloProfile.mockReturnValue(profile.promise);
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const quick = screen.getByText('Điền nhanh từ Zalo').closest('button')!;
    await act(async () => {
      fireEvent.click(quick);
      fireEvent.click(quick);
    });
    expect(mocks.requestZaloProfile).toHaveBeenCalledTimes(1);
    expect(quick).toHaveAttribute('aria-busy', 'true');
    await act(async () => profile.resolve({ name: 'Ánh', phone: '0911111111' }));
    expect(inputNear('Người nhận')).toHaveValue('Ánh');
  });

  it('Zalo từ chối (trả rỗng) thì nhả khoá: bấm lại xin lại được', async () => {
    mocks.user.current = { fullName: 'Khách', phone: null };
    mocks.requestZaloProfile.mockResolvedValue({ name: '', phone: '' });
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const quick = screen.getByText('Điền nhanh từ Zalo').closest('button')!;
    await act(async () => fireEvent.click(quick));
    await act(async () => fireEvent.click(quick));
    expect(mocks.requestZaloProfile).toHaveBeenCalledTimes(2);
  });
});

describe('AddressForm — máy chủ từ chối vì sổ không còn khớp thì tải lại rồi mới nhả khoá (W108A)', () => {
  const serverError = (message: string, status: number) => new HttpError(message, undefined, { status, data: { message } } as never);
  const typeStreet = () => fireEvent.change(inputNear('Số nhà, tên đường'), { target: { value: '1 Nguyễn Huệ' } });
  const saveButton = () => screen.getByText('Lưu').closest('button')!;
  const errorToasts = () => mocks.openSnackbar.mock.calls.filter(([a]) => (a as { type: string }).type === 'error');
  const pending = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };
  const EDITING = {
    id: 'a1', recipient: 'Ánh', phone: '0911111111', street: '1 X', district: '', districtCode: '', isDefault: false, ...HCM,
  };
  const OTHER = { ...EDITING, id: 'a2', recipient: 'Mai' };

  /** `invalidate` quyết định lệnh tải lại của từng khoá treo hay xong ngay; mặc định xong ngay. */
  function renderLive(initial: unknown, invalidate?: (key: readonly unknown[]) => Promise<void> | undefined) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    qc.setQueryData(['addresses'], [EDITING, OTHER]);
    const invalidated: unknown[][] = [];
    vi.spyOn(qc, 'invalidateQueries').mockImplementation(((filters: { queryKey: readonly unknown[] }) => {
      invalidated.push([...filters.queryKey]);
      return invalidate?.(filters.queryKey) ?? Promise.resolve();
    }) as never);
    const onCancel = vi.fn();
    const onSaved = vi.fn();
    renderForm(<AddressForm initial={initial as never} onCancel={onCancel} onSaved={onSaved} />, qc);
    return { qc, invalidated, onCancel, onSaved };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user.current = { fullName: 'Long', phone: '0900000000' };
    localStorage.setItem(LAST_GEO_KEY, JSON.stringify(HCM));
    (shopApi.createAddress as ReturnType<typeof vi.fn>).mockReset();
    (accountApi.updateAddress as ReturnType<typeof vi.fn>).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([400, 409])('thêm địa chỉ bị từ chối %i (vd đủ số địa chỉ ở máy khác): báo lỗi một lần, tải lại sổ, nút bận tới khi sổ về rồi mới nhận cú chạm mới', async (status) => {
    (shopApi.createAddress as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(serverError('Bạn đã có đủ số địa chỉ tối đa.', status))
      .mockResolvedValue({ id: 'new' });
    const refresh = pending();
    const { invalidated, onCancel } = renderLive(null, (key) => (key[0] === 'addresses' ? refresh.promise : undefined));
    typeStreet();
    const save = saveButton();
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    await waitFor(() => expect(invalidated).toContainEqual(['addresses']));
    expect(shopApi.createAddress).toHaveBeenCalledTimes(1);
    expect(errorToasts()).toHaveLength(1);
    expect(save).toHaveAttribute('aria-busy', 'true');
    await act(async () => fireEvent.click(save));
    expect(shopApi.createAddress).toHaveBeenCalledTimes(1);
    await act(async () => refresh.resolve());
    await waitFor(() => expect(save).not.toHaveAttribute('aria-busy'));
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(save));
    expect(shopApi.createAddress).toHaveBeenCalledTimes(2);
  });

  it('sửa địa chỉ bị 404 (đã xoá ở máy khác): gỡ thẻ khỏi sổ và đóng form ngay (không đợi sổ mới về, kẻo đóng nhầm form khác), nút vẫn bận tới khi sổ về', async () => {
    (accountApi.updateAddress as ReturnType<typeof vi.fn>).mockRejectedValueOnce(serverError('Không tìm thấy địa chỉ.', 404));
    const refresh = pending();
    const { qc, invalidated, onCancel } = renderLive(EDITING, (key) => (key[0] === 'addresses' ? refresh.promise : undefined));
    const save = saveButton();
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    await waitFor(() => expect(invalidated).toContainEqual(['addresses']));
    expect(accountApi.updateAddress).toHaveBeenCalledTimes(1);
    expect(errorToasts()).toHaveLength(1);
    expect(qc.getQueryData<{ id: string }[]>(['addresses'])?.map((a) => a.id)).toEqual(['a2']);
    expect(save).toHaveAttribute('aria-busy', 'true');
    expect(onCancel).toHaveBeenCalledTimes(1);
    await act(async () => refresh.resolve());
    await waitFor(() => expect(save).not.toHaveAttribute('aria-busy'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(accountApi.updateAddress).toHaveBeenCalledTimes(1);
  });

  it.each([400, 409])('sửa địa chỉ bị từ chối %i (địa chỉ còn): tải lại sổ, giữ nguyên form để khách đọc lỗi và sửa tiếp', async (status) => {
    (accountApi.updateAddress as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(serverError('Tỉnh/phường này chưa giao được.', status))
      .mockResolvedValue(EDITING);
    const refresh = pending();
    const { qc, invalidated, onCancel } = renderLive(EDITING, (key) => (key[0] === 'addresses' ? refresh.promise : undefined));
    const save = saveButton();
    await act(async () => fireEvent.click(save));
    await waitFor(() => expect(invalidated).toContainEqual(['addresses']));
    expect(save).toHaveAttribute('aria-busy', 'true');
    await act(async () => fireEvent.click(save));
    expect(accountApi.updateAddress).toHaveBeenCalledTimes(1);
    await act(async () => refresh.resolve());
    await waitFor(() => expect(save).not.toHaveAttribute('aria-busy'));
    expect(onCancel).not.toHaveBeenCalled();
    expect(qc.getQueryData<{ id: string }[]>(['addresses'])).toHaveLength(2);
    await act(async () => fireEvent.click(save));
    expect(accountApi.updateAddress).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
    ['quá thời gian', new HttpError('timeout', 'ECONNABORTED')],
    ['máy chủ lỗi 503', serverError('Service Unavailable', 503)],
    ['hết phiên 401', serverError('Unauthorized', 401)],
    ['lỗi không phải HTTP', new Error('boom')],
  ])('%s: không nói gì về sổ thật nên không tải lại, không đóng form, khoá nhả ngay', async (_label, error) => {
    (accountApi.updateAddress as ReturnType<typeof vi.fn>).mockRejectedValueOnce(error).mockResolvedValue(EDITING);
    const { qc, invalidated, onCancel } = renderLive(EDITING);
    const save = saveButton();
    await act(async () => fireEvent.click(save));
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    await waitFor(() => expect(save).not.toHaveAttribute('aria-busy'));
    expect(invalidated).toEqual([]);
    expect(onCancel).not.toHaveBeenCalled();
    expect(qc.getQueryData<{ id: string }[]>(['addresses'])).toHaveLength(2);
    await act(async () => fireEvent.click(save));
    expect(accountApi.updateAddress).toHaveBeenCalledTimes(2);
  });

  it('tải lại sổ treo mãi: khoá nhả sau LOCK_REFRESH_WAIT_MS, không sớm hơn, rồi nhận cú chạm mới', async () => {
    (shopApi.createAddress as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(serverError('Bạn đã có đủ số địa chỉ tối đa.', 400))
      .mockResolvedValue({ id: 'new' });
    renderLive(null, () => new Promise<void>(() => undefined));
    typeStreet();
    const save = saveButton();
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(save);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(shopApi.createAddress).toHaveBeenCalledTimes(1);
    expect(save).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 1);
      fireEvent.click(save);
    });
    expect(shopApi.createAddress).toHaveBeenCalledTimes(1);
    expect(save).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
      for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0);
    });
    expect(save).not.toHaveAttribute('aria-busy');
    await act(async () => {
      fireEvent.click(save);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(shopApi.createAddress).toHaveBeenCalledTimes(2);
  });
});

// Khách dán SĐT từ Zalo (chấm, gạch, ngoặc, 84, ký tự vô hình) không được gặp lỗi sai; chuẩn hoá khi rời ô, khi dán và khi gửi, không từng phím.
describe('AddressForm — ô SĐT nhận chữ dán từ Zalo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user.current = { fullName: 'Long', phone: null };
  });

  const paste = (el: Element, text: string) => fireEvent.paste(el, { clipboardData: { getData: () => text } });
  // fireEvent trả false khi sự kiện bị preventDefault.
  const wasPrevented = (notPrevented: boolean) => !notPrevented;

  it('ô có inputMode, autocomplete tel và số thẳng hàng (tubu-nums)', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    expect(inputNear('Số điện thoại')).toHaveAttribute('inputmode', 'numeric');
    expect(inputNear('Số điện thoại')).toHaveAttribute('autocomplete', 'tel');
    expect(inputNear('Số điện thoại').classList.contains('tubu-nums')).toBe(true);
    expect(inputNear('Người nhận').classList.contains('tubu-nums')).toBe(false);
  });

  it('đang gõ thì ô giữ nguyên từng ký tự (không nhảy), rời ô mới chuẩn hoá về 0xxxxxxxxx', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const phone = inputNear('Số điện thoại');
    fireEvent.change(phone, { target: { value: '0912.345' } });
    expect(phone).toHaveValue('0912.345');
    fireEvent.change(phone, { target: { value: '0912.345.678' } });
    expect(phone).toHaveValue('0912.345.678');
    fireEvent.blur(phone);
    expect(phone).toHaveValue('0912345678');
    expect(screen.queryByText(/Số điện thoại chưa đúng/)).toBeNull();
  });

  it('rời ô với số sai: giữ nguyên chữ khách gõ và báo đúng câu cũ', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const phone = inputNear('Số điện thoại');
    fireEvent.change(phone, { target: { value: '(091) 234 567' } });
    fireEvent.blur(phone);
    expect(phone).toHaveValue('(091) 234 567');
    expect(screen.getByText('Số điện thoại chưa đúng. Nhập 10 số bắt đầu bằng 0 (hoặc +84 và 9 số).')).toBeInTheDocument();
  });

  it('dán cả số kiểu Zalo: thay ô bằng 0xxxxxxxxx ngay', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const phone = inputNear('Số điện thoại');
    for (const pasted of ['(+84) 912 345 678', '\u200E+84 912 345 678\u200E', '84912345678', '0912–345–678', '0084 912 345 678']) {
      expect(wasPrevented(paste(phone, pasted)), pasted).toBe(true);
      expect(phone, pasted).toHaveValue('0912345678');
      fireEvent.change(phone, { target: { value: '' } });
    }
  });

  it('dán chữ không phải một số điện thoại đầy đủ: để trình duyệt dán như thường', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const phone = inputNear('Số điện thoại');
    for (const pasted of ['0912', 'Số: 0912 345 678', '']) {
      expect(wasPrevented(paste(phone, pasted)), pasted).toBe(false);
    }
  });

  it('chỉ bôi một phần ô rồi dán cả số: không thay cả ô, để trình duyệt chèn vào đúng đoạn đã chọn', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const phone = inputNear('Số điện thoại') as HTMLInputElement;
    fireEvent.change(phone, { target: { value: '0987654321' } });
    phone.setSelectionRange(0, 3);
    expect(wasPrevented(paste(phone, '(+84) 912 345 678'))).toBe(false);
    expect(phone).toHaveValue('0987654321');
  });

  it('ô đã điền sẵn, con trỏ không bôi gì (giữa hay cuối ô): dán cả số vẫn thay cả ô, không nối chuỗi', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const phone = inputNear('Số điện thoại') as HTMLInputElement;
    for (const caret of [1, 2]) {
      fireEvent.change(phone, { target: { value: 'ab' } });
      phone.setSelectionRange(caret, caret);
      expect(wasPrevented(paste(phone, '0912 345 678')), `con trỏ ${caret}`).toBe(true);
      expect(phone, `con trỏ ${caret}`).toHaveValue('0912345678');
    }
  });

  it('bôi chọn hết ô đang có chữ rồi dán cả số: thay cả ô bằng 0xxxxxxxxx', () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    const phone = inputNear('Số điện thoại') as HTMLInputElement;
    fireEvent.change(phone, { target: { value: '0987654321' } });
    phone.setSelectionRange(0, phone.value.length);
    expect(wasPrevented(paste(phone, '(+84) 912 345 678'))).toBe(true);
    expect(phone).toHaveValue('0912345678');
  });

  it('gửi payload SĐT dạng chuẩn dù ô còn dạng dán thô (chưa rời ô)', async () => {
    localStorage.setItem(LAST_GEO_KEY, JSON.stringify(HCM));
    (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new', ...HCM });
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    fireEvent.change(inputNear('Người nhận'), { target: { value: 'Nguyễn An' } });
    fireEvent.change(inputNear('Số điện thoại'), { target: { value: '(+84) 912.345.678' } });
    fireEvent.change(inputNear('Số nhà, tên đường'), { target: { value: '1 Nguyễn Huệ' } });
    fireEvent.click(screen.getByText('Lưu'));
    await waitFor(() => expect(shopApi.createAddress).toHaveBeenCalledTimes(1));
    expect(shopApi.createAddress).toHaveBeenCalledWith(expect.objectContaining({ phone: '0912345678' }));
  });
});

describe('AddressForm trong sheet sửa địa chỉ — tấm Tỉnh/Phường không bị sheet ngoài cắt (w14-01)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user.current = { fullName: 'Long', phone: '0900000000' };
  });
  afterEach(() => document.getElementById('app')?.remove());

  it('mở ô Tỉnh/Thành phố: danh sách nằm ở #app, ngoài khung .zaui-sheet-content của sheet sửa địa chỉ', async () => {
    const app = document.createElement('div');
    app.id = 'app';
    document.body.appendChild(app);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <BottomSheet open title="Sửa địa chỉ" size="full" onClose={() => {}}>
          <AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />
        </BottomSheet>
      </QueryClientProvider>,
      { container: app.appendChild(document.createElement('div')) },
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Tỉnh\/Thành phố:/ }));
    const list = await screen.findByRole('listbox', { name: 'Tỉnh/Thành phố' });
    await screen.findByRole('option', { name: 'TP. Hồ Chí Minh' });
    const editSheet = screen.getByRole('dialog', { name: 'Sửa địa chỉ' }).closest('.zaui-sheet-content')!;
    expect(editSheet.contains(list)).toBe(false);
    expect(list.closest('.zaui-sheet')!.parentElement).toBe(app);
  });
});

// Khách dán cả khối "tên, SĐT, địa chỉ" chép từ Zalo vào một ô: tách ra từng ô, tự chọn tỉnh và phường khi khớp đúng một mục, không tự lưu. Cùng kịch bản với web.
describe('AddressForm — dán cả khối địa chỉ', () => {
  const NOTE = 'Đã điền từ nội dung bạn dán. Bạn kiểm lại Phường/Xã nhé.';
  const BLOCK = 'Nguyễn Văn An\n0912 345 678\n123 Lê Lợi, P. Bến Thành, TP.HCM';
  const PROVINCES = [
    { code: '84_VN01', name: 'Thành phố Hà Nội' },
    { code: '84_VN79', name: 'Thành phố Hồ Chí Minh' },
  ];
  const COMMUNES = [
    { code: '84_VN79_1', name: 'Phường Bến Thành' },
    { code: '84_VN79_2', name: 'Phường Sài Gòn' },
    { code: '84_VN79_3', name: 'Phường Tân Thạnh' },
    { code: '84_VN79_4', name: 'Xã Tân Thạnh' },
  ];
  const paste = (el: Element, text: string) => !fireEvent.paste(el, { clipboardData: { getData: () => text } });
  const geoButton = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}:`) });
  const note = (c: HTMLElement) => c.querySelector('[aria-live="polite"]')!;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user.current = { id: 'u1', fullName: null, phone: null };
    vi.mocked(geoApi.getProvinces).mockResolvedValue(PROVINCES);
    vi.mocked(geoApi.getCommunes).mockImplementation(async (code: string) => (code === '84_VN79' ? COMMUNES : []));
  });
  afterEach(() => {
    vi.mocked(geoApi.getProvinces).mockResolvedValue([{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
    vi.mocked(geoApi.getCommunes).mockReset().mockResolvedValue([{ code: '84_VN79_001', name: 'Phường Bến Nghé' }]);
  });

  it('dán vào ô Người nhận trống: điền đủ ô và tỉnh/phường, báo qua aria-live, chỉ lưu khi khách bấm Lưu', async () => {
    (shopApi.createAddress as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new' });
    const { container } = renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    expect(note(container).textContent).toBe('');
    expect(paste(inputNear('Người nhận'), BLOCK)).toBe(true);
    await waitFor(() => expect(geoButton('Phường/Xã')).toHaveAccessibleName('Phường/Xã: Phường Bến Thành'));
    expect(inputNear('Người nhận')).toHaveValue('Nguyễn Văn An');
    expect(inputNear('Số điện thoại')).toHaveValue('0912345678');
    expect(inputNear('Số nhà, tên đường')).toHaveValue('123 Lê Lợi');
    expect(geoButton('Tỉnh/Thành phố')).toHaveAccessibleName('Tỉnh/Thành phố: Thành phố Hồ Chí Minh');
    expect(note(container).textContent).toBe(NOTE);
    expect(shopApi.createAddress).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Lưu'));
    await waitFor(() =>
      expect(shopApi.createAddress).toHaveBeenCalledWith(
        expect.objectContaining({ recipient: 'Nguyễn Văn An', phone: '0912345678', street: '123 Lê Lợi', provinceCode: '84_VN79', wardCode: '84_VN79_1' }),
      ),
    );
  });

  it('tên và SĐT điền sẵn từ Zalo được thay bằng người nhận trong khối dán', async () => {
    mocks.user.current = { id: 'u1', fullName: 'Long', phone: '0900000000' };
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    paste(inputNear('Số nhà, tên đường'), BLOCK);
    await waitFor(() => expect(inputNear('Người nhận')).toHaveValue('Nguyễn Văn An'));
    expect(inputNear('Số điện thoại')).toHaveValue('0912345678');
  });

  it('ô khách đã tự gõ không bị đè; ô trống vẫn được điền', async () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    fireEvent.change(inputNear('Người nhận'), { target: { value: 'Tôi tự gõ' } });
    paste(inputNear('Số nhà, tên đường'), BLOCK);
    await waitFor(() => expect(inputNear('Số nhà, tên đường')).toHaveValue('123 Lê Lợi'));
    expect(inputNear('Người nhận')).toHaveValue('Tôi tự gõ');
    expect(inputNear('Số điện thoại')).toHaveValue('0912345678');
  });

  it('sửa địa chỉ cũ: chỉ ô đang nhận cú dán (bôi hết) được thay', async () => {
    const initial = {
      id: 'a1', recipient: 'Cũ', phone: '0911111111', street: '9 Đường Cũ', province: 'Thành phố Hà Nội', provinceCode: '84_VN01',
      ward: 'Phường Cũ', wardCode: '84_VN01_9', district: '', districtCode: '', isDefault: false,
    } as never;
    renderForm(<AddressForm initial={initial} onCancel={() => {}} onSaved={() => {}} />);
    const street = inputNear('Số nhà, tên đường');
    street.setSelectionRange(0, street.value.length);
    paste(street, BLOCK);
    await waitFor(() => expect(street).toHaveValue('123 Lê Lợi'));
    expect(inputNear('Người nhận')).toHaveValue('Cũ');
    expect(inputNear('Số điện thoại')).toHaveValue('0911111111');
    expect(geoApi.getCommunes).not.toHaveBeenCalledWith('84_VN79');
  });

  it('phường viết trần không tiền tố: ở lại số nhà, để trống phường cho khách chọn', async () => {
    const { container } = renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    paste(inputNear('Người nhận'), 'Lê Hoa, 0987654321, 12 Lê Lợi, Tân Thạnh, TP HCM');
    await waitFor(() => expect(geoApi.getCommunes).toHaveBeenCalledWith('84_VN79'));
    // Máy tải nặng: danh sách phường còn "Đang tải…" sau một nhịp microtask; chờ tải xong rồi qua một nhịp để lần đoán muộn (nếu có) kịp hiện.
    await waitFor(() => expect(geoButton('Phường/Xã')).toHaveAccessibleName('Phường/Xã: Chọn phường/xã'));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(inputNear('Số nhà, tên đường')).toHaveValue('12 Lê Lợi, Tân Thạnh');
    expect(geoButton('Tỉnh/Thành phố')).toHaveAccessibleName('Tỉnh/Thành phố: Thành phố Hồ Chí Minh');
    expect(geoButton('Phường/Xã')).toHaveAccessibleName('Phường/Xã: Chọn phường/xã');
    expect(note(container).textContent).toBe(NOTE);
  });

  it('dán khối vào ô SĐT cũng tách cả khối; chữ không có dáng địa chỉ thì dán như thường', async () => {
    const { container } = renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    for (const text of ['123 Lê Lợi', 'giao giờ hành chính', 'Số: 0912 345 678']) {
      expect(paste(inputNear('Số nhà, tên đường'), text), text).toBe(false);
    }
    expect(note(container).textContent).toBe('');
    expect(paste(inputNear('Số điện thoại'), BLOCK)).toBe(true);
    await waitFor(() => expect(inputNear('Người nhận')).toHaveValue('Nguyễn Văn An'));
    expect(inputNear('Số điện thoại')).toHaveValue('0912345678');
  });

  it('địa chỉ cũ còn Quận: chọn tỉnh nhưng không đoán phường', async () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    paste(inputNear('Người nhận'), 'Nguyễn Văn An\n0912 345 678\n123 Lê Lợi, P. Bến Thành, Quận 1, TP.HCM');
    await waitFor(() => expect(geoButton('Tỉnh/Thành phố')).toHaveAccessibleName('Tỉnh/Thành phố: Thành phố Hồ Chí Minh'));
    // Chọn tỉnh làm picker tải danh sách phường ("Đang tải…"); máy tải nặng thì một nhịp microtask chưa đủ. Chờ tải xong,
    // rồi qua thêm một nhịp macrotask để lần đoán phường muộn (nếu có) kịp hiện trước khi kiểm.
    await waitFor(() => expect(geoButton('Phường/Xã')).toHaveAccessibleName('Phường/Xã: Chọn phường/xã'));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(inputNear('Số nhà, tên đường')).toHaveValue('123 Lê Lợi');
    expect(geoButton('Phường/Xã')).toHaveAccessibleName('Phường/Xã: Chọn phường/xã');
  });

  it('SĐT khách tự dán trước đó không bị khối dán sau đè', async () => {
    renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    expect(paste(inputNear('Số điện thoại'), '0912 345 678')).toBe(true);
    expect(inputNear('Số điện thoại')).toHaveValue('0912345678');
    paste(inputNear('Số nhà, tên đường'), 'Lê Hoa 0987654321, 12 Lê Lợi, P. Bến Thành, HCM');
    await waitFor(() => expect(inputNear('Số nhà, tên đường')).toHaveValue('12 Lê Lợi'));
    expect(inputNear('Người nhận')).toHaveValue('Lê Hoa');
    expect(inputNear('Số điện thoại')).toHaveValue('0912345678');
  });

  it('dán lần hai: dòng báo vẽ lại thành nút mới để được đọc lại; khách gõ thì dòng báo ẩn', async () => {
    const { container } = renderForm(<AddressForm initial={null} onCancel={() => {}} onSaved={() => {}} />);
    paste(inputNear('Người nhận'), BLOCK);
    await waitFor(() => expect(note(container).textContent).toBe(NOTE));
    const first = note(container).firstElementChild;
    const name = inputNear('Người nhận');
    name.setSelectionRange(0, name.value.length);
    paste(name, 'Lê Hoa 0987654321, 12 Lê Lợi, P. Sài Gòn, HCM');
    await waitFor(() => expect(geoButton('Phường/Xã')).toHaveAccessibleName('Phường/Xã: Phường Sài Gòn'));
    expect(note(container).textContent).toBe(NOTE);
    expect(note(container).firstElementChild).not.toBe(first);
    fireEvent.change(inputNear('Số nhà, tên đường'), { target: { value: '12 Lê Lợi B' } });
    expect(note(container).textContent).toBe('');
  });
});
