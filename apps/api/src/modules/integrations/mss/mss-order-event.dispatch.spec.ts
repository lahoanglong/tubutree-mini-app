import { Logger } from '@nestjs/common';
import { resetQueueBreaker } from '../../../jobs/queue-timeout';
import {
  MSS_FIRST_JOB_DELAY_MS,
  MSS_ORDER_EVENT_JOB_OPTIONS,
  MssOrderEventDispatcher,
  mssOrderEventJobId,
} from './mss-order-event.dispatch';
import { MSS_ORDER_EVENT_JOB } from './mss-order-event-types';

const tick = () => new Promise<void>((r) => setImmediate(r));

describe('mss-order-event.dispatch', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    resetQueueBreaker();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  describe('mssOrderEventJobId', () => {
    it('theo lượt: lượt khác nhau cho jobId khác nhau (BullMQ giữ job đã xong, jobId cố định sẽ chặn lượt thử lại)', () => {
      expect(mssOrderEventJobId('01HXYZ', 1)).toBe('mss-01HXYZ-1');
      expect(mssOrderEventJobId('01HXYZ', 2)).toBe('mss-01HXYZ-2');
      expect(mssOrderEventJobId('01HXYZ', 1)).not.toBe(mssOrderEventJobId('01HXYZ', 2));
      expect(mssOrderEventJobId('A', 1)).not.toBe(mssOrderEventJobId('B', 1));
    });

    it('không chứa dấu ":" (BullMQ cấm trong jobId tự đặt)', () => {
      expect(mssOrderEventJobId('01HXYZABCDEFGHJKMNPQRSTVWX', 6)).not.toContain(':');
    });
  });

  it('thử lại của chính job chỉ để chờ transaction commit: 4 lượt, cách cố định 3 giây; giữ 1000 job xong, job lỗi giữ 7 ngày', () => {
    expect(MSS_ORDER_EVENT_JOB_OPTIONS).toEqual({
      attempts: 4,
      backoff: { type: 'fixed', delay: 3_000 },
      removeOnComplete: 1000,
      removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
    });
    expect(MSS_FIRST_JOB_DELAY_MS).toBe(1_500);
  });

  describe('enqueue', () => {
    const setup = () => {
      const queue = { add: jest.fn().mockResolvedValue({}) };
      return { queue, dispatcher: new MssOrderEventDispatcher(queue as never) };
    };

    it('xếp job deliver chỉ mang eventId (không thân tin, không SĐT), jobId theo lượt, hoãn theo delayMs', async () => {
      const { queue, dispatcher } = setup();
      dispatcher.enqueue('ev-1', 3, 1_500);
      await tick();
      expect(queue.add).toHaveBeenCalledTimes(1);
      expect(queue.add).toHaveBeenCalledWith(MSS_ORDER_EVENT_JOB, { eventId: 'ev-1' }, { ...MSS_ORDER_EVENT_JOB_OPTIONS, jobId: 'mss-ev-1-3', delay: 1_500 });
    });

    it('delay âm về 0, số lẻ làm tròn', async () => {
      const { queue, dispatcher } = setup();
      dispatcher.enqueue('ev-1', 1, -500);
      dispatcher.enqueue('ev-2', 1, 1_234.6);
      dispatcher.enqueue('ev-3', 1, 0);
      await tick();
      expect(queue.add.mock.calls.map((c) => (c[2] as { delay: number }).delay)).toEqual([0, 1_235, 0]);
    });

    it('không chờ và không ném: trả về ngay dù Redis không phản hồi (lệnh add treo); sau 2 giây ghi cảnh báo, cron quét bù lo', async () => {
      jest.useFakeTimers();
      try {
        const queue = { add: jest.fn(() => new Promise(() => undefined)) };
        const dispatcher = new MssOrderEventDispatcher(queue as never);
        expect(dispatcher.enqueue('ev-1', 1, 0)).toBeUndefined();
        expect(warn).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(2_000);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]![0])).toContain('Redis không phản hồi');
      } finally {
        jest.useRealTimers();
      }
    });

    it('Redis từ chối job: nuốt lỗi, ghi cảnh báo có eventId và nhắc cron quét bù sẽ gửi', async () => {
      const queue = { add: jest.fn().mockRejectedValue(new Error('redis down')) };
      const dispatcher = new MssOrderEventDispatcher(queue as never);
      expect(() => dispatcher.enqueue('ev-9', 1, 0)).not.toThrow();
      await tick();
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]![0]);
      expect(line).toContain('ev-9');
      expect(line).toContain('cron quét bù');
      expect(line).toContain('redis down');
    });

    it('lỗi không phải Error vẫn thành chuỗi trong cảnh báo, không ném', async () => {
      const queue = { add: jest.fn().mockRejectedValue('hết bộ nhớ') };
      new MssOrderEventDispatcher(queue as never).enqueue('ev-9', 1, 0);
      await tick();
      expect(String(warn.mock.calls[0]![0])).toContain('hết bộ nhớ');
    });
  });
});
