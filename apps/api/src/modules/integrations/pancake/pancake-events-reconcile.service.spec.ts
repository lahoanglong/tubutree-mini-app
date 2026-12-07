import 'reflect-metadata';
import { PancakeEventsReconcileService } from './pancake-events-reconcile.service';
import { PANCAKE_CLAIM_STALE_MINUTES, PANCAKE_EVENT_STATUS, PANCAKE_JOB_EVENT, PANCAKE_STOCK_EVENT } from './pancake-webhook-dedupe';
import { addGomdonJob } from '../gomdon/gomdon-queue';
import { runExclusive } from '../../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../../common/cron-leader/run-exclusive');
jest.mock('../gomdon/gomdon-queue', () => ({ addGomdonJob: jest.fn(async () => undefined) }));

/**
 * P-T-TG-PANCAKE-RECON: điều kiện chọn sự kiện kẹt, thứ tự, cờ chạy, khoá lượt và cô lập lỗi enqueue của PancakeEventsReconcileService với prisma/queue giả.
 * Race-spec test/integration-race/pancake-webhook-dedupe.race-spec.ts và q6-ops-alerting.race-spec.ts đã phủ trên Postgres thật (lọc theo trạng thái,
 * hết lượt thử, UNMATCHED quá cửa sổ, hai bản chạy song song, cảnh báo). Chưa có spec đơn vị: dựng đúng câu where, jobId, cron bọc try/catch.
 * Fixture tự dựng, không dữ liệu thật.
 */
const NOW = new Date('2026-12-07T05:00:00.000Z');
const S = PancakeEventsReconcileService;
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

function setup(events: { id: string }[] = [{ id: 'e1' }]) {
  const findMany = jest.fn(async () => events);
  const prisma = { pancakeWebhookEvent: { findMany } };
  const queue = { name: 'pancake-events' };
  const svc = new S(prisma as never, queue as never);
  return { svc, findMany, queue };
}
const whereOf = (findMany: jest.Mock) => (findMany.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0].where as {
  receivedAt: { lt: Date; gte: Date };
  attempts: { lt: number };
  eventType: { not: string };
  dismissedAt: null;
  OR: Record<string, unknown>[];
};

beforeEach(() => {
  jest.clearAllMocks();
  (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
  (addGomdonJob as jest.Mock).mockResolvedValue(undefined);
});

describe('hằng số cửa sổ (đổi là đổi hành vi cứu hộ)', () => {
  it('5 phút chờ, 15 lần thử, 24 giờ tuổi, lô 100, UNMATCHED trong 60 phút và 4 lần', () => {
    expect([S.STALE_MINUTES, S.MAX_ATTEMPTS, S.MAX_AGE_HOURS, S.BATCH_SIZE, S.UNMATCHED_WINDOW_MINUTES, S.UNMATCHED_MAX_ATTEMPTS]).toEqual([5, 15, 24, 100, 60, 4]);
  });
});

describe('redriveEvents — câu chọn sự kiện kẹt', () => {
  it('chỉ lấy sự kiện đã nhận quá 5 phút và chưa quá 24 giờ, còn lượt thử, không phải tồn kho, chưa bị người vận hành đóng', async () => {
    const t = setup();
    await t.svc.redriveEvents(NOW);
    const where = whereOf(t.findMany);
    expect(where.receivedAt).toEqual({ lt: minutesAgo(5), gte: minutesAgo(24 * 60) });
    expect(where.attempts).toEqual({ lt: 15 });
    expect(where.eventType).toEqual({ not: PANCAKE_STOCK_EVENT });
    expect(where.dismissedAt).toBeNull();
  });

  it('ba nhánh trạng thái: RECEIVED/FAILED; PROCESSING quá 15 phút kể từ claim; UNMATCHED trong 60 phút và dưới 4 lần', async () => {
    const t = setup();
    await t.svc.redriveEvents(NOW);
    expect(whereOf(t.findMany).OR).toEqual([
      { status: { in: [PANCAKE_EVENT_STATUS.RECEIVED, PANCAKE_EVENT_STATUS.FAILED] } },
      { status: PANCAKE_EVENT_STATUS.PROCESSING, claimedAt: { lt: minutesAgo(PANCAKE_CLAIM_STALE_MINUTES) } },
      { status: PANCAKE_EVENT_STATUS.UNMATCHED, receivedAt: { gte: minutesAgo(60) }, attempts: { lt: 4 } },
    ]);
  });

  it('không bao giờ cứu PROCESSED hay IGNORED (xong hoặc cố ý bỏ)', async () => {
    const t = setup();
    await t.svc.redriveEvents(NOW);
    const text = JSON.stringify(whereOf(t.findMany).OR);
    expect(text).not.toContain('PROCESSED');
    expect(text).not.toContain('IGNORED');
  });

  it('cũ nhất trước (giữ thứ tự Pancake gửi), tối đa 100 mỗi lượt, chỉ chọn cột id', async () => {
    const t = setup();
    await t.svc.redriveEvents(NOW);
    expect(t.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: { id: true }, orderBy: { receivedAt: 'asc' }, take: 100 }));
  });

  it('mốc tính theo `now` truyền vào, không theo đồng hồ máy', async () => {
    const t = setup();
    const other = new Date('2026-01-15T10:00:00.000Z');
    await t.svc.redriveEvents(other);
    expect(whereOf(t.findMany).receivedAt.lt).toEqual(new Date(other.getTime() - 5 * 60_000));
  });
});

