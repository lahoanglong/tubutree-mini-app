// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';

vi.mock('zmp-sdk/apis', () => ({
  setStorage: vi.fn(),
  getStorage: vi.fn(),
  removeStorage: vi.fn(),
}));
vi.mock('../services/api', async (importOriginal) => ({
  // getErrorMessage thật: lời "bị khoá" phải đúng là lời máy chủ qua cùng hàm các màn đang dùng.
  ...(await importOriginal<Record<string, unknown>>()),
  api: { post: vi.fn() },
  setAccessToken: vi.fn(),
  setAuthReady: vi.fn(),
  setUnauthorizedHandler: vi.fn(),
  loginGuest: vi.fn(),
  loginZaloMiniApp: vi.fn(),
  refreshTokens: vi.fn(),
  ensurePhoneApi: vi.fn(),
}));
vi.mock('../services/zmp-bridge', () => ({
  getZaloAccessToken: vi.fn(),
  requestZaloPhoneToken: vi.fn(),
  getLaunchReferral: vi.fn(() => undefined),
}));

vi.mock('../services/first-touch', () => ({ loadFirstTouch: vi.fn(async () => undefined) }));

import { getStorage, setStorage, removeStorage } from 'zmp-sdk/apis';
import { loadFirstTouch } from '../services/first-touch';
import { api, loginGuest, loginZaloMiniApp, refreshTokens, setUnauthorizedHandler, ensurePhoneApi, setAccessToken } from '../services/api';
import { HttpError } from '../services/http';
import { createQueryClient } from '../services/query-client';
import type { QueryClient } from '@tanstack/react-query';
import { getZaloAccessToken, requestZaloPhoneToken } from '../services/zmp-bridge';
import type { LoginResponse, AuthUser } from '@tubutree/shared-types';
import { useAuthStore, setLogoutCleanup, resetDeviceIdCacheForTests } from './auth';
import { markCtvTouched, wasCtvTouched } from './storefront-context';
import { vi as copy } from '../i18n/vi';

const mockedGetStorage = vi.mocked(getStorage);
const mockedSetStorage = vi.mocked(setStorage);
const mockedRemoveStorage = vi.mocked(removeStorage);
const mockedLoginGuest = vi.mocked(loginGuest);
const mockedLoginZalo = vi.mocked(loginZaloMiniApp);
const mockedRefresh = vi.mocked(refreshTokens);
const mockedSetUnauthorizedHandler = vi.mocked(setUnauthorizedHandler);
const mockedGetZaloAccessToken = vi.mocked(getZaloAccessToken);
const mockedRequestZaloPhoneToken = vi.mocked(requestZaloPhoneToken);
const mockedEnsurePhoneApi = vi.mocked(ensurePhoneApi);
const mockedApiPost = vi.mocked(api.post);

const httpFail = (status?: number, data?: unknown) => new HttpError('fail', status ? undefined : 'ERR_NETWORK', status ? { status, data } : undefined);
const blocked = () => httpFail(401, { statusCode: 401, code: 'ACCOUNT_BLOCKED', message: 'Tài khoản đã bị khoá.' });

// auth.ts đăng ký handler 401 1 LẦN lúc module load (top-level side effect), TRƯỚC
// beforeEach đầu tiên — chụp lại ngay bây giờ, vì vi.clearAllMocks() trong beforeEach
// sẽ xoá sạch lịch sử gọi mock (kể cả lần gọi lúc load module này).
const unauthorizedHandler = mockedSetUnauthorizedHandler.mock.calls[0]?.[0];

function loginResponse(id: string, zaloId?: string): LoginResponse {
  return {
    accessToken: `access-${id}`,
    refreshToken: `refresh-${id}`,
    user: {
      id,
      zaloId,
      role: 'CUSTOMER',
      referralCode: 'REF1',
      pointsBalance: 0,
      walletBalance: 0,
      pointsConvertedBalance: 0,
    } as AuthUser,
  };
}

/** Flush cả microtask lẫn 1 vòng macrotask — dùng khi cần chờ một promise "chạy nền" (không được
 *  await trực tiếp, vd upgradeGuestSilently()) tiến thêm vài bước trước khi assert. */
async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  vi.clearAllMocks();
  resetDeviceIdCacheForTests();
  mockedSetStorage.mockResolvedValue(undefined as never);
  mockedRemoveStorage.mockResolvedValue(undefined as never);
  mockedGetStorage.mockResolvedValue({});
  useAuthStore.setState({ user: null, status: 'loading', error: undefined });
});

describe('nguồn chạm đầu đi kèm đăng nhập tạo tài khoản', () => {
  const firstTouch = { source: 'shopee', campaign: 'card-2610', at: '2026-10-18T00:00:00.000Z' };

  beforeEach(() => {
    vi.mocked(loadFirstTouch).mockResolvedValue(firstTouch);
  });
  afterEach(() => {
    vi.mocked(loadFirstTouch).mockResolvedValue(undefined);
  });

  it('login(): gửi firstTouch ở đăng nhập Zalo', async () => {
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(loginResponse('u1', 'z1'));
    await useAuthStore.getState().login();
    expect(mockedLoginZalo).toHaveBeenCalledWith('c', 'a', undefined, undefined, firstTouch);
  });

  it('login(): Zalo lỗi → đăng nhập khách cũng gửi firstTouch', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('g1'));
    await useAuthStore.getState().login();
    expect(mockedLoginGuest).toHaveBeenCalledWith(expect.any(String), undefined, firstTouch);
  });

  it('restore() không có phiên: đăng nhập Zalo và đăng nhập khách đều gửi firstTouch', async () => {
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockRejectedValueOnce(new Error('zalo down'));
    mockedLoginGuest.mockResolvedValue(loginResponse('g1'));
    await useAuthStore.getState().restore();
    expect(mockedLoginZalo).toHaveBeenCalledWith('c', 'a', undefined, undefined, firstTouch);
    expect(mockedLoginGuest).toHaveBeenCalledWith(expect.any(String), undefined, firstTouch);
  });

  it('restore() bằng refresh token còn hạn: không đụng tới nguồn chạm đầu (tài khoản đã có không bị ghi lại)', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'rt' });
    mockedRefresh.mockResolvedValue(loginResponse('u1', 'z1'));
    await useAuthStore.getState().restore();
    expect(loadFirstTouch).not.toHaveBeenCalled();
  });

  it('không có chạm đầu (mở app trần) → vẫn đăng nhập bình thường, tham số vắng', async () => {
    vi.mocked(loadFirstTouch).mockResolvedValue(undefined);
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(loginResponse('u1', 'z1'));
    await useAuthStore.getState().login();
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(mockedLoginZalo).toHaveBeenCalledWith('c', 'a', undefined, undefined, undefined);
  });
});

describe('useAuthStore.login — guest fallback', () => {
  it('Zalo chưa khả dụng (login lỗi) → tự fallback đăng nhập khách, app vẫn dùng được', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('guest-1'));

    await useAuthStore.getState().login();

    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('guest-1');
  });

  it('cả Zalo lẫn guest đều lỗi (mất mạng/server) → status error, không treo vĩnh viễn ở loading', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockRejectedValue(new Error('Network Error'));

    await useAuthStore.getState().login();

    expect(useAuthStore.getState().status).toBe('error');
  });

  it('khách bị giới hạn tốc độ (429) ở loginGuest → status error, câu "thao tác quá nhanh"', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockRejectedValue(httpFail(429));

    await useAuthStore.getState().login();

    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionRateLimited);
  });
});

describe('useAuthStore.login — bấm đăng nhập lúc đang khôi phục phiên', () => {
  function pendingRefresh() {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    let settle!: { ok: (v: LoginResponse) => void; fail: (e: unknown) => void };
    mockedRefresh.mockReturnValue(
      new Promise<LoginResponse>((resolve, reject) => {
        settle = { ok: resolve, fail: reject };
      }),
    );
    return () => settle;
  }

  it('khôi phục ra phiên: login() chờ rồi thôi, không đăng nhập lại từ đầu đè phiên vừa khôi phục', async () => {
    const settle = pendingRefresh();
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('guest-x'));

    const restoring = useAuthStore.getState().restore();
    const loggingIn = useAuthStore.getState().login();
    await flush();
    const loginsBeforeRestoreDone = mockedLoginGuest.mock.calls.length + mockedLoginZalo.mock.calls.length;
    settle().ok(loginResponse('u1', 'zalo-1'));
    await Promise.all([restoring, loggingIn]);

    expect(loginsBeforeRestoreDone).toBe(0);
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('u1');
  });

  it('khôi phục không ra phiên (lỗi mạng): login() chờ xong rồi mới đăng nhập', async () => {
    const settle = pendingRefresh();
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('guest-1'));

    const restoring = useAuthStore.getState().restore();
    const loggingIn = useAuthStore.getState().login();
    await flush();
    const guestBeforeRestoreDone = mockedLoginGuest.mock.calls.length;
    settle().fail(httpFail());
    await Promise.all([restoring, loggingIn]);

    expect(guestBeforeRestoreDone).toBe(0);
    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('guest-1');
  });

  it('khôi phục ra khoá (về idle kèm lời máy chủ): login() chờ xong rồi mới thử lại, lời khoá vẫn còn để báo', async () => {
    const settle = pendingRefresh();
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'z' } as never);
    mockedLoginZalo.mockRejectedValue(blocked());

    const restoring = useAuthStore.getState().restore();
    const loggingIn = useAuthStore.getState().login();
    await flush();
    const zaloBeforeRestoreDone = mockedLoginZalo.mock.calls.length;
    settle().fail(blocked());
    await Promise.all([restoring, loggingIn]);

    expect(zaloBeforeRestoreDone).toBe(0);
    // Một lần của restore() sau khi refresh bị từ chối, một lần của login() sau khi restore() xong; không có lần nào chạy song song.
    expect(mockedLoginZalo).toHaveBeenCalledTimes(2);
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toBe('Tài khoản đã bị khoá.');
  });

  it('bấm đăng nhập hai lần liền: chỉ một lần đăng nhập', async () => {
    useAuthStore.setState({ user: null, status: 'idle', error: undefined });
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('guest-1'));

    await Promise.all([useAuthStore.getState().login(), useAuthStore.getState().login()]);

    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('authenticated');
  });
});

