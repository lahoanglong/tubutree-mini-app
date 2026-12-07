import 'reflect-metadata';
import type { Job } from 'bullmq';
import { QUEUE_GOMDON_EVENTS } from '../../../jobs/queues';
import { GomdonEventsProcessor } from './gomdon-events.processor';

const job = (eventId: string) => ({ data: { eventId } }) as unknown as Job<{ eventId: string }>;

describe('GomdonEventsProcessor (worker xử lý webhook Gomdon đã lưu)', () => {
  it('nghe đúng hàng đợi sự kiện Gomdon', () => {
    expect(Reflect.getMetadata('bullmq:processor_metadata', GomdonEventsProcessor)).toEqual({ name: QUEUE_GOMDON_EVENTS });
  });

  it('chỉ giao eventId cho service xử lý, đúng một lần, không đọc thân webhook từ job', async () => {
    const webhook = { processEvent: jest.fn().mockResolvedValue(undefined) };
    await expect(new GomdonEventsProcessor(webhook as never).process(job('ev-5'))).resolves.toBeUndefined();
    expect(webhook.processEvent).toHaveBeenCalledTimes(1);
    expect(webhook.processEvent).toHaveBeenCalledWith('ev-5');
  });

  it('service ném lỗi thì lỗi nổi lên (sự kiện FAILED và BullMQ thử lại), không bị nuốt thành thành công', async () => {
    const webhook = { processEvent: jest.fn().mockRejectedValue(new Error('db chết')) };
    await expect(new GomdonEventsProcessor(webhook as never).process(job('ev-5'))).rejects.toThrow('db chết');
  });
});
