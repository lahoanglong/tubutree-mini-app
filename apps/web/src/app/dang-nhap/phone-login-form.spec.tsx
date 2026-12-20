// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { ApiError } from '@/lib/client-api';
import { loginPhoneText } from '@/lib/login-phone-text';
import { ui } from '@/lib/guest-ui';

// TB-29/R50: form đăng nhập SĐT trên /dang-nhap, chỉ khi máy chủ báo phoneLoginConfigured và Zalo dùng được; không còn phụ thuộc cờ loginZaloFirst.

const mocks = vi.hoisted(() => ({
  auth: {
    status: 'idle' as string,
    initialized: true,
    zaloLoginConfigured: true,
    user: null as { id: string } | null,
    startZaloLogin: vi.fn(),
    handleCallback: vi.fn(),
    completeZaloLink: vi.fn(),
    startGoogleLogin: vi.fn(),
    completeGoogleLogin: vi.fn(),
    loginWithEmailOtp: vi.fn(),
    loginWithPhoneOtp: vi.fn(),
  },
  search: new URLSearchParams(),
  replace: vi.fn(),
  config: vi.fn(),
  apiFetch: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/client-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/client-api')>()),
  apiFetch: (...a: unknown[]) => mocks.apiFetch(...a),
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.config(...a) } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getPublicSupport: async () => ({ hotline: '1900 1234', email: 'a@b.vn' }),
}));

import LoginPage from './page';

let mounted: Rendered[] = [];
const mount = (el: Parameters<typeof render>[0]) => {
  const r = render(el);
  mounted.push(r);
  return r;
};

beforeEach(() => {
  sessionStorage.clear();
  mocks.auth.status = 'idle';
  mocks.auth.initialized = true;
  mocks.auth.user = null;
  mocks.auth.zaloLoginConfigured = true;
  mocks.auth.loginWithPhoneOtp.mockReset().mockResolvedValue(undefined);
  mocks.apiFetch.mockReset();
  mocks.search = new URLSearchParams();
  mocks.replace.mockReset();
  mocks.config.mockReset().mockResolvedValue({});
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.restoreAllMocks();
});

const ON = { googleLoginConfigured: true, loginZaloFirst: true, phoneLoginConfigured: true };
const phoneInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="tel"]');
const codeInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]');
const resendButton = (c: HTMLElement) => byText(c, 'button', /^Gửi lại mã/) as HTMLButtonElement;
const alertText = (c: HTMLElement) => c.querySelector('[role="alert"]')?.textContent ?? null;
const SENT = { phone: '0912345678', resendAfterSec: 60, expiresInSec: 600 };

async function openCodeStep(c: HTMLElement, phone = ' 0912 345 678 ') {
  typeInto(phoneInput(c), phone);
  click(byText(c, 'button', loginPhoneText.sendButton));
  await flush();
}