describe('useAuthStore — restore() và login() chồng nhau', () => {
  function deferredGuest() {
    let ok!: (v: LoginResponse) => void;
    mockedLoginGuest.mockReturnValue(
      new Promise<LoginResponse>((resolve) => {
        ok = resolve;
      }),
    );
    return (v: LoginResponse) => ok(v);
  }

  it('hai restore() chồng nhau khi máy chưa có phiên: chỉ một lần đăng nhập ngầm', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    const finish = deferredGuest();

    const a = useAuthStore.getState().restore();
    const b = useAuthStore.getState().restore();
    await flush();
    finish(loginResponse('guest-1'));
    await Promise.all([a, b]);

    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('restore() gọi lúc login() đang chạy mà login() ra khoá: không đăng nhập lại', async () => {
    useAuthStore.setState({ user: null, status: 'idle', error: undefined });
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    let fail!: (e: unknown) => void;
    mockedLoginGuest.mockReturnValue(
      new Promise<LoginResponse>((_, reject) => {
        fail = reject;
      }),
    );

    const loggingIn = useAuthStore.getState().login();
    await flush();
    const restoring = useAuthStore.getState().restore();
    await flush();
    fail(blocked());
    await Promise.all([loggingIn, restoring]);

    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(mockedRefresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toBe('Tài khoản đã bị khoá.');
  });

  it('restore() gọi lúc login() đang chạy mà ra khoá và xoá token ném lỗi: vẫn báo khoá, restore() không đăng nhập lại', async () => {
    useAuthStore.setState({ user: null, status: 'idle', error: undefined });
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    // Khoá rồi xoá token ném lỗi: applyBlocked ném trước khi đặt 'idle', login() reject khi phiên vẫn 'loading'.
    mockedRemoveStorage.mockRejectedValueOnce(new Error('storage broken'));
    let fail!: (e: unknown) => void;
    mockedLoginGuest.mockReturnValueOnce(
      new Promise<LoginResponse>((_, reject) => {
        fail = reject;
      }),
    );

    const loggingIn = useAuthStore.getState().login();
    await flush();
    const restoring = useAuthStore.getState().restore();
    await flush();
    fail(blocked());
    const [login] = await Promise.allSettled([loggingIn, restoring]);

    // Xoá token hỏng là việc dọn best-effort: không được làm login() ném và để phiên kẹt 'loading'.
    expect(login.status).toBe('fulfilled');
    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toBe('Tài khoản đã bị khoá.');
  });

  it('restore() gọi lúc login() đang chạy: chờ login() xong, ra phiên rồi thì không đăng nhập lại', async () => {
    useAuthStore.setState({ user: null, status: 'idle', error: undefined });
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    const finish = deferredGuest();

    const loggingIn = useAuthStore.getState().login();
    await flush();
    const restoring = useAuthStore.getState().restore();
    await flush();
    finish(loginResponse('guest-1'));
    await Promise.all([loggingIn, restoring]);

    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(mockedRefresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).toBe('guest-1');
  });
});

describe('useAuthStore.restore — refresh dedup', () => {
  it('2 lời gọi restore() chồng nhau chỉ gọi refreshTokens 1 lần (BE xoay refresh token single-use)', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    let resolveRefresh!: (v: LoginResponse) => void;
    mockedRefresh.mockReturnValue(
      new Promise<LoginResponse>((resolve) => {
        resolveRefresh = resolve;
      }),
    );

    const p1 = useAuthStore.getState().restore();
    const p2 = useAuthStore.getState().restore();
    resolveRefresh(loginResponse('u1'));
    await Promise.all([p1, p2]);

    expect(mockedRefresh).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('chưa có refresh token lưu + Zalo chưa khả dụng → fallback khách theo deviceId', async () => {
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('guest-2'));

    await useAuthStore.getState().restore();

    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('refresh token đã lưu nhưng BE từ chối (401, hết hạn/đã bị xoay) → xoá refresh cũ rồi thử đăng nhập ngầm', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'expired' });
    mockedRefresh.mockRejectedValue({ isHttpError: true, response: { status: 401 } });
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    mockedLoginZalo.mockResolvedValue(loginResponse('u2'));

    await useAuthStore.getState().restore();

    expect(mockedRemoveStorage).toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('u2');
  });

  it('refresh lỗi mạng/timeout (không có response) mà máy còn refresh token → KHÔNG xoá token, KHÔNG đăng nhập lại từ đầu, status error để thử lại sau', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    mockedRefresh.mockRejectedValue({ isHttpError: true, message: 'Network Error', response: undefined });
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    mockedLoginZalo.mockResolvedValue(loginResponse('u4'));

    await useAuthStore.getState().restore();

    expect(mockedRemoveStorage).not.toHaveBeenCalled();
    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionUnavailable);
  });

  it.each([
    [503, copy.errors.sessionUnavailable],
    [429, copy.errors.sessionRateLimited],
  ])('refresh bị %i khi máy còn token → không gọi loginZaloMiniApp, không loginGuest, status error kèm đúng lý do', async (status, text) => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    mockedRefresh.mockRejectedValue(httpFail(status));
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });

    await useAuthStore.getState().restore();

    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(text);
  });
});

describe('làm mới phiên im lặng (màn vòng quay tự hỏi lại, khách không bấm gì)', () => {
  it.each([429, 401])('refresh trả %i: không đổi trạng thái đăng nhập, không xoá token', async (status) => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    mockedRefresh.mockRejectedValue(httpFail(status));
    useAuthStore.setState({ user: loginResponse('u1').user, status: 'authenticated', error: undefined });

    expect(await unauthorizedHandler!(true)).toBeNull();

    expect(useAuthStore.getState()).toMatchObject({ status: 'authenticated', user: { id: 'u1' } });
    expect(useAuthStore.getState().error).toBeUndefined();
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
  });
});

describe('useAuthStore — mất mạng lúc khôi phục phiên', () => {
  function offlineEverything(): void {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    mockedRefresh.mockRejectedValue({ isHttpError: true, message: 'Network Error', response: undefined });
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockRejectedValue(new Error('Network Error'));
  }

  it('restore() hết cách (refresh, Zalo, khách đều lỗi mạng) → status error kèm câu tiếng Việt, không lộ "Network Error"', async () => {
    offlineEverything();

    await useAuthStore.getState().restore();

    const s = useAuthStore.getState();
    expect(s.status).toBe('error');
    expect(s.error).toBe(copy.errors.sessionUnavailable);
    expect(s.error).not.toMatch(/network/i);
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
  });

  it('login() hết cách → status error kèm câu tiếng Việt, không lộ message thô của trình duyệt', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockRejectedValue(new Error('timeout of 15000ms exceeded'));

    await useAuthStore.getState().login();

    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionUnavailable);
  });

  it('có mạng lại rồi restore() lần nữa → vào lại được, xoá câu lỗi cũ', async () => {
    offlineEverything();
    await useAuthStore.getState().restore();
    expect(useAuthStore.getState().status).toBe('error');

    mockedRefresh.mockResolvedValue(loginResponse('u-back'));
    await useAuthStore.getState().restore();

    const s = useAuthStore.getState();
    expect(s.status).toBe('authenticated');
    expect(s.user?.id).toBe('u-back');
    expect(s.error).toBeUndefined();
  });

  it('đã đăng nhập mà làm mới phiên (vd sau khi đặt hàng) gặp lỗi mạng → giữ nguyên phiên, không nháy loading, không rơi sang error', async () => {
    useAuthStore.setState({ user: loginResponse('u-keep').user, status: 'authenticated', error: undefined });
    offlineEverything();
    const seen: string[] = [];
    const unsub = useAuthStore.subscribe((s) => seen.push(s.status));

    await useAuthStore.getState().restore();
    unsub();

    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('u-keep');
    expect(seen).not.toContain('loading');
    expect(seen).not.toContain('error');
  });
});

describe('useAuthStore.restore — nâng cấp ngầm phiên khách sang Zalo (A7-01)', () => {
  it('refresh() trả về phiên KHÁCH (zaloId guest_*) → restore() trả về NGAY (không chặn UI) nhưng đã bắt đầu thử nâng cấp NỀN qua ensurePhoneApi (không xin SĐT); nâng cấp xong thì tự chuyển sang danh tính Zalo thật', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    mockedRefresh.mockResolvedValue(loginResponse('guest-1', 'guest_dev1'));
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    let resolveEnsure!: (v: LoginResponse) => void;
    mockedEnsurePhoneApi.mockReturnValue(
      new Promise<LoginResponse>((resolve) => {
        resolveEnsure = resolve;
      }),
    );

    await useAuthStore.getState().restore();

    // restore() không chờ nâng cấp nền — nhưng đã BẮT ĐẦU nó (gọi Zalo silent) trước khi return.
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('guest-1');
    expect(mockedGetZaloAccessToken).toHaveBeenCalledTimes(1);

    await flush();
    expect(mockedEnsurePhoneApi).toHaveBeenCalledWith('c1', 'zalo-at'); // KHÔNG kèm phoneToken — không xin SĐT
    expect(mockedRequestZaloPhoneToken).not.toHaveBeenCalled();

    // Nâng cấp nền xong (thành công) → tự chuyển sang danh tính Zalo thật, không cần mở lại app.
    resolveEnsure(loginResponse('real-1', 'z-real'));
    await flush();
    expect(useAuthStore.getState().user?.id).toBe('real-1');
  });

  it('refresh() trả về phiên ĐÃ LÀ Zalo thật (zaloId không có tiền tố guest_) → KHÔNG thử nâng cấp lại (tránh gọi Zalo thừa mỗi lần mở app)', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    mockedRefresh.mockResolvedValue(loginResponse('u5', 'z-real-5'));

    await useAuthStore.getState().restore();
    await flush();

    expect(mockedGetZaloAccessToken).not.toHaveBeenCalled();
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
  });

  it('nâng cấp ngầm thất bại (Zalo trên máy vẫn chưa khả dụng) → giữ nguyên phiên khách, không lỗi/crash, thử lại ở lần mở app sau', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    mockedRefresh.mockResolvedValue(loginResponse('guest-2', 'guest_dev2'));
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));

    await useAuthStore.getState().restore();
    await flush();

    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('guest-2'); // vẫn là khách, không đổi, không sập app
  });
});

