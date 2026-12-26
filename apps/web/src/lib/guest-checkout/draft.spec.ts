// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearGuestDraft, EMPTY_GUEST_DRAFT, prefillGuestDraft, readGuestDraft, saveGuestDraft } from './draft';

const KEY = 'tubu.guestCheckout.draft';
const GEO = { province: 'Hà Nội', provinceCode: '84_VN01', ward: 'Cầu Giấy', wardCode: '84_VN01_001' };
const FULL = { name: 'Lan', phone: '0912345678', geo: GEO, street: '12 Ngõ 5', note: 'Gọi trước' };

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('nháp biểu mẫu nhận hàng của khách (sessionStorage)', () => {
  it('lưu rồi đọc lại đủ 5 trường; chỉ ở sessionStorage, không ở localStorage; xoá thì về rỗng', () => {
    saveGuestDraft(FULL);
    expect(readGuestDraft()).toEqual(FULL);
    expect(localStorage.length).toBe(0);
    clearGuestDraft();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(readGuestDraft()).toEqual(EMPTY_GUEST_DRAFT);
  });

  it('biểu mẫu trống: xoá bản lưu thay vì ghi một nháp rỗng', () => {
    saveGuestDraft(FULL);
    saveGuestDraft(EMPTY_GUEST_DRAFT);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('chỉ ghi đúng 5 trường (trường lạ truyền vào không lọt vào bản lưu)', () => {
    saveGuestDraft({ ...FULL, paymentMethod: 'COD', trackingKey: 'x' } as typeof FULL);
    expect(Object.keys(JSON.parse(sessionStorage.getItem(KEY)!) as object).sort()).toEqual(['geo', 'name', 'note', 'phone', 'street']);
  });

  it('bản lưu hỏng hay sai kiểu: rỗng, không ném', () => {
    for (const raw of ['{', '[]', '"x"', 'null', JSON.stringify({ name: 1, phone: {}, geo: 'x', street: null })]) {
      sessionStorage.setItem(KEY, raw);
      expect(readGuestDraft()).toEqual(EMPTY_GUEST_DRAFT);
    }
  });

  it('tỉnh/phường thiếu nửa cặp tên–mã: bỏ cấp đó (phường không đứng một mình khi chưa có tỉnh)', () => {
    sessionStorage.setItem(KEY, JSON.stringify({ ...FULL, geo: { ...GEO, wardCode: '' } }));
    expect(readGuestDraft().geo).toEqual({ ...GEO, ward: '', wardCode: '' });
    sessionStorage.setItem(KEY, JSON.stringify({ ...FULL, geo: { ...GEO, provinceCode: '' } }));
    expect(readGuestDraft().geo).toEqual(EMPTY_GUEST_DRAFT.geo);
  });

  it('cắt theo trần độ dài của từng ô', () => {
    sessionStorage.setItem(KEY, JSON.stringify({ ...FULL, name: 'a'.repeat(500), note: 'n'.repeat(900), phone: '0'.repeat(40) }));
    const d = readGuestDraft();
    expect(d.name).toHaveLength(120);
    expect(d.note).toHaveLength(500);
    expect(d.phone).toHaveLength(20);
  });

  describe('đặt lại đơn cũ điền sẵn địa chỉ', () => {
    const HOME = { recipient: 'Lan', phone: '0912345678', ...GEO, street: '12 Ngõ 5' };
    const MOTHER = { ...HOME, recipient: 'Mẹ Lan', phone: '0987654321', street: '5 Hàng Bài' };

    it('đặt lại đơn khác khi chưa sửa gì: theo địa chỉ của đơn sau, kể cả khi biểu mẫu đã mở và tự lưu lại', () => {
      prefillGuestDraft(HOME);
      saveGuestDraft(readGuestDraft());
      prefillGuestDraft(MOTHER);
      expect(readGuestDraft()).toMatchObject({ name: 'Mẹ Lan', phone: '0987654321', street: '5 Hàng Bài' });
    });

    it('đơn sau không kèm địa chỉ: không để lại địa chỉ của đơn trước', () => {
      prefillGuestDraft(HOME);
      prefillGuestDraft(undefined);
      expect(readGuestDraft()).toEqual(EMPTY_GUEST_DRAFT);
    });

    it('khách đã sửa hay tự gõ thì giữ nguyên', () => {
      prefillGuestDraft(HOME);
      saveGuestDraft({ ...readGuestDraft(), note: 'Gọi trước' });
      prefillGuestDraft(MOTHER);
      prefillGuestDraft(undefined);
      expect(readGuestDraft()).toEqual(FULL);
    });

    describe('máy đang nhớ người nhận', () => {
      const LAN = { name: 'Lan', phone: '0912345678', geo: GEO, street: '12 Ngõ 5' };

      it('thanh toán đã mở và tự lưu bản đã nhớ, rồi đặt lại đơn của người khác: theo địa chỉ của đơn đó', () => {
        saveGuestDraft({ ...LAN, note: '' });
        prefillGuestDraft(MOTHER, LAN);
        expect(readGuestDraft()).toMatchObject({ name: 'Mẹ Lan', phone: '0987654321', street: '5 Hàng Bài' });
      });

      it('khách đã sửa số nhà hay ghi chú: giữ bản khách sửa', () => {
        for (const edited of [{ ...LAN, street: '14 Ngõ 5', note: '' }, FULL]) {
          saveGuestDraft(edited);
          prefillGuestDraft(MOTHER, LAN);
          expect(readGuestDraft()).toEqual(edited);
        }
      });
    });

    it('chỉ chọn ô nhớ thông tin thì chưa phải sửa địa chỉ: đặt lại đơn khác vẫn theo đơn sau', () => {
      prefillGuestDraft(HOME);
      saveGuestDraft({ ...readGuestDraft(), remember: true });
      prefillGuestDraft(MOTHER);
      expect(readGuestDraft()).toMatchObject({ name: 'Mẹ Lan', street: '5 Hàng Bài' });
    });

    it('đặt đơn xong: xoá hết, sessionStorage không còn tên hay địa chỉ', () => {
      prefillGuestDraft(HOME);
      clearGuestDraft();
      expect(sessionStorage.length).toBe(0);
    });
  });

  it('sessionStorage ném (chế độ riêng tư chặn): đọc rỗng, ghi và xoá không ném', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(() => saveGuestDraft(FULL)).not.toThrow();
    expect(() => clearGuestDraft()).not.toThrow();
    expect(readGuestDraft()).toEqual(EMPTY_GUEST_DRAFT);
  });
});
