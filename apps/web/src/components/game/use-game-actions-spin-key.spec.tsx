// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@/test-utils/render-hook';
import { ApiError, NetworkError } from '@/lib/client-api';

// Cùng luật khoá với Mini App (use-game-actions.spec.tsx, T-SPIN-KEY-REUSE): một Idempotency-Key cho mỗi ý định quay.

const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/core-http', () => ({ coreHttp: { post } }));

import { useGameActions } from './use-game-actions';

const WIN = { prize: { id: 'a', name: 'x', rewardType: 'NONE', value: 0 } };

function setup() {
  const hook = renderHook(() => useGameActions({ notify: vi.fn(), onHarvest: vi.fn(), onAnswered: vi.fn() }));
  return () =>
    act(async () => {
      await hook.result.current.handleSpin().catch(() => undefined);
    });
}
const keys = () => post.mock.calls.map((c) => (c[2] as { headers?: Record<string, string> } | undefined)?.headers?.['Idempotency-Key']);

beforeEach(() => {
  post.mockReset().mockResolvedValue(WIN);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('vòng quay web: một Idempotency-Key cho mỗi ý định quay', () => {
  it.each([
    ['rớt mạng', new NetworkError(false)],
    ['quá hạn chờ', new NetworkError(true)],
    ['500', new ApiError('lỗi', 500)],
    ['401', new ApiError('hết phiên', 401)],
    ['429', new ApiError('chậm lại', 429)],
  ])('%s: chưa rõ kết quả nên bấm lại gửi đúng khoá cũ', async (_name, error) => {
    post.mockRejectedValueOnce(error);
    const spin = setup();
    await spin();
    await spin();
    expect(post.mock.calls.map((c) => c[0])).toEqual(['/game/spin', '/game/spin']);
    expect(keys()[0]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('hai lượt quay liên tiếp thành công dùng hai khoá', async () => {
    const spin = setup();
    await spin();
    await spin();
    expect(keys()[0]).toBeTruthy();
    expect(keys()[1]).toBeTruthy();
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it.each([400, 404, 409, 422])('máy chủ từ chối (%i): lần bấm sau dùng khoá mới', async (status) => {
    post.mockRejectedValueOnce(new ApiError('từ chối', status));
    const spin = setup();
    await spin();
    await spin();
    expect(keys()[1]).toBeTruthy();
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('khoá chưa rõ kết quả giữ 15 phút, quá hạn thì bấm lại là lượt mới', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    post.mockRejectedValueOnce(new NetworkError(true)).mockRejectedValueOnce(new NetworkError(true));
    const spin = setup();
    await spin();
    vi.setSystemTime(Date.now() + 14 * 60_000);
    await spin();
    expect(keys()[1]).toBe(keys()[0]);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await spin();
    expect(keys()[2]).toBeTruthy();
    expect(keys()[2]).not.toBe(keys()[0]);
  });
});
