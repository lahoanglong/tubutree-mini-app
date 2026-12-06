import { WARN_THROTTLE_WINDOW_MS, resetWarnThrottleForTest, warnThrottled } from './warn-throttled';

describe('warnThrottled', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-06T16:00:00Z'));
    resetWarnThrottleForTest();
  });
  afterEach(() => jest.useRealTimers());

  it('lần đầu ghi ngay; cùng key trong cửa sổ bị gộp; sang cửa sổ mới ghi kèm số lần gộp', () => {
    const logger = { warn: jest.fn() };
    warnThrottled(logger, 'k', 'lỗi A');
    warnThrottled(logger, 'k', 'lỗi A');
    warnThrottled(logger, 'k', 'lỗi A');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenLastCalledWith('lỗi A');

    jest.advanceTimersByTime(WARN_THROTTLE_WINDOW_MS);
    warnThrottled(logger, 'k', 'lỗi A');
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(String(logger.warn.mock.calls[1]![0])).toContain('+2 lần');
  });

  it('key khác ghi riêng, không chặn nhau', () => {
    const logger = { warn: jest.fn() };
    warnThrottled(logger, 'a', 'A');
    warnThrottled(logger, 'b', 'B');
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
