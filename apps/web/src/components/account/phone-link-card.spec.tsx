// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { ApiError } from '@/lib/client-api';
import { canLinkPhone, phoneLinkCopy as T } from '@/lib/phone-link';

// tubu-r60: ô "Gắn số điện thoại" bằng mã ở Hồ sơ và Kho quà, sau cờ auth.phone_link_enabled (public config phoneLinkEnabled).

const mocks = vi.hoisted(() => ({
  auth: { linkPhoneWithOtp: vi.fn() },
  apiFetch: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/client-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/client-api')>()),
  apiFetch: (...a: unknown[]) => mocks.apiFetch(...a),
}));

import { PhoneLinkCard } from './phone-link-card';

let mounted: Rendered[] = [];
const mount = (el: Parameters<typeof render>[0]) => {
  const r = render(el);
  mounted.push(r);
  return r;
};
const phoneInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="tel"]');
const codeInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]');
const alertText = (c: HTMLElement) => c.querySelector('[role="alert"]')?.textContent ?? null;
const SENT = { phone: '0912345678', resendAfterSec: 60, expiresInSec: 600 };

async function openCodeStep(c: HTMLElement, phone = ' 0912 345 678 ') {
  typeInto(phoneInput(c), phone);
  click(byText(c, 'button', T.sendButton));
  await flush();
}

beforeEach(() => {
  mocks.auth.linkPhoneWithOtp.mockReset().mockResolvedValue('LINKED');
  mocks.apiFetch.mockReset().mockResolvedValue(SENT);
});
afterEach(() => {
  act(() => mounted.forEach((m) => m.unmount()));
  mounted = [];
  vi.restoreAllMocks();
});

describe('canLinkPhone: khi nào hiện ô gắn số', () => {
  const EMAIL = { zaloId: 'email_3f9a', phone: null, phoneVerified: false };
  it.each([
    ['Email chưa có số, cờ bật', EMAIL, true, true],
    ['Email có số tự gõ chưa xác minh', { ...EMAIL, phone: '0912345678' }, true, true],
    ['Zalo web chưa có số', { zaloId: '7812345678', phone: null, phoneVerified: false }, true, true],
    ['số đã xác minh', { ...EMAIL, phone: '0912345678', phoneVerified: true }, true, false],
    ['tài khoản chỉ-SĐT (zaloId null)', { zaloId: null, phone: '0912345678', phoneVerified: true }, true, false],
    ['phiên khách guest_', { zaloId: 'guest_abc', phone: null, phoneVerified: false }, true, false],
    ['API cũ chưa trả phoneVerified', { zaloId: 'email_x', phone: null }, true, false],
    ['hồ sơ chưa về', undefined, true, false],
    ['cờ tắt', EMAIL, false, false],
    ['cờ thiếu (API cũ)', EMAIL, undefined, false],
  ])('%s → %s', (_l, me, flag, want) => {
    expect(canLinkPhone(me, flag)).toBe(want);
  });
});