describe('chữ đăng nhập SĐT (chờ chủ duyệt): chốt nguyên văn', () => {
  it('khớp bản đề xuất', () => {
    expect({ ...loginPhoneText, codeShort: loginPhoneText.codeShort(6), sentTo: loginPhoneText.sentTo(6), ttlHint: loginPhoneText.ttlHint(10) }).toMatchInlineSnapshot(`
      {
        "changePhone": "Đổi số",
        "codeLabel": "Mã đăng nhập",
        "codeShort": "Mã gồm 6 chữ số Tubu Tree gửi qua Zalo.",
        "consentAfter": ".",
        "consentBefore": "Khi bấm gửi mã, bạn đồng ý để Tubu Tree dùng số điện thoại này để tìm tài khoản Zalo, gửi lời mời kết bạn và mã xác thực đăng nhập, theo ",
        "consentLink": "Chính sách bảo mật",
        "description": "Tubu Tree gửi mã đăng nhập qua Zalo tới số này. Nếu thấy lời mời kết bạn từ Tubu Tree, hãy đồng ý rồi bấm "Gửi lại mã" để nhận mã, sau đó nhập mã vào đây.",
        "inviteAlso": "Chưa thấy tin? Mở Zalo, đồng ý lời mời kết bạn của Tubu Tree để nhận mã.",
        "inviteOnly": "Mở Zalo, đồng ý lời mời kết bạn của Tubu Tree để nhận mã.",
        "phoneEmpty": "Bạn nhập số điện thoại để nhận mã đăng nhập nhé.",
        "phoneInvalid": "Số điện thoại chưa đúng. Bạn nhập 10 số, bắt đầu bằng 0 (hoặc +84) nhé.",
        "phoneLabel": "Số điện thoại",
        "phonePlaceholder": "0912 345 678",
        "resentNotice": "Đã gửi mã mới. Mã cũ không còn dùng được.",
        "sendButton": "Gửi mã qua Zalo",
        "sendFailed": "Chưa gửi được mã qua Zalo tới số này. Bạn thử lại sau ít phút, hoặc đăng nhập bằng Google hoặc Email nhé.",
        "sending": "Đang gửi mã…",
        "sentTo": "Mã 6 số đã gửi qua Zalo tới",
        "sentToShort": "Mã đã gửi qua Zalo tới",
        "serverTexts": {
          "codeMessage": "Mã đăng nhập Tubu Tree của bạn là {code}, dùng trong 10 phút. Không chia sẻ mã này với ai, kể cả nhân viên Tubu Tree.",
          "friendRequest": "Tubu Tree gửi lời mời để chuyển mã đăng nhập bạn vừa yêu cầu trên tubutree.com.",
        },
        "title": "Đăng nhập bằng số điện thoại có Zalo",
        "ttlHint": "Mã có hạn 10 phút. Chưa thấy mã? Đồng ý lời mời kết bạn của Tubu Tree trên Zalo rồi bấm "Gửi lại mã".",
        "ttlShort": [Function],
        "useEmail": "Chưa gửi được mã qua Zalo tới số này. Bạn đăng nhập bằng Email nhé.",
        "useOther": "Chưa gửi được mã qua Zalo tới số này. Bạn chọn cách đăng nhập khác nhé.",
        "verifyButton": "Đăng nhập",
        "verifying": "Đang đăng nhập…",
      }
    `);
  });
});

