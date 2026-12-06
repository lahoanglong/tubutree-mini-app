import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ api: { post: vi.fn() } }));

import { api } from './api';
import { buyStreakFreeze, buyTree, spin, unlockPlot } from './game-api';

const post = vi.mocked(api.post);

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: { certificateCode: 'TUBU-1' } });
});

describe('buyTree — góp quỹ trồng cây', () => {
  it('gửi Idempotency-Key ở header, không kèm body', async () => {
    const r = await buyTree('0b7e9c1e-5f0a-4d6e-9c2b-3a1f2d4e5f60');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/game/tree/buy', undefined, {
      headers: { 'Idempotency-Key': '0b7e9c1e-5f0a-4d6e-9c2b-3a1f2d4e5f60' },
    });
    expect(r).toEqual({ certificateCode: 'TUBU-1' });
  });
});

describe('unlockPlot — mở lô đất', () => {
  it('kèm slot khách định mở trong body', async () => {
    await unlockPlot(3);
    expect(post).toHaveBeenCalledWith('/game/garden/unlock', { currency: 'SEEDS', slot: 3 });
  });

  it('không có slot thì body như cũ', async () => {
    await unlockPlot();
    expect(post).toHaveBeenCalledWith('/game/garden/unlock', { currency: 'SEEDS' });
  });
});

describe('spin và buyStreakFreeze — Idempotency-Key mỗi lần bấm', () => {
  const keyOf = (i: number) => (post.mock.calls[i]![2] as { headers: Record<string, string> }).headers['Idempotency-Key']!;

  it('spin gửi khoá hợp lệ (8-128 ký tự chữ, số, _ -) ở header, không body', async () => {
    await spin();
    expect(post).toHaveBeenCalledWith('/game/spin', undefined, { headers: { 'Idempotency-Key': expect.stringMatching(/^[A-Za-z0-9_-]{8,128}$/) } });
  });

  it('hai lần bấm là hai khoá khác nhau (không dùng lại khoá của lượt trước)', async () => {
    await spin();
    await spin();
    expect(keyOf(0)).not.toBe(keyOf(1));
  });

  it('buyStreakFreeze cũng gửi khoá hợp lệ, mỗi lần bấm một khoá', async () => {
    await buyStreakFreeze();
    await buyStreakFreeze();
    expect(post.mock.calls[0]![0]).toBe('/game/streak-freeze/buy');
    expect(keyOf(0)).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(keyOf(0)).not.toBe(keyOf(1));
  });
});
