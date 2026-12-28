// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client-api', async (orig) => ({
  ...(await orig<typeof import('./client-api')>()),
  restoreSession: vi.fn().mockResolvedValue({ kind: 'none' }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const APP_ID = '565779011239360460';
const MINIAPP_ID = '2070857098114207963';

// ZALO_APP_ID được đọc một lần lúc nạp module, nên mỗi ca nạp lại auth-context sau khi đặt env.
type Open = (req: { state: string; verifier: string; url: string }) => boolean;
async function startLogin(run: (start: () => Promise<void>, open: Open) => Promise<void> = (start) => start()) {
  vi.resetModules();
  const { AuthProvider, useAuth } = await import('./auth-context');
  let start: () => Promise<void> = async () => {};
  let open: Open = () => false;
  function Grab() {
    ({ startZaloLogin: start, openZaloLogin: open } = useAuth());
    return null;
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <Grab />
        </AuthProvider>
      </QueryClientProvider>,
    );
  });
  let href = '';
  const original = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin: 'https://app.tubutree.com',
      set href(v: string) {
        href = v;
      },
    },
  });
  try {
    await act(async () => {
      await run(start, open);
    });
  } finally {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
    act(() => root.unmount());
    host.remove();
  }
  return href;
}

describe('startZaloLogin dùng App ID của Zalo App', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.unstubAllEnvs());

  it('URL OAuth mang NEXT_PUBLIC_ZALO_APP_ID, không mang ID Mini App', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', APP_ID);
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', MINIAPP_ID);
    const href = await startLogin();
    const url = new URL(href);
    expect(url.origin + url.pathname).toBe('https://oauth.zaloapp.com/v4/permission');
    expect(url.searchParams.get('app_id')).toBe(APP_ID);
    expect(href).not.toContain(MINIAPP_ID);
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.tubutree.com/dang-nhap/callback');
  });

  it('chạm đúp: chỉ mở trang Zalo một lần và chỉ ghi một lượt; đã rời trang rồi quay lại thì bấm được ngay', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', APP_ID);
    localStorage.clear();
    sessionStorage.setItem('tubu_return_to', '/quay-qua');
    const attempts = () => JSON.parse(localStorage.getItem('tubu_zalo_attempts') ?? '[]') as { state: string; to: string }[];
    const opened = await startLogin(async (start) => {
      await Promise.all([start(), start()]);
      expect(attempts()).toHaveLength(1);
      expect(attempts()[0]!.to).toBe('/quay-qua');
      window.dispatchEvent(new Event('pagehide'));
      await start();
    });
    expect(attempts()).toHaveLength(2);
    expect(new URL(opened).searchParams.get('state')).toBe(attempts()[1]!.state);
  });

  it('địa chỉ tính sẵn: ghi lượt ngay trong cú chạm (đồng bộ) và để liên kết tự đi; chạm lại cùng địa chỉ không ghi thêm dòng', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', APP_ID);
    localStorage.clear();
    sessionStorage.setItem('tubu_return_to', '/quay-qua');
    const href = await startLogin(async (_start, open) => {
      const { createZaloOAuthRequest } = await import('./zalo-oauth-request');
      const req = await createZaloOAuthRequest();
      expect(open(req)).toBe(true);
      expect(open(req)).toBe(false);
      window.dispatchEvent(new Event('pagehide'));
      expect(open(req)).toBe(true);
      const list = JSON.parse(localStorage.getItem('tubu_zalo_attempts') ?? '[]') as { state: string }[];
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ state: req.state, verifier: req.verifier, to: '/quay-qua', link: null });
      expect(new URL(req.url).searchParams.get('state')).toBe(req.state);
    });
    expect(href).toBe('');
  });

  it('mất mạng: không rời trang, không ghi lượt; có mạng lại thì bấm được ngay', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', APP_ID);
    localStorage.clear();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const href = await startLogin(async (start) => {
      await expect(start()).rejects.toThrow('Máy đang mất mạng. Bạn kiểm tra kết nối rồi bấm lại nhé.');
      expect(localStorage.getItem('tubu_zalo_attempts')).toBeNull();
      online.mockReturnValue(true);
      await start();
    });
    online.mockRestore();
    expect(href).toContain('oauth.zaloapp.com');
  });

  it('WebView báo mất mạng dù đang có: chỉ nhắc một lần, bấm lại là đi', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', APP_ID);
    localStorage.clear();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const href = await startLogin(async (start) => {
      await expect(start()).rejects.toThrow('Máy đang mất mạng.');
      await start();
    });
    online.mockRestore();
    expect(href).toContain('oauth.zaloapp.com');
  });

  it('chỉ có ID Mini App, thiếu App ID: không chuyển trang (không dùng ID Mini App thay thế)', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', '');
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', MINIAPP_ID);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const err = (await startLogin().then(() => null, (e: unknown) => e)) as Error;
    expect(err.message).toBe('Đăng nhập Zalo đang tạm ngưng. Bạn chọn cách đăng nhập khác nhé.');
    expect(err.message).not.toContain('NEXT_PUBLIC');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('NEXT_PUBLIC_ZALO_APP_ID'));
    log.mockRestore();
  });
});

// W75-01: "Xác minh bằng Zalo" ghi id tài khoản đang đăng nhập, để trang nhận mã chỉ gắn Zalo vào đúng tài khoản đã bấm.
async function startLink(sessionUser: { id: string } | null) {
  vi.resetModules();
  const api = await import('./client-api');
  if (sessionUser) {
    localStorage.setItem('tubu_web_session', '1');
    vi.mocked(api.restoreSession).mockResolvedValue({ kind: 'ok', data: { accessToken: 't', user: sessionUser } });
  }
  const { AuthProvider, useAuth } = await import('./auth-context');
  let link: (returnTo: string) => Promise<void> = async () => {};
  function Grab() {
    link = useAuth().startZaloLink;
    return null;
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <Grab />
        </AuthProvider>
      </QueryClientProvider>,
    );
  });
  let href = '';
  const original = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      origin: 'https://app.tubutree.com',
      set href(v: string) {
        href = v;
      },
    },
  });
  try {
    await act(async () => {
      await link('/tai-khoan/ho-so#xac-minh-zalo');
    });
  } finally {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
  }
  return href;
}

describe('startZaloLink (W75-01)', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.unstubAllEnvs());

  it('có phiên: nhớ nơi quay lại và id tài khoản đã bấm, rồi đi cùng vòng Zalo OAuth với đăng nhập', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', APP_ID);
    const href = await startLink({ id: 'u-mail' });
    expect(new URL(href).searchParams.get('redirect_uri')).toBe('https://app.tubutree.com/dang-nhap/callback');
    expect(sessionStorage.getItem('tubu_oauth_intent')).toBe('u-mail');
    expect(sessionStorage.getItem('tubu_return_to')).toBe('/tai-khoan/ho-so#xac-minh-zalo');
  });

  it('không có phiên: báo đăng nhập lại, không ghi ý định gắn, không rời trang', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', APP_ID);
    await expect(startLink(null)).rejects.toThrow('Phiên đăng nhập Email đã hết');
    expect(sessionStorage.getItem('tubu_oauth_intent')).toBeNull();
  });

  it('đăng nhập Zalo thường xoá ý định gắn còn sót', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', APP_ID);
    sessionStorage.setItem('tubu_oauth_intent', 'u-cu');
    await startLogin();
    expect(sessionStorage.getItem('tubu_oauth_intent')).toBeNull();
  });
});