describe('/dang-nhap — form SĐT sau cờ (TB-29)', () => {
  it('phoneLoginConfigured khác true thật (thiếu, false, chuỗi "true"): không render, DOM y như khi chưa có SĐT', async () => {
    mocks.config.mockResolvedValue({ googleLoginConfigured: true, loginZaloFirst: true });
    const base = mount(<LoginPage />);
    await flush();
    const noPhoneHtml = base.container.innerHTML;
    base.unmount();
    mounted = [];
    for (const cfg of [
      { googleLoginConfigured: true, loginZaloFirst: true, phoneLoginConfigured: false },
      { googleLoginConfigured: true, loginZaloFirst: true, phoneLoginConfigured: 'true' },
    ]) {
      mocks.config.mockResolvedValue(cfg);
      const r = mount(<LoginPage />);
      await flush();
      expect(r.container.innerHTML).toBe(noPhoneHtml);
      expect(phoneInput(r.container)).toBeNull();
      r.unmount();
      mounted = [];
    }
  });

  it('cờ loginZaloFirst tắt dù máy chủ báo SĐT sẵn sàng: không có form SĐT, Email là lối chính (Zalo chưa là nút chính)', async () => {
    mocks.config.mockResolvedValue({ googleLoginConfigured: true, phoneLoginConfigured: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(phoneInput(container)).toBeNull();
    expect(container.querySelector('input[type="email"]')).not.toBeNull();
    expect(byText(container, 'button', 'Đăng nhập với Zalo')!.className).not.toContain(ui.btnPrimary);
  });

  it('đủ điều kiện: Zalo, rồi form SĐT, rồi liên kết "Dùng email", Google xuống cuối', async () => {
    mocks.config.mockResolvedValue(ON);
    const { container } = mount(<LoginPage />);
    await flush();
    const pos = (el: Element | null) => {
      expect(el).not.toBeNull();
      return el!;
    };
    const zalo = pos(byText(container, 'button', 'Đăng nhập với Zalo'));
    const phone = pos(phoneInput(container));
    const email = pos(byText(container, 'button', 'Dùng email'));
    const google = pos(byText(container, 'button', 'Dùng Google'));
    const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(zalo, phone)).toBe(true);
    expect(before(phone, email)).toBe(true);
    expect(before(email, google)).toBe(true);
    expect(container.textContent).toContain(loginPhoneText.title);
    expect(container.textContent).toContain(loginPhoneText.description);
    expect(container.textContent).toContain(`${loginPhoneText.consentBefore}${loginPhoneText.consentLink}${loginPhoneText.consentAfter}`);
    expect(container.querySelector('a[href="/chinh-sach/bao-mat"]')).not.toBeNull();
  });

  it('ô số: bàn phím số điện thoại, có nhãn', async () => {
    mocks.config.mockResolvedValue(ON);
    const { container } = mount(<LoginPage />);
    await flush();
    const input = phoneInput(container)!;
    expect(input.getAttribute('inputmode')).toBe('tel');
    expect(input.getAttribute('autocomplete')).toBe('tel');
    expect(container.querySelector(`label[for="${input.id}"]`)?.textContent).toBe(loginPhoneText.phoneLabel);
  });

  it('số sai hoặc trống: báo lỗi ngay, không gọi API', async () => {
    mocks.config.mockResolvedValue(ON);
    const { container } = mount(<LoginPage />);
    await flush();
    click(byText(container, 'button', loginPhoneText.sendButton));
    await flush();
    expect(alertText(container)).toBe(loginPhoneText.phoneEmpty);
    for (const bad of ['12345', '0012345678', '0212345678', '0612345678', '09123456789', 'abc', '+8501234567']) {
      typeInto(phoneInput(container), bad);
      click(byText(container, 'button', loginPhoneText.sendButton));
      await flush();
      expect(alertText(container), bad).toBe(loginPhoneText.phoneInvalid);
    }
    expect(mocks.apiFetch).not.toHaveBeenCalled();
  });

  it('Cloudflare ném lỗi thô tiếng Anh khi chạy: khách thấy câu tiếng Việt, không gọi API', async () => {
    mocks.config.mockResolvedValue({ ...ON, turnstileSiteKey: '0xSITE' });
    window.turnstile = {
      render: vi.fn(() => 'w1'),
      execute: vi.fn(() => {
        throw new Error('Cannot read properties of undefined (reading postMessage)');
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    } as never;
    try {
      const { container } = mount(<LoginPage />);
      await flush();
      typeInto(phoneInput(container), '0912345678');
      click(byText(container, 'button', loginPhoneText.sendButton));
      await flush(8);
      expect(alertText(container)).toContain('Chưa kiểm tra được bạn không phải máy');
      expect(alertText(container)).not.toContain('postMessage');
      expect(mocks.apiFetch.mock.calls.filter(([path]) => path === '/auth/phone-otp/request')).toHaveLength(0);
    } finally {
      delete window.turnstile;
    }
  });

  it('số hợp lệ (0 / 84 / +84, có khoảng trắng) gửi lên dạng gọn; sang bước mã với số API chuẩn hoá; gửi lại bị khoá 60 giây', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue(SENT);
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container, ' +84 912 345 678 ');
    expect(mocks.apiFetch).toHaveBeenCalledWith('/auth/phone-otp/request', { method: 'POST', body: { phone: '+84912345678' }, auth: false, timeoutMs: 35_000 });
    const input = codeInput(container)!;
    expect(input.hasAttribute('maxlength')).toBe(false);
    expect(container.querySelector(`label[for="${input.id}"]`)?.textContent).toBe(loginPhoneText.codeLabel);
    expect(container.textContent).toContain(`${loginPhoneText.sentTo(6)} 0912345678`);
    expect(container.textContent).toContain(loginPhoneText.ttlHint(10));
    expect(resendButton(container).textContent).toBe('Gửi lại mã (60 giây)');
    expect(resendButton(container).disabled).toBe(true);
  });

  it('đếm ngược: khoá trong lúc đếm, hết thì gửi lại được, báo mã mới và đếm lại', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      mocks.config.mockResolvedValue(ON);
      mocks.apiFetch.mockResolvedValue(SENT);
      const { container } = mount(<LoginPage />);
      await flush();
      await openCodeStep(container);
      act(() => vi.advanceTimersByTime(30_000));
      expect(resendButton(container).textContent).toBe('Gửi lại mã (30 giây)');
      expect(resendButton(container).disabled).toBe(true);
      act(() => vi.advanceTimersByTime(30_000));
      expect(resendButton(container).disabled).toBe(false);
      click(resendButton(container));
      await flush();
      expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
      expect(container.querySelector('[role="status"]')?.textContent).toBe(loginPhoneText.resentNotice);
      expect(resendButton(container).disabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('đủ 6 số là tự đăng nhập bằng số API đã chuẩn hoá; chưa đủ thì chưa gửi', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue(SENT);
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    typeInto(codeInput(container), '12 34 5');
    await flush();
    expect(mocks.auth.loginWithPhoneOtp).not.toHaveBeenCalled();
    typeInto(codeInput(container), '12 34 56');
    await flush();
    expect(mocks.auth.loginWithPhoneOtp).toHaveBeenCalledTimes(1);
    expect(mocks.auth.loginWithPhoneOtp).toHaveBeenCalledWith('0912345678', '123456');
    expect((byText(container, 'button', loginPhoneText.verifying) as HTMLButtonElement).disabled).toBe(true);
  });

  it('dán nguyên tin Zalo: lấy 6 số đầu của mã rồi tự đăng nhập', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue(SENT);
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    typeInto(codeInput(container), 'Mã đăng nhập Tubu Tree của bạn là 123456, dùng trong 10 phút. Không chia sẻ mã này với ai.');
    await flush();
    expect(mocks.auth.loginWithPhoneOtp).toHaveBeenCalledWith('0912345678', '123456');
  });

  it('403/409 sau khi nhập đúng mã: xoá ô, giữ nguyên câu hướng dẫn của API', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue(SENT);
    mocks.auth.loginWithPhoneOtp.mockRejectedValue(new ApiError('Số này cần đăng nhập bằng Zalo.', 403, 'PHONE_LOGIN_NOT_ALLOWED'));
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    typeInto(codeInput(container), '123456');
    await flush();
    expect(alertText(container)).toBe('Số này cần đăng nhập bằng Zalo.');
    expect(codeInput(container)!.value).toBe('');
  });

  it('sai mã: câu của API, xoá ô, vẫn ở bước mã', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue(SENT);
    mocks.auth.loginWithPhoneOtp.mockRejectedValue(new ApiError('Mã chưa đúng. Bạn còn 4 lần thử.', 400, 'PHONE_OTP_WRONG', { attemptsLeft: 4 }));
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    typeInto(codeInput(container), '000000');
    await flush();
    expect(alertText(container)).toBe('Mã chưa đúng. Bạn còn 4 lần thử.');
    expect(codeInput(container)!.value).toBe('');
  });

  it('số nằm ở tài khoản chưa xác minh (409): hiện câu của API, không in mã kỹ thuật', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue(SENT);
    mocks.auth.loginWithPhoneOtp.mockRejectedValue(new ApiError('Số này đang gắn với một tài khoản khác chưa xác minh. Bạn liên hệ CSKH Tubu Tree để được hỗ trợ nhé.', 409, 'PHONE_IN_USE_UNVERIFIED'));
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    typeInto(codeInput(container), '123456');
    await flush();
    expect(alertText(container)).toContain('liên hệ CSKH');
    expect(alertText(container)).not.toContain('PHONE_IN_USE');
  });

  it('vừa xin mã chưa tới một phút (429 PHONE_OTP_COOLDOWN): sang bước mã, đếm theo retryAfterSec, không báo lỗi', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockRejectedValue(new ApiError('Bạn vừa xin mã.', 429, 'PHONE_OTP_COOLDOWN', { retryAfterSec: 42 }));
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    expect(codeInput(container)).not.toBeNull();
    expect(alertText(container)).toBeNull();
    expect(resendButton(container).textContent).toBe('Gửi lại mã (42 giây)');
  });

  it.each([
    ['message', { ...SENT, zaloDelivery: 'message' }],
    ['không có loại tin (MSS cũ)', SENT],
  ])('loại tin %s: giữ chữ "đã gửi" cũ, không nhắc lời mời', async (_kind, reply) => {
    const line = 'Mã 6 số đã gửi qua Zalo tới 0912345678';
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue(reply);
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    expect(container.textContent).toContain(line);
    expect(container.textContent).toContain(loginPhoneText.ttlHint(10));
    expect(container.textContent).not.toContain('đồng ý lời mời kết bạn của Tubu Tree để nhận mã');
  });

  it('chỉ có lời mời kết bạn (invite): một dòng bảo mở Zalo đồng ý lời mời, vẫn ở bước nhập mã', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue({ ...SENT, zaloDelivery: 'invite' });
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    expect(container.textContent).toContain('Mở Zalo, đồng ý lời mời kết bạn của Tubu Tree để nhận mã.');
    expect(container.textContent).not.toContain('Mã 6 số đã gửi qua Zalo');
    expect(codeInput(container)).not.toBeNull();
  });

  it('vừa mời vừa nhắn (invite_and_message): "Mã đã gửi qua Zalo tới {số}. Chưa thấy tin? ..." một dòng', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue({ ...SENT, zaloDelivery: 'invite_and_message' });
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    expect(container.textContent).toContain('Mã đã gửi qua Zalo tới 0912345678. Chưa thấy tin? Mở Zalo, đồng ý lời mời kết bạn của Tubu Tree để nhận mã.');
    expect(codeInput(container)).not.toBeNull();
  });

  it('PHONE_OTP_USE_EMAIL: không sang bước mã, báo một dòng, mở form Email và đưa con trỏ vào ô email', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockRejectedValue(new ApiError('x', 503, 'PHONE_OTP_USE_EMAIL'));
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="email-login"]')).toBeNull();
    await openCodeStep(container);
    expect(alertText(container)).toBe('Chưa gửi được mã qua Zalo tới số này. Bạn đăng nhập bằng Email nhé.');
    expect(codeInput(container)).toBeNull();
    const email = container.querySelector<HTMLInputElement>('[data-testid="email-login"] input[type="email"]');
    expect(email).not.toBeNull();
    expect(document.activeElement).toBe(email);
    expect(byText(container, 'button', 'Dùng email')).toBeNull();
  });

  it('PHONE_OTP_USE_EMAIL khi Email đang tắt: không hứa Email, chỉ bảo chọn cách khác, không có form Email', async () => {
    mocks.config.mockResolvedValue({ ...ON, emailLoginConfigured: false });
    mocks.apiFetch.mockRejectedValue(new ApiError('x', 503, 'PHONE_OTP_USE_EMAIL'));
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    expect(alertText(container)).toBe('Chưa gửi được mã qua Zalo tới số này. Bạn chọn cách đăng nhập khác nhé.');
    expect(container.querySelector('[data-testid="email-login"]')).toBeNull();
    expect(codeInput(container)).toBeNull();
  });

  it('PHONE_OTP_USE_EMAIL khi form Email đã mở sẵn: con trỏ vẫn về ô email', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockRejectedValue(new ApiError('x', 503, 'PHONE_OTP_USE_EMAIL'));
    const { container } = mount(<LoginPage />);
    await flush();
    click(byText(container, 'button', 'Dùng email'));
    await flush();
    const email = container.querySelector<HTMLInputElement>('[data-testid="email-login"] input[type="email"]')!;
    expect(document.activeElement).not.toBe(email);
    await openCodeStep(container);
    expect(document.activeElement).toBe(email);
  });

  it('máy chủ lỗi (503): một câu hướng dẫn chung kèm lối Google/Email, ở lại bước số', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockRejectedValue(new ApiError('Service Unavailable', 503, undefined));
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    expect(alertText(container)).toBe(loginPhoneText.sendFailed);
    expect(phoneInput(container)).not.toBeNull();
  });

  it('"Đổi số" quay lại bước 1, giữ số đã gõ', async () => {
    mocks.config.mockResolvedValue(ON);
    mocks.apiFetch.mockResolvedValue(SENT);
    const { container } = mount(<LoginPage />);
    await flush();
    await openCodeStep(container);
    click(byText(container, 'button', loginPhoneText.changePhone));
    await flush();
    expect(phoneInput(container)!.value).toBe(' 0912 345 678 ');
    expect(byText(container, 'button', loginPhoneText.sendButton)!.className).toContain(ui.btnPrimary);
  });
});
