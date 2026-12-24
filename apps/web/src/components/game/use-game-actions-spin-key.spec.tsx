// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@/test-utils/render-hook';
import { ApiError, NetworkError } from '@/lib/client-api';

// Cùng luật khoá với Mini App (use-game-actions.spec.tsx, T-SPIN-KEY-REUSE): một Idempotency-Key cho mỗi ý định quay hoặc mua vé giữ lửa.

const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/core-http', () => ({ coreHttp: { post } }));

import { useGameActions } from './use-game-actions';

type Actions = ReturnType<typeof useGameActions>;
const pressFreeze = (a: Actions) => a.freezeM.mutate();
const ACTIONS = [
  {
    name: 'vòng quay',
    path: '/game/spin',
    ok: { prize: { id: 'a', name: 'x', rewardType: 'NONE', value: 0 } },
    press: (a: Actions): unknown => a.handleSpin().catch(() => undefined),
  },
  { name: 'vé giữ lửa', path: '/game/streak-freeze/buy', ok: { streakFreezes: 2, totalSeeds: 10 }, press: pressFreeze },
];

function openPage(press: (a: Actions) => unknown) {
  const notify = vi.fn();
  const hook = renderHook(() => useGameActions({ notify, onHarvest: vi.fn(), onAnswered: vi.fn() }));
  const tap = async () => {
    const before = post.mock.calls.length;
    await act(async () => {
      await press(hook.result.current);
    });
    await waitFor(() => expect(post.mock.calls.length).toBe(before + 1));
    await waitFor(() => expect(hook.result.current.freezeM.isPending).toBe(false));
  };
  return { notify, tap, leave: hook.unmount };
}
const keys = () => post.mock.calls.map((c) => (c[2] as { headers?: Record<string, string> } | undefined)?.headers?.['Idempotency-Key']);

beforeEach(() => {
  window.sessionStorage.clear();
  post.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe.each(ACTIONS)('$name trên web: một Idempotency-Key cho mỗi ý định', ({ path, ok, press }) => {
  beforeEach(() => {
    post.mockResolvedValue(ok);
  });

  it.each([
    ['rớt mạng', new NetworkError(false)],
    ['quá hạn chờ', new NetworkError(true)],
    ['500', new ApiError('lỗi', 500)],
    ['401', new ApiError('hết phiên', 401)],
    ['429', new ApiError('chậm lại', 429)],
  ])('%s: chưa rõ kết quả nên bấm lại gửi đúng khoá cũ', async (_name, error) => {
    post.mockRejectedValueOnce(error);
    const { tap } = openPage(press);
    await tap();
    await tap();
    expect(post.mock.calls.map((c) => c[0])).toEqual([path, path]);
    expect(keys()[0]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('mất phản hồi, mở lại trang rồi bấm lại: đúng khoá cũ; có kết quả rồi thì lần sau là khoá mới', async () => {
    post.mockRejectedValueOnce(new NetworkError(true));
    const first = openPage(press);
    await first.tap();
    first.leave();
    // Mô-đun còn sống giữa hai lần dựng, nên phải kiểm thẳng sessionStorage: đó là thứ duy nhất còn lại sau khi tải lại trang thật.
    expect(Object.values({ ...window.sessionStorage }).join()).toContain(keys()[0]);
    const { tap } = openPage(press);
    await tap();
    expect(keys()[0]).toBeTruthy();
    expect(keys()[1]).toBe(keys()[0]);
    await tap();
    expect(keys()[2]).toBeTruthy();
    expect(keys()[2]).not.toBe(keys()[0]);
  });

  it('đổi ý làm lần hai sau khi đã có kết quả: hai khoá', async () => {
    const { tap } = openPage(press);
    await tap();
    await tap();
    expect(keys()[0]).toBeTruthy();
    expect(keys()[1]).toBeTruthy();
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it.each([400, 404, 409, 422])('máy chủ từ chối (%i): lần bấm sau dùng khoá mới', async (status) => {
    post.mockRejectedValueOnce(new ApiError('từ chối', status));
    const { tap } = openPage(press);
    await tap();
    await tap();
    expect(keys()[1]).toBeTruthy();
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('khoá chưa rõ kết quả giữ 15 phút, quá hạn thì bấm lại là lượt mới', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    post.mockRejectedValueOnce(new NetworkError(true)).mockRejectedValueOnce(new NetworkError(true));
    const { tap } = openPage(press);
    await tap();
    vi.setSystemTime(Date.now() + 14 * 60_000);
    await tap();
    expect(keys()[1]).toBe(keys()[0]);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await tap();
    expect(keys()[2]).toBeTruthy();
    expect(keys()[2]).not.toBe(keys()[0]);
  });
});

describe('vé giữ lửa trên web: máy chủ trả kết quả đã lưu của lượt trước', () => {
  it('báo "Lượt trước đã được ghi nhận." như Mini App, không báo vừa mua thêm vé', async () => {
    post.mockResolvedValue({ streakFreezes: 2, totalSeeds: 10, replayed: true });
    const { tap, notify } = openPage(pressFreeze);
    await tap();
    expect(notify.mock.calls).toEqual([['Lượt trước đã được ghi nhận.', 'success']]);
  });
});