describe('PhoneLinkCard', () => {
  it('khung riêng ở hồ sơ: tiêu đề, một nút chính, số tự gõ điền sẵn; không có <form> (trang hồ sơ đã là form)', async () => {
    const r = mount(<PhoneLinkCard initialPhone="0912345678" />);
    await flush();
    const c = r.container;
    expect(c.querySelector('#gan-so-dien-thoai h2')?.textContent).toBe(T.title);
    expect(phoneInput(c)?.value).toBe('0912345678');
    expect(c.querySelectorAll('form')).toHaveLength(0);
    expect(c.querySelectorAll('button')).toHaveLength(1);
  });

  it('kiểm số tại chỗ: trống hay sai dạng thì báo, không gọi máy chủ', async () => {
    const r = mount(<PhoneLinkCard />);
    await flush();
    click(byText(r.container, 'button', T.sendButton));
    await flush();
    expect(alertText(r.container)).toBe(T.phoneEmpty);
    typeInto(phoneInput(r.container), '12345');
    click(byText(r.container, 'button', T.sendButton));
    await flush();
    expect(alertText(r.container)).toBe(T.phoneInvalid);
    expect(mocks.apiFetch).not.toHaveBeenCalled();
  });

  it('gửi mã qua /auth/phone-link/request CÓ token đăng nhập, rồi nhập đủ 6 số là tự gắn; xong hiện lời xác nhận và báo trang cha', async () => {
    const onLinked = vi.fn();
    const r = mount(<PhoneLinkCard onLinked={onLinked} />);
    await flush();
    await openCodeStep(r.container);

    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
    const [path, init] = mocks.apiFetch.mock.calls[0]!;
    expect(path).toBe('/auth/phone-link/request');
    expect(init).toMatchObject({ method: 'POST', body: { phone: '0912345678' } });
    expect((init as { auth?: boolean }).auth).toBeUndefined();
    expect(r.container.textContent).toContain(T.sentTo);

    typeInto(codeInput(r.container), 'Mã là 123456');
    await flush();
    expect(mocks.auth.linkPhoneWithOtp).toHaveBeenCalledWith('0912345678', '123456');
    expect(r.container.querySelector('[data-testid="phone-link-done"]')?.textContent).toContain('0912');
    expect(onLinked).toHaveBeenCalledWith('0912345678');
  });

  it('Enter trong ô số chạy bước gửi mã và không lọt ra form ngoài', async () => {
    const outerSubmit = vi.fn();
    const r = mount(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          outerSubmit();
        }}
      >
        <PhoneLinkCard />
      </form>,
    );
    await flush();
    const input = phoneInput(r.container)!;
    typeInto(input, '0912345678');
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => void input.dispatchEvent(ev));
    await flush();
    expect(ev.defaultPrevented).toBe(true);
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
    expect(outerSubmit).not.toHaveBeenCalled();
  });

  it('số thuộc tài khoản khác: in câu máy chủ, kèm lối nhắn Tubu Tree, xoá ô mã (mã đã dùng)', async () => {
    const msg = 'Số này đã gắn với một tài khoản Tubu Tree khác nên chưa gắn được vào tài khoản này. Bạn nhắn Tubu Tree để được hỗ trợ nhé.';
    mocks.auth.linkPhoneWithOtp.mockRejectedValue(new ApiError(msg, 409, 'PHONE_LINKED_ELSEWHERE'));
    const r = mount(<PhoneLinkCard />);
    await flush();
    await openCodeStep(r.container);
    typeInto(codeInput(r.container), '123456');
    await flush();
    expect(alertText(r.container)).toContain(msg);
    expect(r.container.querySelector<HTMLAnchorElement>('[data-testid="phone-link-support"]')?.getAttribute('href')).toBe('/ho-tro/chat');
    expect(codeInput(r.container)?.value).toBe('');
    expect(r.container.querySelector('[data-testid="phone-link-done"]')).toBeNull();
  });

  it('mã sai: câu máy chủ, không kèm lối nhắn, xoá ô mã', async () => {
    const msg = 'Mã chưa đúng. Bạn kiểm tra lại nhé.';
    mocks.auth.linkPhoneWithOtp.mockRejectedValue(new ApiError(msg, 400, 'PHONE_OTP_WRONG'));
    const r = mount(<PhoneLinkCard />);
    await flush();
    await openCodeStep(r.container);
    typeInto(codeInput(r.container), '000000');
    await flush();
    expect(alertText(r.container)).toBe(msg);
    expect(r.container.querySelector('[data-testid="phone-link-support"]')).toBeNull();
    expect(codeInput(r.container)?.value).toBe('');
  });

  it('cờ vừa tắt (404) hay máy chủ lỗi không mã: một câu chung, không in chữ kỹ thuật', async () => {
    mocks.apiFetch.mockRejectedValueOnce(new ApiError('Tính năng gắn số điện thoại chưa mở.', 404, 'PHONE_LINK_OFF'));
    const r = mount(<PhoneLinkCard />);
    await flush();
    await openCodeStep(r.container);
    expect(alertText(r.container)).toBe(T.generic);
    mocks.apiFetch.mockRejectedValueOnce(new ApiError('Bad Gateway', 502));
    click(byText(r.container, 'button', T.sendButton));
    await flush();
    expect(alertText(r.container)).toBe(T.sendFailed);
  });

  it('bị chờ gửi lại (429 PHONE_OTP_COOLDOWN): báo câu máy chủ, ở lại bước nhập số (thời gian chờ chung với mã đăng nhập, mã đó không gắn được)', async () => {
    mocks.apiFetch.mockRejectedValueOnce(new ApiError('Bạn đợi 40 giây rồi bấm gửi lại mã nhé.', 429, 'PHONE_OTP_COOLDOWN', { retryAfterSec: 40 }));
    const r = mount(<PhoneLinkCard />);
    await flush();
    await openCodeStep(r.container, '+84912345678');
    expect(codeInput(r.container)).toBeNull();
    expect(alertText(r.container)).toBe('Bạn đợi 40 giây rồi bấm gửi lại mã nhé.');
  });

  it('nhúng trong Kho quà: không khung, không tiêu đề riêng', async () => {
    const r = mount(<PhoneLinkCard embedded />);
    await flush();
    expect(r.container.querySelector('h2')).toBeNull();
    expect(r.container.querySelector('#gan-so-dien-thoai')).toBeNull();
    expect(phoneInput(r.container)).not.toBeNull();
  });
});
