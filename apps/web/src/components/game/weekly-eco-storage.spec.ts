// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { readRunCounts } from '@tubutree/app-core/game-weekly-eco';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.get(...a) } }));

import { recordPlayForWeek } from './weekly-eco-storage';

const PHONE_ME = { id: 'u1', phone: '0912345678', zaloId: 'email_3f9a', email: 'an@example.com' };
const EMAIL_ME = { id: 'u1', phone: null, zaloId: 'email_3f9a', email: 'an@example.com' };
const runs = () => Object.values(readRunCounts(localStorage)).reduce((a, b) => a + b, 0);

let qc: QueryClient;
beforeEach(() => {
  localStorage.clear();
  mocks.get.mockReset();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => qc.clear());

describe('recordPlayForWeek', () => {
  it('tài khoản có SĐT: ghi một ván rồi làm mới trạng thái mini game (không huỷ lượt đang tải)', async () => {
    mocks.get.mockResolvedValue(PHONE_ME);
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await recordPlayForWeek(qc, null);
    expect(mocks.get).toHaveBeenCalledWith('/me');
    expect(runs()).toBe(1);
    expect(spy).toHaveBeenCalledWith({ queryKey: ['game', 'arcade'] }, { cancelRefetch: false });
  });

  it('tài khoản Email chưa có SĐT: không ghi, không làm mới', async () => {
    mocks.get.mockResolvedValue(EMAIL_ME);
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await recordPlayForWeek(qc, null);
    expect(runs()).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each(['NOT_LOGGED_IN', 'NOT_REAL_USER'])('ván %s: không ghi và không hỏi hồ sơ', async (reason) => {
    await recordPlayForWeek(qc, reason);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(runs()).toBe(0);
  });

  it('hồ sơ còn mới trong bộ đệm: dùng luôn, không gọi /me', async () => {
    qc.setQueryData(['me'], EMAIL_ME);
    await recordPlayForWeek(qc, 'DAILY_CAP');
    expect(mocks.get).not.toHaveBeenCalled();
    expect(runs()).toBe(0);
  });

  it('tải hồ sơ lỗi: không đoán, vẫn ghi', async () => {
    mocks.get.mockRejectedValue(new Error('network'));
    await recordPlayForWeek(qc, null);
    expect(runs()).toBe(1);
  });
});
