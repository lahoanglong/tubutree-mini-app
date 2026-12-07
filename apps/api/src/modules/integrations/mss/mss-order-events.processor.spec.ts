import 'reflect-metadata';
import type { Job } from 'bullmq';
import { MSS_ORDER_EVENTS_QUEUE } from './mss-order-event-types';
import { MssOrderEventsProcessor } from './mss-order-events.processor';

const job = (over: { attemptsMade?: number; attempts?: number | undefined; eventId?: string } = {}) =>
  ({
    data: { eventId: over.eventId ?? 'ev-1' },
    attemptsMade: over.attemptsMade ?? 0,
    opts: 'attempts' in over ? { attempts: over.attempts } : { attempts: 4 },
  }) as unknown as Job<{ eventId: string }>;

function setup(outcome: string) {
  const sender = { deliver: jest.fn().mockResolvedValue(outcome) };
  return { sender, processor: new MssOrderEventsProcessor(sender as never) };
}

describe('MssOrderEventsProcessor', () => {
  it('nghe đúng hàng đợi tin đơn MSS và chỉ chạy 2 luồng (MSS gián cách tin, gửi dồn chỉ đổi lấy 429)', () => {
    expect(Reflect.getMetadata('bullmq:processor_metadata', MssOrderEventsProcessor)).toEqual({ name: MSS_ORDER_EVENTS_QUEUE });
    expect(Reflect.getMetadata('bullmq:worker_metadata', MssOrderEventsProcessor)).toEqual({ concurrency: 2 });
  });

  it('giao đúng eventId cho sender và trả nguyên kết quả', async () => {
    const { processor, sender } = setup('RESULT_SENT');
    await expect(processor.process(job({ eventId: 'ev-77' }))).resolves.toBe('RESULT_SENT');
    expect(sender.deliver).toHaveBeenCalledWith('ev-77');
  });

  it.each(['not_claimable', 'RESULT_SENT', 'DELIVERED', 'DEAD', 'PENDING'])('kết quả %s không bao giờ ném lỗi, kể cả ở lượt đầu (lịch thử lại nằm ở outbox, không ở BullMQ)', async (outcome) => {
    const { processor } = setup(outcome);
    await expect(processor.process(job({ attemptsMade: 0 }))).resolves.toBe(outcome);
  });

  it('not_found ở các lượt chưa cuối: ném lỗi để BullMQ thử lại, chờ transaction nghiệp vụ commit', async () => {
    for (const attemptsMade of [0, 1, 2]) {
      const { processor } = setup('not_found');
      await expect(processor.process(job({ attemptsMade, attempts: 4 }))).rejects.toThrow('ev-1');
    }
  });

  it('not_found ở lượt cuối (attemptsMade+1 = attempts): transaction đã rollback, trả not_found, không ném', async () => {
    const { processor } = setup('not_found');
    await expect(processor.process(job({ attemptsMade: 3, attempts: 4 }))).resolves.toBe('not_found');
  });

  it('not_found vượt số lượt: không ném', async () => {
    const { processor } = setup('not_found');
    await expect(processor.process(job({ attemptsMade: 9, attempts: 4 }))).resolves.toBe('not_found');
  });

  it('job không khai attempts (mặc định 1 lượt): not_found trả luôn, không ném', async () => {
    const { processor } = setup('not_found');
    await expect(processor.process(job({ attemptsMade: 0, attempts: undefined }))).resolves.toBe('not_found');
  });

  it('sender ném lỗi (lỗi hạ tầng) thì lỗi nổi lên cho BullMQ', async () => {
    const sender = { deliver: jest.fn().mockRejectedValue(new Error('db chết')) };
    await expect(new MssOrderEventsProcessor(sender as never).process(job())).rejects.toThrow('db chết');
  });
});