describe('useAuthStore.ensurePhone — A7-01: không tự đăng nhập lại từ đầu, dùng endpoint an toàn ensurePhoneApi', () => {
  it('user hiện tại đã có phone → trả về ngay, không gọi Zalo/API nào', async () => {
    useAuthStore.setState({ user: { id: 'u1', phone: '0900000000' } as AuthUser, status: 'authenticated' });

    const phone = await useAuthStore.getState().ensurePhone();

    expect(phone).toBe('0900000000');
    expect(mockedRequestZaloPhoneToken).not.toHaveBeenCalled();
  });

  it('user từ chối chia sẻ SĐT (getPhoneNumber trả null) → trả null, không gọi Zalo login/ensurePhoneApi', async () => {
    useAuthStore.setState({ user: { id: 'guest-1' } as AuthUser, status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValue(null);

    const phone = await useAuthStore.getState().ensurePhone();

    expect(phone).toBeNull();
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
  });

  it('gọi ensurePhoneApi() (KHÔNG loginZaloMiniApp — đường login-từ-đầu cũ) — dù BE trả về MỘT USER KHÁC (đã nâng cấp/gộp), FE chỉ tin theo kết quả BE, không tự so sánh/giữ id cũ', async () => {
    useAuthStore.setState({ user: { id: 'guest-1' } as AuthUser, status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValue('phone-token');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    const upgraded = loginResponse('real-1', 'z-real');
    upgraded.user = { ...upgraded.user, phone: '0911111111' };
    mockedEnsurePhoneApi.mockResolvedValue(upgraded);

    const phone = await useAuthStore.getState().ensurePhone();

    expect(mockedLoginZalo).not.toHaveBeenCalled(); // KHÔNG dùng đường login-từ-đầu (A7-01)
    expect(mockedEnsurePhoneApi).toHaveBeenCalledWith('c1', 'zalo-at', 'phone-token');
    expect(useAuthStore.getState().user?.id).toBe('real-1'); // FE chuyển đúng theo quyết định của BE
    expect(phone).toBe('0911111111');
  });

  it('ensurePhoneApi lỗi (mạng/BE từ chối vd ConflictException) → trả null, không crash, không đổi user hiện tại', async () => {
    useAuthStore.setState({ user: { id: 'guest-1' } as AuthUser, status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValue('phone-token');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    mockedEnsurePhoneApi.mockRejectedValue(new Error('network'));

    const phone = await useAuthStore.getState().ensurePhone();

    expect(phone).toBeNull();
    expect(useAuthStore.getState().user?.id).toBe('guest-1');
  });
});

describe('useAuthStore.linkZalo — nối Zalo cho phiên khách khi khách bấm nút', () => {
  const guest = (phone?: string) => useAuthStore.setState({ user: { id: 'guest-1', zaloId: 'guest_d1', phone } as AuthUser, status: 'authenticated' });

  it('phiên khách đã có SĐT: nối qua ensurePhoneApi, không xin lại SĐT, không đăng nhập từ đầu', async () => {
    guest('0900000000');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    mockedEnsurePhoneApi.mockResolvedValue(loginResponse('real-1', 'z-real'));

    await expect(useAuthStore.getState().linkZalo()).resolves.toBe(true);

    expect(mockedEnsurePhoneApi).toHaveBeenCalledWith('c1', 'zalo-at');
    expect(mockedRequestZaloPhoneToken).not.toHaveBeenCalled();
    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).toBe('real-1');
  });

  it('phiên khách chưa có SĐT: nối Zalo luôn, không mở hộp xin SĐT', async () => {
    guest();
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    mockedEnsurePhoneApi.mockResolvedValue(loginResponse('real-1', 'z-real'));

    await expect(useAuthStore.getState().linkZalo()).resolves.toBe(true);
    expect(mockedRequestZaloPhoneToken).not.toHaveBeenCalled();
    expect(mockedEnsurePhoneApi).toHaveBeenCalledWith('c1', 'zalo-at');
    expect(useAuthStore.getState().user?.id).toBe('real-1');
  });

  it('máy không có Zalo: false, giữ phiên', async () => {
    guest();
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    await expect(useAuthStore.getState().linkZalo()).resolves.toBe(false);
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).toBe('guest-1');
  });

  it('máy chủ từ chối (Zalo trên máy khác phiên): ném lỗi để nút nói đúng lý do', async () => {
    guest('0900000000');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    mockedEnsurePhoneApi.mockRejectedValue(httpFail(409, { message: 'Tài khoản Zalo trên máy hiện khác' }));
    await expect(useAuthStore.getState().linkZalo()).rejects.toThrow('fail');
    expect(useAuthStore.getState().user?.id).toBe('guest-1');
  });
});

describe.each([
  ['login()', () => useAuthStore.getState().login()],
  ['restore() chưa có phiên', () => useAuthStore.getState().restore()],
])('%s — lỗi tạm của máy chủ không đẩy khách về tài khoản Khách', (_name, run) => {
  beforeEach(() => {
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
  });

  it.each([
    ['503', () => httpFail(503)],
    ['không có response (mạng/timeout)', () => httpFail()],
  ])('zalo-mini-app %s → không loginGuest, status error, câu mất kết nối', async (_label, makeErr) => {
    mockedLoginZalo.mockRejectedValue(makeErr());

    await run();

    expect(mockedLoginGuest).not.toHaveBeenCalled();
    const s = useAuthStore.getState();
    expect(s.status).toBe('error');
    expect(s.error).toBe(copy.errors.sessionUnavailable);
    expect(s.user).toBeNull();
  });

  it('zalo-mini-app 429 (giới hạn tốc độ) → không loginGuest, status error, câu "thao tác quá nhanh" thay cho "mất kết nối"', async () => {
    mockedLoginZalo.mockRejectedValue(httpFail(429, { message: 'ThrottlerException: Too Many Requests' }));

    await run();

    expect(mockedLoginGuest).not.toHaveBeenCalled();
    const s = useAuthStore.getState();
    expect(s.status).toBe('error');
    expect(s.error).toBe(copy.errors.sessionRateLimited);
    expect(s.error).not.toBe(copy.errors.sessionUnavailable);
  });

  it('zalo-mini-app 401 ACCOUNT_BLOCKED → không loginGuest, status idle, error là lời máy chủ, xoá refresh token', async () => {
    mockedLoginZalo.mockRejectedValue(blocked());

    await run();

    expect(mockedLoginGuest).not.toHaveBeenCalled();
    const s = useAuthStore.getState();
    expect(s.status).toBe('idle');
    expect(s.error).toContain('bị khoá');
    expect(mockedRemoveStorage).toHaveBeenCalled();
  });

  it('getZaloAccessToken ném -1401 (app chưa kích hoạt) → vẫn loginGuest', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(Object.assign(new Error('app chua kich hoat'), { code: -1401 }));
    mockedLoginGuest.mockResolvedValue(loginResponse('guest-x'));

    await run();

    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('zalo-mini-app 401 khác (Zalo từ chối access token) vẫn rơi xuống khách như trước', async () => {
    mockedLoginZalo.mockRejectedValue(httpFail(401, { message: 'Không xác thực được tài khoản Zalo.' }));
    mockedLoginGuest.mockResolvedValue(loginResponse('guest-y'));

    await run();

    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('authenticated');
  });
});

describe('restore() — tài khoản bị khoá lúc có refresh token', () => {
  it('refresh 401 ACCOUNT_BLOCKED → xoá token rồi báo khoá, không loginGuest', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored' });
    mockedRefresh.mockRejectedValue(blocked());
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockRejectedValue(blocked());

    await useAuthStore.getState().restore();

    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toContain('bị khoá');
  });

  it('đang đăng nhập mà làm mới gặp 503 từ Zalo login → giữ nguyên phiên, không loginGuest', async () => {
    useAuthStore.setState({ user: loginResponse('u-keep', 'z1').user, status: 'authenticated', error: undefined });
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockRejectedValue(httpFail(503));

    await useAuthStore.getState().restore();

    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('u-keep');
  });

  it('đang đăng nhập mà tài khoản bị khoá giữa phiên (refresh + Zalo login đều ACCOUNT_BLOCKED) → về idle kèm lời khoá, không giữ user', async () => {
    useAuthStore.setState({ user: loginResponse('u-keep', 'z1').user, status: 'authenticated', error: undefined });
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored' });
    mockedRefresh.mockRejectedValue(blocked());
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockRejectedValue(blocked());

    await useAuthStore.getState().restore();

    expect(mockedLoginGuest).not.toHaveBeenCalled();
    const s = useAuthStore.getState();
    expect(s.status).toBe('idle');
    expect(s.user).toBeNull();
    expect(s.error).toContain('bị khoá');
    expect(mockedRemoveStorage).toHaveBeenCalled();
  });

  it('đang đăng nhập, ngoài Zalo, tài khoản khách bị khoá giữa phiên (loginGuest ACCOUNT_BLOCKED) → về idle kèm lời khoá', async () => {
    useAuthStore.setState({ user: loginResponse('g-keep').user, status: 'authenticated', error: undefined });
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored' });
    mockedRefresh.mockRejectedValue(blocked());
    mockedGetZaloAccessToken.mockRejectedValue(Object.assign(new Error('not in zalo'), { code: -1401 }));
    mockedLoginGuest.mockRejectedValue(blocked());

    await useAuthStore.getState().restore();

    const s = useAuthStore.getState();
    expect(s.status).toBe('idle');
    expect(s.user).toBeNull();
    expect(s.error).toContain('bị khoá');
  });

  it('tài khoản bị khoá → dọn cache như đăng xuất (điểm, ví đã tải không còn hiện), mọi đường đăng nhập', async () => {
    const cleanup = vi.fn();
    setLogoutCleanup(cleanup);
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockRejectedValue(blocked());
    await useAuthStore.getState().login();
    expect(cleanup).toHaveBeenCalledTimes(1);

    mockedGetZaloAccessToken.mockRejectedValue(Object.assign(new Error('not in zalo'), { code: -1401 }));
    mockedLoginGuest.mockRejectedValue(blocked());
    await useAuthStore.getState().restore();
    expect(cleanup).toHaveBeenCalledTimes(2);
  });
});

describe('useAuthStore.ensurePhoneOrThrow — lỗi liên kết Zalo không bị nuốt', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'guest-1', zaloId: 'guest_h_abc' } as AuthUser, status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValue('phone-token');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
  });

  it('409 của máy chủ → ném HttpError mang lời máy chủ; ensurePhone() cũ vẫn trả null', async () => {
    const conflict = httpFail(409, { message: 'Số điện thoại này đã gắn với một tài khoản khác.' });
    mockedEnsurePhoneApi.mockRejectedValue(conflict);

    await expect(useAuthStore.getState().ensurePhoneOrThrow()).rejects.toBe(conflict);
    expect(await useAuthStore.getState().ensurePhone()).toBeNull();
    expect(useAuthStore.getState().user?.id).toBe('guest-1');
  });

  it('chưa có phiên (user null, vd đăng nhập vừa bị khoá) → trả null, không mở sheet SĐT, không gọi API', async () => {
    useAuthStore.setState({ user: null, status: 'idle' });

    await expect(useAuthStore.getState().ensurePhoneOrThrow()).resolves.toBeNull();
    expect(mockedRequestZaloPhoneToken).not.toHaveBeenCalled();
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
  });

  it('Zalo không khả dụng (getZaloAccessToken ném -1401) → trả null như khi khách từ chối, không gọi API', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(Object.assign(new Error('app chua kich hoat'), { code: -1401 }));

    await expect(useAuthStore.getState().ensurePhoneOrThrow()).resolves.toBeNull();
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
  });

  it('khách từ chối sheet SĐT → trả null (không ném), không gọi API', async () => {
    mockedRequestZaloPhoneToken.mockResolvedValue(null);

    await expect(useAuthStore.getState().ensurePhoneOrThrow()).resolves.toBeNull();
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
  });

  it('thành công → trả SĐT, đổi user theo máy chủ', async () => {
    const up = loginResponse('real-1', 'z-real');
    up.user = { ...up.user, phone: '0911111111' };
    mockedEnsurePhoneApi.mockResolvedValue(up);

    await expect(useAuthStore.getState().ensurePhoneOrThrow()).resolves.toBe('0911111111');
    expect(useAuthStore.getState().user?.id).toBe('real-1');
  });
});

