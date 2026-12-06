import { Logger } from '@nestjs/common';
import { QUEUE_BREAKER_THRESHOLD, QueueBreakerOpenError, QueueTimeoutError, resetQueueBreaker, withQueueTimeout } from './queue-timeout';

describe('withQueueTimeout: lỗi muộn của lệnh sau khi đã trả QueueTimeoutError phải để lại dấu vết (P-T-405)', () => {
  let warn: jest.SpyInstance;
  const logged = () => warn.mock.calls.map((c) => String(c[0])).join('\n');

  beforeEach(() => {
    jest.useFakeTimers();
    resetQueueBreaker();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    resetQueueBreaker();
  });

  function hanging() {
    let rejectLater!: (e: Error) => void;
    const p = new Promise<never>((_, reject) => {
      rejectLater = reject;
    });
    return { p, rejectLater };
  }

  it('lệnh reject SAU hạn: log warn một dòng có label và lỗi; không unhandled rejection', async () => {
    const { p, rejectLater } = hanging();
    const result = withQueueTimeout(p, 'pancake-push TB123', 50).catch((e: unknown) => e);
    await jest.advanceTimersByTimeAsync(50);
    expect(await result).toBeInstanceOf(QueueTimeoutError);
    expect(logged()).toBe('');
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    rejectLater(new Error('Connection is closed.'));
    await jest.advanceTimersByTimeAsync(0);
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(logged()).toContain('pancake-push TB123');
    expect(logged()).toContain('Connection is closed.');
  });

  it('lệnh reject TRƯỚC hạn: lỗi tới caller, KHÔNG log thêm (tránh báo đôi)', async () => {
    await expect(withQueueTimeout(Promise.reject(new Error('boom')), 'x', 50)).rejects.toThrow('boom');
    await jest.advanceTimersByTimeAsync(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('breaker mở: lệnh bị bỏ rơi reject sau đó vẫn được log (caller chỉ thấy QueueBreakerOpenError)', async () => {
    for (let i = 0; i < QUEUE_BREAKER_THRESHOLD; i++) {
      const r = withQueueTimeout(new Promise(() => undefined), `open${i}`, 10).catch(() => undefined);
      await jest.advanceTimersByTimeAsync(10);
      await r;
    }
    const { p, rejectLater } = hanging();
    await expect(withQueueTimeout(p, 'dead-job', 10)).rejects.toBeInstanceOf(QueueBreakerOpenError);
    warn.mockClear();
    rejectLater(new Error('ECONNREFUSED'));
    await jest.advanceTimersByTimeAsync(0);
    expect(logged()).toContain('dead-job');
    expect(logged()).toContain('ECONNREFUSED');
  });

  it('cùng label lỗi muộn liên tiếp: chỉ log một lần trong cửa sổ, label khác vẫn log', async () => {
    const lateRejects: Array<(e: Error) => void> = [];
    for (const label of ['a', 'a', 'a', 'b']) {
      const { p, rejectLater } = hanging();
      lateRejects.push(rejectLater);
      const r = withQueueTimeout(p, label, 10, { breaker: false }).catch(() => undefined);
      await jest.advanceTimersByTimeAsync(10);
      await r;
    }
    for (const rej of lateRejects) rej(new Error('late'));
    await jest.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(logged()).toContain('(a)');
    expect(logged()).toContain('(b)');
  });

  it('số giống SĐT trong message lỗi bị che trước khi log', async () => {
    const { p, rejectLater } = hanging();
    const r = withQueueTimeout(p, 'wallet', 10, { breaker: false }).catch(() => undefined);
    await jest.advanceTimersByTimeAsync(10);
    await r;
    rejectLater(new Error('ERR job data {"phone":"0912345678"}'));
    await jest.advanceTimersByTimeAsync(0);
    expect(logged()).toContain('wallet');
    expect(logged()).not.toContain('0912345678');
  });
});