describe('redriveEvents — enqueue', () => {
  it('mỗi sự kiện một job tên process, dữ liệu {eventId}, jobId chính là id sự kiện (cùng sự kiện không thành hai job)', async () => {
    const t = setup([{ id: 'e1' }, { id: 'e2' }]);
    expect(await t.svc.redriveEvents(NOW)).toEqual({ enqueued: 2 });
    expect(addGomdonJob).toHaveBeenNthCalledWith(1, t.queue, PANCAKE_JOB_EVENT, { eventId: 'e1' }, 'e1');
    expect(addGomdonJob).toHaveBeenNthCalledWith(2, t.queue, PANCAKE_JOB_EVENT, { eventId: 'e2' }, 'e2');
  });

  it('không có sự kiện kẹt: enqueued 0, không gọi queue', async () => {
    const t = setup([]);
    expect(await t.svc.redriveEvents(NOW)).toEqual({ enqueued: 0 });
    expect(addGomdonJob).not.toHaveBeenCalled();
  });

  it('một sự kiện enqueue lỗi: bỏ qua nó, các sự kiện còn lại vẫn được enqueue, đếm đúng số thành công', async () => {
    (addGomdonJob as jest.Mock).mockImplementation(async (_q: unknown, _n: string, _d: unknown, id: string) => {
      if (id === 'e2') throw new Error('redis down');
    });
    const t = setup([{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }]);
    expect(await t.svc.redriveEvents(NOW)).toEqual({ enqueued: 2 });
    expect((addGomdonJob as jest.Mock).mock.calls.map((c) => c[3])).toEqual(['e1', 'e2', 'e3']);
  });

  it('mọi enqueue đều lỗi: trả enqueued 0, không ném', async () => {
    (addGomdonJob as jest.Mock).mockRejectedValue(new Error('redis down'));
    const t = setup([{ id: 'e1' }, { id: 'e2' }]);
    await expect(t.svc.redriveEvents(NOW)).resolves.toEqual({ enqueued: 0 });
  });
});

describe('redriveEvents — chạy một bản và khoá lượt', () => {
  it('không giành được khoá lượt: skipped LOCKED, không truy vấn', async () => {
    (runExclusive as jest.Mock).mockImplementation(holdsLease(false));
    const t = setup();
    expect(await t.svc.redriveEvents(NOW)).toEqual({ skipped: 'LOCKED' });
    expect(t.findMany).not.toHaveBeenCalled();
  });

  it('khoá đúng tên pancake.events-reconcile', async () => {
    const t = setup();
    await t.svc.redriveEvents(NOW);
    expect((runExclusive as jest.Mock).mock.calls[0]![1]).toBe('pancake.events-reconcile');
  });

  it('lượt đang chạy trong cùng tiến trình: lượt gọi thứ hai skipped RUNNING; xong rồi thì chạy lại được (cờ được nhả cả khi lỗi)', async () => {
    let release!: () => void;
    (runExclusive as jest.Mock).mockImplementation(async <T,>(_p: unknown, _k: string, fn: () => Promise<T>) => {
      await new Promise<void>((r) => { release = r; });
      return { acquired: true, value: await fn() };
    });
    const t = setup();
    const first = t.svc.redriveEvents(NOW);
    await Promise.resolve();
    expect(await t.svc.redriveEvents(NOW)).toEqual({ skipped: 'RUNNING' });
    release();
    await first;
    (runExclusive as jest.Mock).mockImplementation(async () => { throw new Error('lease db down'); });
    await expect(t.svc.redriveEvents(NOW)).rejects.toThrow('lease db down');
    (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
    await expect(t.svc.redriveEvents(NOW)).resolves.toEqual({ enqueued: 1 });
  });
});

describe('reconcile (cron) — không làm sập tiến trình', () => {
  it('lỗi truy vấn hay khoá bị nuốt và ghi log, không ném (tránh unhandledRejection)', async () => {
    const t = setup();
    t.findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(t.svc.reconcile()).resolves.toBeUndefined();
    (runExclusive as jest.Mock).mockImplementationOnce(async () => { throw new Error('lease down'); });
    await expect(t.svc.reconcile()).resolves.toBeUndefined();
  });

  it('chạy bình thường thì gọi redriveEvents (truy vấn đúng một lần)', async () => {
    const t = setup();
    await t.svc.reconcile();
    expect(t.findMany).toHaveBeenCalledTimes(1);
  });
});