describe('useAuthStore.ensurePhoneOrThrow({ reverify }) — tài khoản đã có số nhưng chưa xác minh', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'u1', zaloId: 'z1', phone: '0900000000' } as AuthUser, status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValue('phone-token');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
  });

  it('xin lại số Zalo và gửi máy chủ, không trả ngay số đang lưu', async () => {
    const res = loginResponse('u1', 'z1');
    res.user.phone = '0900000000';
    mockedEnsurePhoneApi.mockResolvedValue(res);

    await expect(useAuthStore.getState().ensurePhoneOrThrow({ reverify: true })).resolves.toBe('0900000000');
    expect(mockedEnsurePhoneApi).toHaveBeenCalledWith('c1', 'zalo-at', 'phone-token');
  });

  it('khách từ chối sheet → null, số đang lưu giữ nguyên', async () => {
    mockedRequestZaloPhoneToken.mockResolvedValue(null);

    await expect(useAuthStore.getState().ensurePhoneOrThrow({ reverify: true })).resolves.toBeNull();
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.phone).toBe('0900000000');
  });
});

describe('useAuthStore.ensurePhoneOrThrow — gộp các lần gọi chồng nhau (một hộp xin SĐT, một lần liên kết)', () => {
  const store = () => useAuthStore.getState();
  const guest = (id = 'guest-1') => ({ id, zaloId: `guest_h_${id}` }) as AuthUser;
  const linked = (id: string, phone: string): LoginResponse => {
    const res = loginResponse(id, `z-${id}`);
    res.user = { ...res.user, phone };
    return res;
  };
  const revoked = (token: string) => mockedApiPost.mock.calls.some((c) => c[0] === '/auth/logout' && (c[1] as { refreshToken: string }).refreshToken === token);

  // Lưới an toàn: promise còn treo cuối test được thả để khoá in-flight (module-level) không rò sang test sau.
  const unsettled: Array<() => void> = [];
  function deferred<T>(fallback: T) {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    unsettled.push(() => resolve(fallback));
    return { promise, resolve, reject };
  }
  /** Chỉ microtask, không timer: đủ để các await nối tiếp của một lần liên kết chạy tới chỗ chờ kế tiếp. */
  async function drain(): Promise<void> {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  }

  beforeEach(() => {
    useAuthStore.setState({ user: guest(), status: 'authenticated' });
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    mockedApiPost.mockResolvedValue({} as never);
  });
  afterEach(async () => {
    for (const settle of unsettled.splice(0)) settle();
    await drain();
    mockedRequestZaloPhoneToken.mockReset();
    mockedEnsurePhoneApi.mockReset();
    mockedGetZaloAccessToken.mockReset();
  });

  it('hai lần gọi cùng nhịp: một hộp xin SĐT, một lần liên kết, CÙNG một promise và cùng SĐT', async () => {
    const token = deferred<string | null>(null);
    const link = deferred<LoginResponse>(linked('x', '0'));
    mockedRequestZaloPhoneToken.mockReturnValue(token.promise);
    mockedEnsurePhoneApi.mockReturnValue(link.promise);

    const first = store().ensurePhoneOrThrow();
    const second = store().ensurePhoneOrThrow();
    expect(second).toBe(first);
    await drain();
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);

    token.resolve('phone-token');
    await drain();
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledWith('c1', 'zalo-at', 'phone-token');

    link.resolve(linked('real-1', '0911111111'));
    await expect(Promise.all([first, second])).resolves.toEqual(['0911111111', '0911111111']);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(1);
    expect(store().user?.id).toBe('real-1');
  });

  it('lần liên kết xong (thành công) nhả khoá: lần gọi sau chạy một lượt mới, hỏi SĐT lần thứ hai', async () => {
    mockedRequestZaloPhoneToken.mockResolvedValue('phone-token');
    mockedEnsurePhoneApi.mockResolvedValueOnce(linked('real-1', '0911111111'));
    const first = store().ensurePhoneOrThrow();
    await expect(first).resolves.toBe('0911111111');

    useAuthStore.setState({ user: guest('guest-2'), status: 'authenticated' });
    mockedEnsurePhoneApi.mockResolvedValueOnce(linked('real-2', '0922222222'));
    const second = store().ensurePhoneOrThrow();

    expect(second).not.toBe(first);
    await expect(second).resolves.toBe('0922222222');
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(2);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(2);
    expect(store().user?.id).toBe('real-2');
  });

  it('khách từ chối hộp SĐT: cả hai lần gọi chồng nhau nhận null, không gọi API; lần gọi sau hỏi lại', async () => {
    const token = deferred<string | null>(null);
    mockedRequestZaloPhoneToken.mockReturnValueOnce(token.promise);

    const first = store().ensurePhoneOrThrow();
    const second = store().ensurePhoneOrThrow();
    await drain();
    token.resolve(null);

    await expect(Promise.all([first, second])).resolves.toEqual([null, null]);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();

    mockedRequestZaloPhoneToken.mockResolvedValueOnce(null);
    await expect(store().ensurePhoneOrThrow()).resolves.toBeNull();
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(2);
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
  });

  it('lần liên kết lỗi: cả hai lần gọi chồng nhau ném CÙNG một lỗi; khoá nhả, lần gọi sau chạy một lượt mới', async () => {
    const conflict = httpFail(409, { message: 'Số điện thoại này đã gắn với một tài khoản khác.' });
    const link = deferred<LoginResponse>(linked('x', '0'));
    mockedRequestZaloPhoneToken.mockResolvedValue('phone-token');
    mockedEnsurePhoneApi.mockReturnValueOnce(link.promise);

    const first = store().ensurePhoneOrThrow();
    const second = store().ensurePhoneOrThrow();
    const settled = Promise.allSettled([first, second]);
    await drain();
    link.reject(conflict);

    const [a, b] = await settled;
    expect(a).toMatchObject({ status: 'rejected' });
    expect(b).toMatchObject({ status: 'rejected' });
    expect((a as PromiseRejectedResult).reason).toBe(conflict);
    expect((b as PromiseRejectedResult).reason).toBe(conflict);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(1);
    expect(store().user?.id).toBe('guest-1');

    mockedEnsurePhoneApi.mockResolvedValueOnce(linked('real-1', '0911111111'));
    await expect(store().ensurePhoneOrThrow()).resolves.toBe('0911111111');
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(2);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(2);
  });

  it('ensurePhone() và ensurePhoneOrThrow() gọi chồng nhau dùng chung một hộp SĐT, mỗi bên giữ cách xử lý lỗi của mình', async () => {
    const conflict = httpFail(409, { message: 'Số điện thoại này đã gắn với một tài khoản khác.' });
    const token = deferred<string | null>(null);
    mockedRequestZaloPhoneToken.mockReturnValueOnce(token.promise);
    mockedEnsurePhoneApi.mockRejectedValueOnce(conflict);

    const soft = store().ensurePhone();
    const hard = store().ensurePhoneOrThrow();
    const hardSettled = Promise.allSettled([hard]);
    await drain();
    token.resolve('phone-token');

    await expect(soft).resolves.toBeNull();
    const [res] = await hardSettled;
    expect(res).toMatchObject({ status: 'rejected' });
    expect((res as PromiseRejectedResult).reason).toBe(conflict);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(1);
  });

  it('ensurePhone() và ensurePhoneOrThrow() gọi chồng nhau (thành công): một hộp SĐT, một lần liên kết, cùng SĐT', async () => {
    const token = deferred<string | null>(null);
    mockedRequestZaloPhoneToken.mockReturnValueOnce(token.promise);
    mockedEnsurePhoneApi.mockResolvedValueOnce(linked('real-1', '0911111111'));

    const soft = store().ensurePhone();
    const hard = store().ensurePhoneOrThrow();
    await drain();
    token.resolve('phone-token');

    await expect(Promise.all([soft, hard])).resolves.toEqual(['0911111111', '0911111111']);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(1);
  });

  it('hai ensurePhone() gọi chồng nhau: một hộp SĐT, một lần liên kết, cùng SĐT', async () => {
    const token = deferred<string | null>(null);
    mockedRequestZaloPhoneToken.mockReturnValueOnce(token.promise);
    mockedEnsurePhoneApi.mockResolvedValueOnce(linked('real-1', '0911111111'));

    const first = store().ensurePhone();
    const second = store().ensurePhone();
    await drain();
    token.resolve('phone-token');

    await expect(Promise.all([first, second])).resolves.toEqual(['0911111111', '0911111111']);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(1);
  });

  it('đã có SĐT: trả ngay, không hỏi gì và không kẹt khoá — xoá SĐT đi thì lần gọi sau chạy bình thường', async () => {
    useAuthStore.setState({ user: { ...guest(), phone: '0900000000' }, status: 'authenticated' });

    await expect(store().ensurePhoneOrThrow()).resolves.toBe('0900000000');
    expect(mockedRequestZaloPhoneToken).not.toHaveBeenCalled();
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();

    useAuthStore.setState({ user: guest(), status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValueOnce('phone-token');
    mockedEnsurePhoneApi.mockResolvedValueOnce(linked('real-1', '0911111111'));
    await expect(store().ensurePhoneOrThrow()).resolves.toBe('0911111111');
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).toHaveBeenCalledTimes(1);
  });

  it('lần gọi tới lúc hộp SĐT của lần khác còn mở mà user ĐÃ có SĐT: trả ngay SĐT đó, không chờ và không thừa hưởng kết quả null khi lần kia bị từ chối', async () => {
    const token = deferred<string | null>(null);
    mockedRequestZaloPhoneToken.mockReturnValueOnce(token.promise);

    const flightA = store().ensurePhoneOrThrow();
    let aSettled = false;
    void flightA.then(() => {
      aSettled = true;
    });
    await drain();
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);

    // Trong lúc hộp SĐT của A còn mở, một đường khác (nâng cấp ngầm, liên kết khác) đã đính SĐT vào phiên.
    useAuthStore.setState({ user: { ...guest(), phone: '0988888888' }, status: 'authenticated' });
    const flightB = store().ensurePhoneOrThrow();

    expect(flightB).not.toBe(flightA);
    await expect(flightB).resolves.toBe('0988888888');
    expect(aSettled).toBe(false);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();

    // A bị từ chối: A nhận null, B đã nhận SĐT từ trước nên không bị đổi theo, và lần gọi sau vẫn trả SĐT mà không hỏi lại.
    token.resolve(null);
    await expect(flightA).resolves.toBeNull();
    await expect(flightB).resolves.toBe('0988888888');
    expect(store().user?.phone).toBe('0988888888');

    await expect(store().ensurePhoneOrThrow()).resolves.toBe('0988888888');
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePhoneApi).not.toHaveBeenCalled();
  });

  it('lần cũ xong trước lần mới (sau logout) không nhả khoá của lần mới: lần gọi thứ ba vẫn gộp vào lần mới', async () => {
    const tokenA = deferred<string | null>(null);
    const tokenB = deferred<string | null>(null);
    mockedRequestZaloPhoneToken.mockReturnValueOnce(tokenA.promise).mockReturnValueOnce(tokenB.promise);

    const flightA = store().ensurePhoneOrThrow();
    await drain();
    await store().logout();
    useAuthStore.setState({ user: guest('guest-2'), status: 'authenticated' });
    const flightB = store().ensurePhoneOrThrow();
    await drain();
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(2);

    tokenA.resolve(null);
    await expect(flightA).resolves.toBeNull();
    const third = store().ensurePhoneOrThrow();

    expect(third).toBe(flightB);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(2);
    tokenB.resolve(null);
    await expect(flightB).resolves.toBeNull();
  });

  it.each([
    ['lần cũ về trước lần mới', ['a', 'b']],
    ['lần mới về trước lần cũ', ['b', 'a']],
  ] as const)('đăng xuất giữa lúc đang liên kết: lần gọi sau đó KHÔNG gộp vào lần cũ, kết quả lần cũ không đè phiên mới (%s)', async (_name, order) => {
    const tokenA = deferred<string | null>(null);
    const tokenB = deferred<string | null>(null);
    mockedRequestZaloPhoneToken.mockReturnValueOnce(tokenA.promise).mockReturnValueOnce(tokenB.promise);
    mockedEnsurePhoneApi.mockImplementation(async (_code: string, _at: string, phoneToken?: string) =>
      phoneToken === 'pt-a' ? linked('old-1', '0900000001') : linked('new-2', '0900000002'),
    );

    const flightA = store().ensurePhoneOrThrow();
    await drain();
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(1);

    await store().logout();
    expect(store().user).toBeNull();
    useAuthStore.setState({ user: guest('guest-2'), status: 'authenticated' });
    const flightB = store().ensurePhoneOrThrow();
    await drain();

    expect(flightB).not.toBe(flightA);
    expect(mockedRequestZaloPhoneToken).toHaveBeenCalledTimes(2);

    const release = { a: () => tokenA.resolve('pt-a'), b: () => tokenB.resolve('pt-b') };
    release[order[0]]();
    await drain();
    release[order[1]]();
    const [resA, resB] = await Promise.all([flightA, flightB]);
    await drain();

    expect(resA).toBeNull();
    expect(resB).toBe('0900000002');
    expect(mockedEnsurePhoneApi).toHaveBeenCalledWith('c1', 'zalo-at', 'pt-a');
    expect(mockedEnsurePhoneApi).toHaveBeenCalledWith('c1', 'zalo-at', 'pt-b');
    expect(store().user?.id).toBe('new-2');
    expect(store().user?.phone).toBe('0900000002');
    expect(store().status).toBe('authenticated');
    expect(revoked('refresh-old-1')).toBe(true);
    expect(revoked('refresh-new-2')).toBe(false);
  });
});

