import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WHEEL_SPIN_MS } from './event-wheel';
import { SPIN_WAIT_MS, SpinSlowError, runSpin, spinFailure } from './wheel-spin';

const prizes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
const out = (prizeId: string) => ({ result: { prizeId } });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const start = (ask: Promise<{ result: { prizeId: string | null } }>, from = 0) => {
  const o = { frame: vi.fn(), tick: vi.fn(), land: vi.fn(), fail: vi.fn() };
  const stop = runSpin({ from, prizes, ask: () => ask, ...o });
  return { ...o, stop, deg: () => o.frame.mock.calls.at(-1)?.[0] as number };
};

describe('runSpin', () => {
  it('vòng chạy trong 100 ms sau khi bấm, trong lúc máy chủ chưa trả lời, và chạy tiếp tới khi có kết quả', async () => {
    const s = start(new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(100);
    const early = s.deg();
    expect(early).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.deg()).toBeGreaterThan(early + 360);
    expect(s.tick).toHaveBeenCalled();
    expect(s.land).not.toHaveBeenCalled();
    s.stop();
  });

  it('có kết quả: chậm dần từ chỗ đang quay, không giật lùi, dừng đúng múi trúng rồi mới báo', async () => {
    const ask = deferred<{ result: { prizeId: string } }>();
    const s = start(ask.promise);
    await vi.advanceTimersByTimeAsync(2000);
    const at = s.deg();
    ask.resolve(out('b'));
    await settle();
    await vi.advanceTimersByTimeAsync(WHEEL_SPIN_MS - 50);
    expect(s.land).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    const [deg, res] = s.land.mock.calls[0]!;
    expect(res).toEqual(out('b'));
    expect(((deg % 360) + 360) % 360).toBeCloseTo(360 - 1.5 * 90);
    expect(deg).toBeGreaterThan(at);
    const seen = s.frame.mock.calls.map((c) => c[0] as number);
    expect(seen.every((d, i) => i === 0 || d >= seen[i - 1]! - 1e-6)).toBe(true);
  });

  it(`quá ${SPIN_WAIT_MS / 1000} giây: vòng dừng, báo chậm; câu trả lời tới muộn không hiện quà sau lưng khách`, async () => {
    const ask = deferred<{ result: { prizeId: string } }>();
    const s = start(ask.promise);
    await vi.advanceTimersByTimeAsync(SPIN_WAIT_MS + 10);
    expect(s.fail).toHaveBeenCalledTimes(1);
    expect(s.fail.mock.calls[0]![0]).toBeInstanceOf(SpinSlowError);
    const frames = s.frame.mock.calls.length;
    ask.resolve(out('b'));
    await vi.advanceTimersByTimeAsync(WHEEL_SPIN_MS + 100);
    expect(s.land).not.toHaveBeenCalled();
    expect(s.frame.mock.calls.length).toBe(frames);
  });

  it('máy chủ báo lỗi: dừng tại chỗ và trả lỗi kèm góc đang đứng', async () => {
    const ask = deferred<never>();
    const s = start(ask.promise, 30);
    await vi.advanceTimersByTimeAsync(500);
    const err = new Error('hết lượt');
    ask.reject(err);
    await settle();
    expect(s.fail).toHaveBeenCalledWith(err, s.deg());
    await vi.advanceTimersByTimeAsync(SPIN_WAIT_MS);
    expect(s.fail).toHaveBeenCalledTimes(1);
  });

  it('rời trang: không vẽ, không báo gì nữa', async () => {
    const ask = deferred<{ result: { prizeId: string } }>();
    const s = start(ask.promise);
    s.stop();
    ask.resolve(out('b'));
    await vi.advanceTimersByTimeAsync(SPIN_WAIT_MS + WHEEL_SPIN_MS);
    expect(s.land).not.toHaveBeenCalled();
    expect(s.fail).not.toHaveBeenCalled();
  });

  it('máy bật giảm chuyển động: vòng đứng yên lúc chờ, có kết quả thì hiện sớm', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const s = start(Promise.resolve(out('c')));
    await vi.advanceTimersByTimeAsync(700);
    expect(s.frame).not.toHaveBeenCalled();
    expect(s.land).toHaveBeenCalledTimes(1);
  });
});

describe('spinFailure', () => {
  const text = (e: unknown) => (e as Error).message;
  it('quá hạn hoặc mất mạng: mời thử lại và nói rõ không mất lượt', () => {
    expect(spinFailure(new SpinSlowError(), text)).toEqual({ text: 'Mạng chậm nên chưa có kết quả. Bạn bấm Thử lại, lượt này không bị trừ hai lần.', retry: true });
    expect(spinFailure(new Error('Mất mạng rồi.'), text)).toEqual({ text: 'Mất mạng rồi. Lượt này không bị trừ hai lần.', retry: true });
  });
  it('máy chủ 5xx: cũng thử lại được; máy chủ từ chối (4xx): chỉ nói lý do', () => {
    expect(spinFailure(Object.assign(new Error('Máy chủ đang bận'), { status: 503 }), text).retry).toBe(true);
    expect(spinFailure(Object.assign(new Error('Bạn đã hết lượt quay.'), { status: 400 }), text)).toEqual({ text: 'Bạn đã hết lượt quay.', retry: false });
    expect(spinFailure(Object.assign(new Error('Thao tác nhanh quá.'), { response: { status: 429 } }), text).retry).toBe(true);
  });
});
