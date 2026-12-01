import 'reflect-metadata';
import { SCHEDULE_CRON_OPTIONS } from '@nestjs/schedule/dist/schedule.constants';
import type { PrismaService } from '../../prisma/prisma.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';
import { CONTENT_EVENTS_KEEP_DAYS, ContentEventsPruneCron } from './content-events-prune.cron';

jest.mock('../../common/cron-leader/run-exclusive');

const NOW = new Date('2026-12-01T03:00:00.000Z');
const DAY = 86_400_000;

function make(opts: { locked?: boolean; batchCounts?: number[] } = {}) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(opts.locked ?? true));
  const queue = [...(opts.batchCounts ?? [])];
  const prisma = { $executeRaw: jest.fn(async () => queue.shift() ?? 0) };
  return { cron: new ContentEventsPruneCron(prisma as unknown as PrismaService), prisma };
}

describe('ContentEventsPruneCron', () => {
  it('chạy mỗi đêm theo giờ Việt Nam, tên việc nền có nhãn ở Sức khoẻ hệ thống', () => {
    const meta = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, ContentEventsPruneCron.prototype.handleCron);
    expect(meta).toMatchObject({ name: 'content-events.prune', timeZone: 'Asia/Ho_Chi_Minh', cronTime: '0 50 4 * * *' });
  });

  it('giữ 180 ngày: chỉ xoá sự kiện cũ hơn mốc now - 180 ngày', async () => {
    const { cron, prisma } = make({ batchCounts: [12] });
    expect(await cron.run(NOW)).toEqual({ deleted: 12 });
    const [strings, ...values] = prisma.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    expect(strings.join('?')).toContain('content_events');
    expect(strings.join('?')).toContain('"createdAt" <');
    expect(values).toContainEqual(new Date(NOW.getTime() - CONTENT_EVENTS_KEEP_DAYS * DAY));
    expect(CONTENT_EVENTS_KEEP_DAYS).toBe(180);
  });

  it('xoá theo lô: lô đầy thì xoá tiếp, lô vơi thì dừng', async () => {
    const { cron, prisma } = make({ batchCounts: [5000, 5000, 37] });
    expect(await cron.run(NOW, { batchSize: 5000, pauseMs: 0 })).toEqual({ deleted: 10_037 });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
  });

  it('không giành được khoá lượt chạy: bỏ qua, không xoá gì', async () => {
    const { cron, prisma } = make({ locked: false });
    expect(await cron.run(NOW)).toEqual({ deleted: 0 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});