describe('danh tính đổi trong phiên → làm mới cache cá nhân', () => {
  let qc: QueryClient;
  let invalidate: MockInstance<QueryClient['invalidateQueries']>;
  beforeEach(() => {
    qc = createQueryClient();
    invalidate = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue(undefined);
  });

  it('ensurePhone trả user id khác → invalidate đúng 1 lần, bỏ qua khoá danh mục', async () => {
    useAuthStore.setState({ user: { id: 'guest-1' } as AuthUser, status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValue('phone-token');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    const up = loginResponse('real-1', 'z-real');
    up.user = { ...up.user, phone: '0911111111' };
    mockedEnsurePhoneApi.mockResolvedValue(up);

    await useAuthStore.getState().ensurePhone();

    expect(invalidate).toHaveBeenCalledTimes(1);
    const filters = invalidate.mock.calls[0]![0] as unknown as { predicate: (q: { queryKey: unknown[] }) => boolean };
    expect(filters.predicate({ queryKey: ['loyalty'] })).toBe(true);
    expect(filters.predicate({ queryKey: ['game', 'garden'] })).toBe(true);
    expect(filters.predicate({ queryKey: ['products', { page: 1 }] })).toBe(false);
    expect(filters.predicate({ queryKey: ['for-you'] })).toBe(false);
    expect(filters.predicate({ queryKey: ['categories'] })).toBe(false);
    expect(filters.predicate({ queryKey: ['brands'] })).toBe(false);
  });

  it('cùng id và cùng loại tài khoản (làm mới token) → không invalidate', async () => {
    useAuthStore.setState({ user: { id: 'u1', zaloId: 'z1', phone: '0911111111' } as AuthUser, status: 'authenticated' });
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'rt' });
    mockedRefresh.mockResolvedValue(loginResponse('u1', 'z1'));

    await useAuthStore.getState().restore();

    expect(useAuthStore.getState().user?.id).toBe('u1');
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('cùng id nhưng khách được nâng lên Zalo tại chỗ → vẫn invalidate (cờ khách của vườn, điểm đổi theo)', async () => {
    useAuthStore.setState({ user: { id: 'guest-1', zaloId: 'guest_h_abc' } as AuthUser, status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValue('phone-token');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c1', accessToken: 'zalo-at' });
    const same = loginResponse('guest-1', 'z-real');
    same.user = { ...same.user, phone: '0911111111' };
    mockedEnsurePhoneApi.mockResolvedValue(same);

    await useAuthStore.getState().ensurePhone();

    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('đăng nhập đầu tiên (chưa có user) → không invalidate', async () => {
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(loginResponse('u1', 'z1'));

    await useAuthStore.getState().login();

    expect(useAuthStore.getState().user?.id).toBe('u1');
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('đăng xuất (user về null) → không invalidate (cache đã được setLogoutCleanup dọn)', async () => {
    useAuthStore.setState({ user: { id: 'u1' } as AuthUser, status: 'authenticated' });

    await useAuthStore.getState().logout();

    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('401 handler đăng ký lúc module load — dùng chung cơ chế refresh dedup', () => {
  it('refresh thành công → trả access token mới, cập nhật user; refresh thất bại (401) → logout về idle, xoá refresh token', async () => {
    const handler = unauthorizedHandler!;
    expect(handler).toBeTypeOf('function');

    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh' });
    mockedRefresh.mockResolvedValue(loginResponse('u3'));
    const token = await handler();
    expect(token).toBe('access-u3');
    expect(useAuthStore.getState().status).toBe('authenticated');

    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh-2' });
    mockedRefresh.mockRejectedValue({ isHttpError: true, response: { status: 401 } });
    const token2 = await handler();
    expect(token2).toBeNull();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(mockedRemoveStorage).toHaveBeenCalled();
  });

  it('refresh thất bại vì mạng/timeout (không có response) → vẫn trả null nhưng KHÔNG xoá refresh token đã lưu', async () => {
    const handler = unauthorizedHandler!;
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh-3' });
    mockedRefresh.mockRejectedValue({ isHttpError: true, message: 'Network Error', response: undefined });

    const token = await handler();

    expect(token).toBeNull();
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
    // 'error' (không phải 'idle') để useSessionRecovery tự thử lại thay vì để khách ở màn mời đăng nhập (D14-04).
    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionUnavailable);
  });

  it('refresh bị giới hạn tốc độ (429) → error với câu "thao tác quá nhanh", giữ refresh token', async () => {
    const handler = unauthorizedHandler!;
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh-5' });
    mockedRefresh.mockRejectedValue(httpFail(429));

    expect(await handler()).toBeNull();

    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionRateLimited);
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
  });

  it('refresh bị từ chối (401) → dọn cache như đăng xuất, số liệu của phiên chết không còn hiện', async () => {
    const handler = unauthorizedHandler!;
    const cleanup = vi.fn();
    setLogoutCleanup(cleanup);
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh-6' });
    mockedRefresh.mockRejectedValue(httpFail(401));

    expect(await handler()).toBeNull();

    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('refresh lỗi 5xx của máy chủ cũng là chưa biết phiên còn hay không → error, giữ refresh token', async () => {
    const handler = unauthorizedHandler!;
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-refresh-4' });
    mockedRefresh.mockRejectedValue({ isHttpError: true, message: 'x', response: { status: 503 } });

    expect(await handler()).toBeNull();

    expect(useAuthStore.getState().status).toBe('error');
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
  });
});

describe('logout() — dọn sạch dữ liệu user cũ trên thiết bị dùng chung', () => {
  it('gọi cleanup đã đăng ký qua setLogoutCleanup (vd queryClient.clear()) sau khi logout', async () => {
    const cleanup = vi.fn();
    setLogoutCleanup(cleanup);
    useAuthStore.setState({ user: { id: 'u1' } as AuthUser, status: 'authenticated' });

    await useAuthStore.getState().logout();

    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().user).toBeNull();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('thu hồi refresh token đã lưu qua /auth/logout và xoá thông tin hoá đơn trên máy', async () => {
    window.localStorage.setItem('tubu_invoice', JSON.stringify({ taxCode: '0312345678' }));
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-rt' });
    mockedApiPost.mockResolvedValue({ data: undefined, status: 204, headers: {} });
    useAuthStore.setState({ user: { id: 'u1' } as AuthUser, status: 'authenticated' });

    await useAuthStore.getState().logout();
    await flush();

    expect(mockedApiPost).toHaveBeenCalledWith('/auth/logout', { refreshToken: 'stored-rt' });
    expect(window.localStorage.getItem('tubu_invoice')).toBeNull();
    expect(mockedRemoveStorage).toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('idle');
  });

  it('xoá dấu "đã ghi công qua gian hàng CTV": người đăng nhập sau trên máy dùng chung không thừa hưởng', async () => {
    markCtvTouched('u1', 'AN123');
    useAuthStore.setState({ user: { id: 'u1' } as AuthUser, status: 'authenticated' });

    await useAuthStore.getState().logout();

    expect(wasCtvTouched('u1', 'AN123')).toBe(false);
  });

  it('API logout lỗi (mất mạng) vẫn đăng xuất trên máy, không ném', async () => {
    window.localStorage.setItem('tubu_invoice', '{}');
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stored-rt' });
    mockedApiPost.mockRejectedValue(httpFail());
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    useAuthStore.setState({ user: { id: 'u1' } as AuthUser, status: 'authenticated' });

    await expect(useAuthStore.getState().logout()).resolves.toBeUndefined();
    await flush();

    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();

    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().user).toBeNull();
    expect(window.localStorage.getItem('tubu_invoice')).toBeNull();
  });

  it('máy không có refresh token → không gọi /auth/logout nhưng vẫn dọn máy', async () => {
    mockedGetStorage.mockResolvedValue({});
    useAuthStore.setState({ user: { id: 'u1' } as AuthUser, status: 'authenticated' });

    await useAuthStore.getState().logout();
    await flush();

    expect(mockedApiPost).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('idle');
  });
});

// Để cuối file: trên mã chưa có trần thời gian, các ca này để lại refreshInFlight treo mãi và kéo đỏ mọi ca restore() sau nó.
describe('useAuthStore — storage ZMP không trả lời', () => {
  const hang = () => new Promise<never>(() => undefined);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('đọc refresh token treo: restore() về error sau 3 giây, không xoá token, không đăng nhập lại từ đầu', async () => {
    mockedGetStorage.mockReturnValue(hang() as never);

    const restoring = useAuthStore.getState().restore();
    await vi.advanceTimersByTimeAsync(3000);
    await restoring;

    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionStorage);
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(mockedLoginGuest).not.toHaveBeenCalled();
  });

  it('Zalo đăng nhập được nhưng lưu token treo: vẫn vào phiên Zalo, không rơi xuống tài khoản Khách', async () => {
    useAuthStore.setState({ user: null, status: 'idle', error: undefined });
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'z' } as never);
    mockedLoginZalo.mockResolvedValue(loginResponse('u1', 'zalo-1'));
    mockedSetStorage.mockReturnValue(hang() as never);

    const loggingIn = useAuthStore.getState().login();
    await vi.advanceTimersByTimeAsync(3000);
    await loggingIn;

    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('u1');
  });

  it('lưu id thiết bị treo (ngoài Zalo): login() báo lỗi tạm sau 3 giây, lần bấm sau chạy lại được', async () => {
    useAuthStore.setState({ user: null, status: 'idle', error: undefined });
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedSetStorage.mockReturnValueOnce(hang() as never);
    mockedLoginGuest.mockResolvedValue(loginResponse('guest-1'));

    const first = useAuthStore.getState().login();
    await vi.advanceTimersByTimeAsync(3000);
    await first;
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('error');

    await useAuthStore.getState().login();
    expect(mockedLoginGuest).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('authenticated');
    // Lần ghi đầu có thể vẫn đang chạy và ghi xong sau: lần sau phải đăng nhập bằng đúng id đó, không sinh id khác.
    const firstWrite = mockedSetStorage.mock.calls[0]?.[0] as { data: Record<string, string> };
    expect(mockedLoginGuest.mock.calls[0]?.[0]).toBe(firstWrite.data.tubu_device_id);
  });

  it('đọc token treo lúc đăng xuất: không báo đã đăng xuất, không xoá phiên (token còn trên máy cho người sau)', async () => {
    useAuthStore.setState({ user: loginResponse('u1').user, status: 'authenticated', error: undefined });
    let release!: (v: Record<string, unknown>) => void;
    mockedGetStorage.mockReturnValueOnce(new Promise((res) => (release = res)) as never);

    const loggingOut = useAuthStore.getState().logout();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('u1');
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
    // Thả cho logout xong, kẻo ca sau chờ một logout không bao giờ kết thúc.
    release({});
    await loggingOut;
  });

  it('logout treo: đường refresh chỉ chờ tới trần rồi báo lỗi máy, không treo mãi', async () => {
    useAuthStore.setState({ user: loginResponse('u1').user, status: 'authenticated', error: undefined });
    let release!: (v: Record<string, unknown>) => void;
    mockedGetStorage.mockReturnValueOnce(new Promise((res) => (release = res)) as never);
    mockedGetStorage.mockReturnValue(hang() as never);
    const loggingOut = useAuthStore.getState().logout();
    const handled = unauthorizedHandler!();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await handled).toBeNull();
    expect(mockedRefresh).not.toHaveBeenCalled();
    release({});
    await loggingOut;
  });

  it('xoá storage chậm hơn trần: sau trần handler 401 không đọc lại token cũ để xoay', async () => {
    useAuthStore.setState({ user: loginResponse('u1').user, status: 'authenticated', error: undefined });
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'old-refresh' });
    let releaseRemove!: () => void;
    mockedRemoveStorage.mockReturnValueOnce(new Promise<void>((res) => (releaseRemove = res)) as never);
    mockedRefresh.mockResolvedValue(loginResponse('u1'));
    const loggingOut = useAuthStore.getState().logout();
    await vi.advanceTimersByTimeAsync(10);
    const handled = unauthorizedHandler!();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await handled).toBeNull();
    expect(mockedRefresh).not.toHaveBeenCalled();
    releaseRemove();
    await loggingOut;
  });
});

describe('đăng xuất khi máy chủ còn chưa trả lời: phiên về sau bị bỏ', () => {
  const user = () => loginResponse('u1', 'zalo-1');
  const mockedSetAccessToken = vi.mocked(setAccessToken);
  function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }
  const refreshWritten = () => mockedSetStorage.mock.calls.filter((c) => 'tubu_refresh_token' in ((c[0] as { data: object }).data));
  const revoked = (token: string) => mockedApiPost.mock.calls.some((c) => c[0] === '/auth/logout' && (c[1] as { refreshToken: string }).refreshToken === token);

  function expectDiscarded(token: string) {
    expect(mockedSetAccessToken).not.toHaveBeenCalledWith(`access-${token.replace('refresh-', '')}`);
    expect(refreshWritten()).toHaveLength(0);
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(revoked(token)).toBe(true);
  }

  beforeEach(() => {
    mockedApiPost.mockResolvedValue({} as never);
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'old-refresh' });
  });

  it('restore(): refresh về sau logout → không đặt token, không lưu refresh, thu hồi refresh mới', async () => {
    const d = deferred<LoginResponse>();
    mockedRefresh.mockReturnValue(d.promise);
    const restoring = useAuthStore.getState().restore();
    await flush();
    await useAuthStore.getState().logout();
    d.resolve(user());
    await restoring;
    await flush();
    expectDiscarded('refresh-u1');
  });

  it('handler 401: refresh về sau logout → trả null, không đặt token, thu hồi refresh mới', async () => {
    const d = deferred<LoginResponse>();
    mockedRefresh.mockReturnValue(d.promise);
    const handled = unauthorizedHandler!();
    await flush();
    await useAuthStore.getState().logout();
    d.resolve(user());
    expect(await handled).toBeNull();
    await flush();
    expectDiscarded('refresh-u1');
  });

  it('handler 401: refresh bị từ chối sau logout → không đổi trạng thái đã đăng xuất', async () => {
    const d = deferred<LoginResponse>();
    mockedRefresh.mockReturnValue(d.promise);
    useAuthStore.setState({ user: user().user, status: 'authenticated' });
    const handled = unauthorizedHandler!();
    await flush();
    await useAuthStore.getState().logout();
    useAuthStore.setState({ error: undefined });
    d.reject(httpFail(503));
    expect(await handled).toBeNull();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toBeUndefined();
  });

  it('login() Zalo: đăng nhập về sau logout → bỏ, thu hồi', async () => {
    const d = deferred<LoginResponse>();
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockReturnValue(d.promise);
    const logging = useAuthStore.getState().login();
    await flush();
    await useAuthStore.getState().logout();
    d.resolve(user());
    await logging;
    await flush();
    expectDiscarded('refresh-u1');
  });

  it('login() khách: đăng nhập về sau logout → bỏ, thu hồi', async () => {
    const d = deferred<LoginResponse>();
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockReturnValue(d.promise);
    const logging = useAuthStore.getState().login();
    await flush();
    await useAuthStore.getState().logout();
    d.resolve(loginResponse('g1'));
    await logging;
    await flush();
    expectDiscarded('refresh-g1');
  });

  it('ensurePhoneOrThrow(): liên kết về sau logout → null, không đặt phiên', async () => {
    const d = deferred<LoginResponse>();
    useAuthStore.setState({ user: loginResponse('g1').user, status: 'authenticated' });
    mockedRequestZaloPhoneToken.mockResolvedValue('pt');
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedEnsurePhoneApi.mockReturnValue(d.promise);
    const linking = useAuthStore.getState().ensurePhoneOrThrow();
    await flush();
    await useAuthStore.getState().logout();
    d.resolve(user());
    expect(await linking).toBeNull();
    await flush();
    expectDiscarded('refresh-u1');
  });

  it('nâng cấp khách ngầm: trả về sau logout → bỏ', async () => {
    const d = deferred<LoginResponse>();
    mockedRefresh.mockResolvedValue({ ...loginResponse('g1', 'guest_abc') });
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedEnsurePhoneApi.mockReturnValue(d.promise);
    await useAuthStore.getState().restore();
    await flush();
    await useAuthStore.getState().logout();
    d.resolve(user());
    await flush();
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(revoked('refresh-u1')).toBe(true);
    expect(refreshWritten().some((c) => (c[0] as { data: Record<string, string> }).data.tubu_refresh_token === 'refresh-u1')).toBe(false);
  });

  it('đăng nhập bắt đầu SAU logout vẫn chạy bình thường (không gộp vào lần cũ đang treo)', async () => {
    const old = deferred<LoginResponse>();
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockReturnValueOnce(old.promise);
    const first = useAuthStore.getState().login();
    await flush();
    await useAuthStore.getState().logout();
    mockedLoginGuest.mockResolvedValueOnce(loginResponse('g2'));
    await useAuthStore.getState().login();
    expect(useAuthStore.getState().user?.id).toBe('g2');
    expect(useAuthStore.getState().status).toBe('authenticated');
    old.resolve(loginResponse('g1'));
    await first;
    await flush();
    expect(useAuthStore.getState().user?.id).toBe('g2');
    expect(revoked('refresh-g1')).toBe(true);
    expect(revoked('refresh-g2')).toBe(false);
  });
});

describe('đăng xuất đang chạy dở (storage chậm): đường tạo phiên không lọt qua', () => {
  const mockedSetAccessToken = vi.mocked(setAccessToken);
  function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }
  const user = () => loginResponse('u1', 'zalo-1');
  const refreshWritten = () => mockedSetStorage.mock.calls.filter((c) => 'tubu_refresh_token' in (c[0] as { data: object }).data);
  const revoked = (token: string) =>
    mockedApiPost.mock.calls.some((c) => c[0] === '/auth/logout' && (c[1] as { refreshToken: string }).refreshToken === token);

  beforeEach(async () => {
    await useAuthStore.getState().logout();
    vi.clearAllMocks();
    mockedSetStorage.mockResolvedValue(undefined as never);
    mockedRemoveStorage.mockResolvedValue(undefined as never);
    mockedGetStorage.mockResolvedValue({});
    mockedApiPost.mockResolvedValue({} as never);
    useAuthStore.setState({ user: null, status: 'loading', error: undefined });
  });

  /** Đăng xuất mà lần đọc refresh token còn treo: khe giữa lúc đời mới bắt đầu và lúc storage được xoá. */
  function startSlowLogout() {
    const read = deferred<Record<string, unknown>>();
    mockedGetStorage.mockReturnValueOnce(read.promise as never);
    useAuthStore.setState({ user: user().user, status: 'authenticated', error: undefined });
    const loggingOut = useAuthStore.getState().logout();
    return { read, loggingOut };
  }

  it('handler 401 bay trong lúc logout còn chờ storage: không đọc lại refresh token cũ, không ra phiên', async () => {
    const { read, loggingOut } = startSlowLogout();
    mockedRefresh.mockResolvedValue(user());
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'old-refresh' });
    const handled = unauthorizedHandler!();
    await flush();
    read.resolve({ tubu_refresh_token: 'old-refresh' });
    mockedRemoveStorage.mockImplementation((async () => {
      mockedGetStorage.mockResolvedValue({});
    }) as never);
    await loggingOut;
    expect(await handled).toBeNull();
    await flush();
    expect(mockedRefresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().user).toBeNull();
    expect(refreshWritten()).toHaveLength(0);
    expect(mockedSetAccessToken).not.toHaveBeenCalledWith('access-u1');
  });

  it('restore() bắt đầu trong lúc logout còn chờ storage: không ra phiên của người vừa thoát', async () => {
    const { read, loggingOut } = startSlowLogout();
    mockedRefresh.mockResolvedValue(user());
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'old-refresh' });
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('g9'));
    const restoring = useAuthStore.getState().restore();
    await flush();
    read.resolve({ tubu_refresh_token: 'old-refresh' });
    mockedRemoveStorage.mockImplementation((async () => {
      mockedGetStorage.mockResolvedValue({});
    }) as never);
    await loggingOut;
    await restoring;
    expect(mockedRefresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).not.toBe('u1');
    expect(refreshWritten().some((c) => (c[0] as { data: Record<string, string> }).data.tubu_refresh_token === 'refresh-u1')).toBe(false);
  });

  it('login() bấm sau khi logout bắt đầu: chờ logout xong rồi mới chạy, phiên mới không bị logout xoá', async () => {
    const { read, loggingOut } = startSlowLogout();
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('g2'));
    const logging = useAuthStore.getState().login();
    await flush();
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    read.resolve({});
    await loggingOut;
    await logging;
    expect(useAuthStore.getState().user?.id).toBe('g2');
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(revoked('refresh-g2')).toBe(false);
  });

  it('restore() lúc đang đăng nhập, logout còn chờ storage, rồi mất mạng: status không kẹt loading', async () => {
    const { read, loggingOut } = startSlowLogout();
    useAuthStore.setState({ user: user().user, status: 'authenticated', error: undefined });
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockRejectedValue(httpFail());
    const restoring = useAuthStore.getState().restore();
    await flush();
    read.resolve({});
    await loggingOut;
    expect(await settles(restoring)).toBe('done');
    expect(useAuthStore.getState().status).not.toBe('loading');
  });

  it('đăng nhập mới xong trước khi lần ghi của đời cũ hết trần: không xoá access token của phiên mới', async () => {
    const write = deferred<void>();
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValueOnce(user());
    mockedSetStorage.mockReturnValueOnce(write.promise as never);
    const first = useAuthStore.getState().login();
    await flush();
    await useAuthStore.getState().logout();
    mockedLoginZalo.mockResolvedValueOnce(loginResponse('u2', 'zalo-2'));
    await useAuthStore.getState().login();
    mockedSetAccessToken.mockClear();
    write.resolve();
    await first;
    await flush();
    expect(useAuthStore.getState().user?.id).toBe('u2');
    expect(mockedSetAccessToken).not.toHaveBeenCalledWith(null);
  });

  it('lần ghi refresh đáp sau logout: bỏ phiên, xoá token vừa ghi, thu hồi', async () => {
    const write = deferred<void>();
    mockedGetStorage.mockResolvedValue({});
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(user());
    mockedSetStorage.mockReturnValueOnce(write.promise as never);
    const logging = useAuthStore.getState().login();
    await flush();
    expect(mockedSetAccessToken).toHaveBeenCalledWith('access-u1');
    await useAuthStore.getState().logout();
    mockedRemoveStorage.mockClear();
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'refresh-u1' });
    write.resolve();
    await logging;
    await flush();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().user).toBeNull();
    expect(mockedSetAccessToken).toHaveBeenLastCalledWith(null);
    expect(mockedRemoveStorage).toHaveBeenCalledWith({ keys: ['tubu_refresh_token'] });
    expect(revoked('refresh-u1')).toBe(true);
  });

  it('logout lúc login() còn chờ restore: status không kẹt loading', async () => {
    const d = deferred<LoginResponse>();
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'old-refresh' });
    mockedRefresh.mockReturnValue(d.promise);
    const restoring = useAuthStore.getState().restore();
    const logging = useAuthStore.getState().login();
    await flush();
    await useAuthStore.getState().logout();
    mockedGetStorage.mockResolvedValue({});
    d.reject(httpFail(503));
    await Promise.all([restoring, logging]);
    await flush();
    expect(useAuthStore.getState().status).toBe('idle');
  });

  it('login Zalo lỗi 503 về sau logout: giữ idle, không về error', async () => {
    const d = deferred<LoginResponse>();
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockReturnValue(d.promise);
    const logging = useAuthStore.getState().login();
    await flush();
    await useAuthStore.getState().logout();
    d.reject(httpFail(503));
    await logging;
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toBeUndefined();
  });

  it('login khách lỗi 503 về sau logout: giữ idle, không về error', async () => {
    const d = deferred<LoginResponse>();
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockReturnValue(d.promise);
    const logging = useAuthStore.getState().login();
    await flush();
    await useAuthStore.getState().logout();
    d.reject(httpFail(503));
    await logging;
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toBeUndefined();
  });

  it('restore() refresh lỗi 503 về sau logout: giữ idle, không về error', async () => {
    const d = deferred<LoginResponse>();
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'old-refresh' });
    mockedRefresh.mockReturnValue(d.promise);
    const restoring = useAuthStore.getState().restore();
    await flush();
    await useAuthStore.getState().logout();
    mockedGetStorage.mockResolvedValue({});
    d.reject(httpFail(503));
    await restoring;
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toBeUndefined();
  });

  it('logout trong lúc loadFirstTouch còn treo: không gọi đăng nhập nào sau đó', async () => {
    const touch = deferred<undefined>();
    vi.mocked(loadFirstTouch).mockReturnValueOnce(touch.promise);
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(user());
    const logging = useAuthStore.getState().login();
    await flush();
    await useAuthStore.getState().logout();
    touch.resolve(undefined);
    await logging;
    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(mockedLoginGuest).not.toHaveBeenCalled();
  });

  /** Hạn giờ để ca treo báo đỏ thay vì làm cả file chờ mãi. */
  const settles = (p: Promise<unknown>) =>
    Promise.race([p.then(() => 'done', () => 'done'), new Promise<string>((r) => setTimeout(() => r('stuck'), 300))]);

  it('login() rồi restore() liền nhau từ trạng thái error: cả hai xong, không chờ nhau mãi', async () => {
    useAuthStore.setState({ user: null, status: 'error', error: 'mạng' });
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('g3'));
    const logging = useAuthStore.getState().login();
    const restoring = useAuthStore.getState().restore();
    expect(await settles(Promise.all([logging, restoring]))).toBe('done');
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('logout đang chờ storage, gọi login() rồi restore(): cả hai xong sau khi storage trả về', async () => {
    const { read, loggingOut } = startSlowLogout();
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('g4'));
    const logging = useAuthStore.getState().login();
    const restoring = useAuthStore.getState().restore();
    await flush();
    read.resolve({});
    await loggingOut;
    expect(await settles(Promise.all([logging, restoring]))).toBe('done');
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('logout đang chờ storage, gọi restore() rồi login(): cả hai xong', async () => {
    const { read, loggingOut } = startSlowLogout();
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('g5'));
    const restoring = useAuthStore.getState().restore();
    const logging = useAuthStore.getState().login();
    await flush();
    read.resolve({});
    await loggingOut;
    expect(await settles(Promise.all([logging, restoring]))).toBe('done');
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('restore đỗ sau logout, login() gọi đúng lúc logout vừa xong: cả hai xong, không chờ nhau mãi', async () => {
    const { read, loggingOut } = startSlowLogout();
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedLoginGuest.mockResolvedValue(loginResponse('g6'));
    let logging: Promise<void> = Promise.resolve();
    const chained = loggingOut.then(() => {
      logging = useAuthStore.getState().login();
    });
    const restoring = useAuthStore.getState().restore();
    await flush();
    read.resolve({});
    await chained;
    expect(await settles(Promise.all([logging, restoring]))).toBe('done');
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('restore về error vì storage hỏng: login() chạm lúc loading không đăng nhập lại từ đầu', async () => {
    mockedGetStorage.mockRejectedValue(new Error('zmp storage broke'));
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(user());
    useAuthStore.setState({ user: null, status: 'loading', error: undefined });
    const restoring = useAuthStore.getState().restore();
    const logging = useAuthStore.getState().login();
    await Promise.all([restoring, logging]);
    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('error');
  });

  it('refresh token chưa ghi được (chỉ ở bộ nhớ): logout thu hồi đúng token đó trên máy chủ', async () => {
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(user());
    mockedSetStorage.mockRejectedValue(new Error('zmp storage broke'));
    await useAuthStore.getState().login();
    expect(useAuthStore.getState().status).toBe('authenticated');
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stale' });
    await useAuthStore.getState().logout();
    expect(revoked('refresh-u1')).toBe(true);
    expect(revoked('stale')).toBe(true);
  });
});

describe('storage ZMP ném lỗi hoặc treo ở đường đăng nhập', () => {
  const boom = () => new Error('zmp storage broke');

  beforeEach(async () => {
    // Bộ nhớ refresh chưa ghi được của ca trước không được rò sang ca này.
    await useAuthStore.getState().logout();
    vi.clearAllMocks();
    mockedSetStorage.mockResolvedValue(undefined as never);
    mockedRemoveStorage.mockResolvedValue(undefined as never);
    mockedGetStorage.mockResolvedValue({});
    useAuthStore.setState({ user: null, status: 'loading', error: undefined });
  });

  it('Zalo đăng nhập được, ghi refresh ném lỗi → vẫn vào phiên Zalo, không loginGuest', async () => {
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(loginResponse('u1', 'z1'));
    mockedSetStorage.mockRejectedValue(boom());
    await useAuthStore.getState().login();
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe('u1');
  });

  it('ghi refresh hỏng: refresh của phiên này dùng token trong bộ nhớ (storage đọc ra token cũ đã xoay)', async () => {
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockResolvedValue(loginResponse('u1', 'z1'));
    mockedSetStorage.mockRejectedValue(boom());
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'stale' });
    await useAuthStore.getState().login();
    mockedRefresh.mockResolvedValue(loginResponse('u1', 'z1'));
    await unauthorizedHandler!();
    expect(mockedRefresh).toHaveBeenCalledWith('refresh-u1');
  });

  it('đọc refresh token ném lỗi: restore() về error, câu lỗi máy, không loginGuest/loginZalo, không xoá token', async () => {
    mockedGetStorage.mockRejectedValue(boom());
    await useAuthStore.getState().restore();
    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionStorage);
    expect(useAuthStore.getState().error).not.toBe(copy.errors.sessionUnavailable);
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(mockedLoginZalo).not.toHaveBeenCalled();
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
  });

  it('getStorage ném đồng bộ: cũng là lỗi máy, không đổi sang Khách', async () => {
    mockedGetStorage.mockImplementation(() => {
      throw boom();
    });
    await useAuthStore.getState().restore();
    expect(useAuthStore.getState().status).toBe('error');
    expect(mockedLoginGuest).not.toHaveBeenCalled();
  });

  it('lỗi do storage rồi restore() lại được khi storage hồi (useSessionRecovery gọi lại)', async () => {
    mockedGetStorage.mockRejectedValueOnce(boom());
    await useAuthStore.getState().restore();
    expect(useAuthStore.getState().status).toBe('error');
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'r' });
    mockedRefresh.mockResolvedValue(loginResponse('u1', 'z1'));
    await useAuthStore.getState().restore();
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('khách ngoài Zalo: lấy/ghi id thiết bị ném lỗi → error câu lỗi máy, không gọi loginGuest', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedSetStorage.mockRejectedValueOnce(boom());
    await useAuthStore.getState().login();
    expect(mockedLoginGuest).not.toHaveBeenCalled();
    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionStorage);
  });

  it('khách: loginGuest xong mà ghi refresh ném → vẫn vào phiên khách', async () => {
    mockedGetZaloAccessToken.mockRejectedValue(new Error('not in zalo'));
    mockedGetStorage.mockResolvedValue({ tubu_device_id: 'dev' });
    mockedLoginGuest.mockResolvedValue(loginResponse('g1'));
    mockedSetStorage.mockRejectedValue(boom());
    await useAuthStore.getState().login();
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('401 handler: đọc refresh ném lỗi → error câu lỗi máy, giữ token (không xoá)', async () => {
    mockedGetStorage.mockRejectedValue(boom());
    expect(await unauthorizedHandler!()).toBeNull();
    expect(useAuthStore.getState().status).toBe('error');
    expect(useAuthStore.getState().error).toBe(copy.errors.sessionStorage);
    expect(mockedRemoveStorage).not.toHaveBeenCalled();
  });

  it('xoá refresh ném lỗi lúc bị khoá: vẫn báo khoá', async () => {
    mockedGetStorage.mockResolvedValue({ tubu_refresh_token: 'r' });
    mockedRefresh.mockRejectedValue(blocked());
    mockedGetZaloAccessToken.mockResolvedValue({ code: 'c', accessToken: 'a' });
    mockedLoginZalo.mockRejectedValue(blocked());
    mockedRemoveStorage.mockRejectedValue(boom());
    await useAuthStore.getState().restore();
    expect(useAuthStore.getState().status).toBe('idle');
    expect(useAuthStore.getState().error).toBe('Tài khoản đã bị khoá.');
  });
});
