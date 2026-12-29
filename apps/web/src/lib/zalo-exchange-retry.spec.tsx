// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Lên bản mới làm API ngừng 11 giây (đo ở PROD 29/12): mã của Zalo còn nguyên, chưa máy chủ nào dùng.
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const OK = { accessToken: 't', refreshToken: '', user: { id: 'u1', fullName: 'An' } };
const down = (): Response => {
  throw new TypeError('Failed to fetch');
};

/** Mỗi phần tử của `replies` là một lần gọi đổi mã; hết danh sách thì lặp phần tử cuối. */
async function exchange(replies: (() => Response)[], link: string | null = null) {
  vi.resetModules();
  const bodies: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!/\/auth\/(zalo-oauth|link-zalo)$/.test(String(url))) return json(200, {});
      bodies.push(JSON.parse(String(init?.body)));
      return replies[Math.min(bodies.length, replies.length) - 1]!();
    }),
  );
  const { saveZaloAttempt } = await import('./zalo-oauth-attempt');
  saveZaloAttempt({ state: 's1', verifier: 'v1', to: '/gio-hang', link });
  const { AuthProvider, useAuth } = await import('./auth-context');
  let auth!: ReturnType<typeof useAuth>;
  const statuses: string[] = [];
  function Grab() {
    auth = useAuth();
    statuses.push(auth.status);
    return null;
  }
  const root: Root = createRoot(document.createElement('div'));
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <Grab />
        </AuthProvider>
      </QueryClientProvider>,
    );
  });
  statuses.length = 0;
  let result: unknown = 'chờ';
  await act(async () => {
    const run: Promise<unknown> = link ? auth.completeZaloLink('ma-1', 's1') : auth.handleCallback('ma-1', 's1');
    void run.then(
      () => (result = 'xong'),
      (e: unknown) => (result = e),
    );
  });
  // Mỗi giây một act: gộp cả phút vào một act thì React chỉ vẽ trạng thái cuối, không thấy trạng thái giữa chừng.
  for (let s = 0; s < 60; s += 1) await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
  const last = auth.status;
  act(() => root.unmount());
  return { result, bodies, last, statuses };
}

describe('đổi mã Zalo lúc API đang thay bản', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    ['đăng nhập', null],
    ['gắn Zalo', 'u-mail'],
  ])('%s: hai lần đầu API chưa nghe, lần ba xong; vẫn đúng mã và verifier đó, khách không phải bấm lại', async (_label, link) => {
    const r = await exchange([down, () => new Response('Bad Gateway', { status: 502 }), () => json(200, link ? { ...OK, zaloLink: 'LINKED' } : OK)], link);
    expect(r.result).toBe('xong');
    expect(r.bodies).toHaveLength(3);
    for (const b of r.bodies) expect(b).toMatchObject({ code: 'ma-1', codeVerifier: 'v1' });
  });

  it('trong lúc thử lại, trạng thái không nháy về "chưa đăng nhập"', async () => {
    const r = await exchange([down, down, () => json(200, OK)]);
    expect(r.statuses).toContain('loading');
    expect(r.statuses).not.toContain('idle');
    expect(r.last).toBe('authenticated');
  });

  it.each([
    ['mã bị từ chối (401)', 401, { message: 'Mã đăng nhập Zalo không hợp lệ.' }],
    ['Zalo chưa duyệt ứng dụng (503 kèm mã lỗi)', 503, { code: 'ZALO_APP_NOT_APPROVED', message: 'Đang chờ duyệt' }],
    ['lỗi trong API (500)', 500, { message: 'Internal server error' }],
  ])('%s: báo ngay, không gọi lại', async (_label, status, body) => {
    const r = await exchange([() => json(status, body)]);
    expect(r.result).toMatchObject({ status });
    expect(r.bodies).toHaveLength(1);
  });

  it('khách tải lại trang trong lúc chờ: lượt còn nguyên để đổi mã; lúc đang gửi và sau khi xong thì không', async () => {
    const seen: string[] = [];
    const stored = () => (JSON.parse(localStorage.getItem('tubu_zalo_attempts') ?? '[]') as { used?: boolean; verifier: string }[])[0];
    const note = () => seen.push(stored()?.used ? 'đã dùng' : `còn ${stored()?.verifier}`);
    window.addEventListener('tubu:api-away', note);
    const r = await exchange([() => (note(), down()), () => (note(), json(200, OK))]);
    window.removeEventListener('tubu:api-away', note);
    expect(r.result).toBe('xong');
    expect(seen).toEqual(['đã dùng', 'còn v1', 'đã dùng']);
    expect(stored()?.used).toBe(true);
  });

  it('API tắt hẳn: dừng sau khoảng nửa phút và báo lỗi, không quay mãi', async () => {
    const r = await exchange([down]);
    expect(r.result).toMatchObject({ name: 'NetworkError' });
    expect(r.bodies.length).toBeGreaterThan(5);
    expect(r.bodies.length).toBeLessThan(12);
    expect(r.last).toBe('idle');
  });
});
