import 'reflect-metadata';
import { SCHEDULE_CRON_OPTIONS } from '@nestjs/schedule/dist/schedule.constants';
import type { PrismaService } from '../../prisma/prisma.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';
import { GAME_ACTION_KEYS_KEEP_DAYS, GameActionKeysPruneCron } from './game-action-keys-prune.cron';

jest.mock('../../common/cron-leader/run-exclusive');

const NOW = new Date('2026-12-01T03:00:00.000Z');
const DAY = 86_400_000;

function make(opts: { locked?: boolean; batchCounts?: number[] } = {}) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(opts.locked ?? true));
  const queue = [...(opts.batchCounts ?? [])];
  const prisma = { $executeRaw: jest.fn(async () => queue.shift() ?? 0) };
  return { cron: new GameActionKeysPruneCron(prisma as unknown as PrismaService), prisma };
}

describe('GameActionKeysPruneCron: dọn khoá chống gửi trùng của game', () => {
  it('chạy mỗi đêm theo giờ Việt Nam, tên việc nền có nhãn ở Sức khoẻ hệ thống', () => {
    const meta = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, GameActionKeysPruneCron.prototype.handleCron);
    expect(meta).toMatchObject({ name: 'game-action-keys.prune', timeZone: 'Asia/Ho_Chi_Minh' });
  });

  it('giữ 30 ngày: chỉ xoá khoá cũ hơn mốc now - 30 ngày, đúng bảng game_action_keys', async () => {
    const { cron, prisma } = make({ batchCounts: [7] });
    expect(await cron.run(NOW)).toEqual({ deleted: 7 });
    const [strings, ...values] = prisma.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    expect(strings.join('?')).toContain('game_action_keys');
    expect(strings.join('?')).toContain('"createdAt" <');
    expect(values).toContainEqual(new Date(NOW.getTime() - GAME_ACTION_KEYS_KEEP_DAYS * DAY));
    expect(GAME_ACTION_KEYS_KEEP_DAYS).toBe(30);
  });

  it('xoá theo lô: lô đầy thì xoá tiếp, lô vơi thì dừng', async () => {
    const { cron, prisma } = make({ batchCounts: [5000, 5000, 12] });
    expect(await cron.run(NOW, { batchSize: 5000, pauseMs: 0 })).toEqual({ deleted: 10_012 });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
  });

  it('không giành được khoá lượt chạy: bỏ qua, không xoá gì', async () => {
    const { cron, prisma } = make({ locked: false });
    expect(await cron.run(NOW)).toEqual({ deleted: 0 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('đang chạy chồng trong cùng tiến trình: lượt hai bỏ qua', async () => {
    const { cron } = make({ batchCounts: [] });
    let release!: () => void;
    (runExclusive as jest.Mock).mockImplementation(() => new Promise((r) => (release = () => r({ acquired: true, value: 0 }))));
    const first = cron.run(NOW);
    await expect(cron.run(NOW)).resolves.toEqual({ deleted: 0 });
    release();
    await first;
  });
});
