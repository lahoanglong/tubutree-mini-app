import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { addGomdonJob, GOMDON_JOB_EVENT } from '../integrations/gomdon/gomdon-queue';
import { PANCAKE_CLAIM_STALE_MINUTES, PANCAKE_JOB_EVENT, PANCAKE_STOCK_EVENT } from '../integrations/pancake/pancake-webhook-dedupe';
import { OpsWebhookEventsService, STOCK_EVENT_NO_RETRY } from './ops-webhook-events.service';

jest.mock('../integrations/gomdon/gomdon-queue', () => ({
  ...jest.requireActual('../integrations/gomdon/gomdon-queue'),
  addGomdonJob: jest.fn(),
}));
const addJob = addGomdonJob as jest.Mock;

/**
 * Khoảng trống test của thao tác tay "Chạy lại" / "Đã xử lý" trên webhook lỗi (Pancake, Gomdon): điều kiện chọn dòng, đặt lại số lần thử,
 * lý do khi không có dòng nào đổi, đường vào hàng đợi và lỗi hàng đợi. Fixture không có dữ liệu thật.
 */
const NOW = new Date('2026-10-15T03:00:00Z');
type Row = { status: string; dismissedAt: Date | null; eventType?: string } | null;

function setup(o: { count?: number; row?: Row } = {}) {
  const mk = () => ({ updateMany: jest.fn().mockResolvedValue({ count: o.count ?? 1 }), findUnique: jest.fn().mockResolvedValue(o.row ?? null) });
  const pancake = mk();
  const gomdon = mk();
  const prisma = { pancakeWebhookEvent: pancake, gomdonWebhookEvent: gomdon } as unknown as PrismaService;
  const pq = { name: 'pancake-q' };
  const gq = { name: 'gomdon-q' };
  const svc = new OpsWebhookEventsService(prisma, pq as never, gq as never);
  const logger = (svc as unknown as { logger: { warn: () => void; error: () => void } }).logger;
  const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  const error = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  return { svc, pancake, gomdon, pq, gq, warn, error };
}

beforeEach(() => {
  addJob.mockReset().mockResolvedValue(undefined);
  jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
});
afterEach(() => jest.useRealTimers());

describe('OpsWebhookEventsService.retry', () => {
  it('Pancake: chọn dòng lỗi / mới nhận / không khớp / đang xử lý quá hạn hoặc chưa ghi giờ nhận; loại sự kiện tồn kho', async () => {
    const { svc, pancake } = setup();
    await svc.retry('pancake', 'e1', 'admin1');
    const arg = pancake.updateMany.mock.calls[0]![0];
    expect(arg.where.id).toBe('e1');
    expect(arg.where.eventType).toEqual({ not: PANCAKE_STOCK_EVENT });
    expect(arg.where.OR).toEqual([
      { status: { in: ['FAILED', 'RECEIVED', 'UNMATCHED'] } },
      { status: 'PROCESSING', claimedAt: { lt: new Date(NOW.getTime() - PANCAKE_CLAIM_STALE_MINUTES * 60_000) } },
      { status: 'PROCESSING', claimedAt: null },
    ]);
  });

  it('Pancake: đặt lại về RECEIVED, số lần thử 0, xoá lỗi / dấu đã xử lý / khoá nhận', async () => {
    const { svc, pancake } = setup();
    await svc.retry('pancake', 'e1', 'admin1');
    expect(pancake.updateMany.mock.calls[0]![0].data).toEqual({ attempts: 0, error: null, dismissedAt: null, dismissedById: null, status: 'RECEIVED', claimedAt: null });
  });

  it('Gomdon: chỉ dòng FAILED hoặc RECEIVED; đặt lại, không đụng bảng Pancake', async () => {
    const { svc, pancake, gomdon } = setup();
    await svc.retry('gomdon', 'g1', 'admin1');
    expect(gomdon.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', status: { in: ['FAILED', 'RECEIVED'] } },
      data: { attempts: 0, error: null, dismissedAt: null, dismissedById: null, status: 'RECEIVED' },
    });
    expect(pancake.updateMany).not.toHaveBeenCalled();
  });

  it('đưa vào đúng hàng đợi với jobId = id sự kiện (không thêm job đôi)', async () => {
    const a = setup();
    await a.svc.retry('pancake', 'e1', 'admin1');
    expect(addJob).toHaveBeenCalledWith(a.pq, PANCAKE_JOB_EVENT, { eventId: 'e1' }, 'e1');
    addJob.mockClear();
    const b = setup();
    await b.svc.retry('gomdon', 'g1', 'admin1');
    expect(addJob).toHaveBeenCalledWith(b.gq, GOMDON_JOB_EVENT, { eventId: 'g1' }, 'g1');
  });

  it('thành công: ghi log người bấm và trả câu hướng dẫn', async () => {
    const { svc, warn } = setup();
    const out = await svc.retry('pancake', 'e1', 'admin1');
    expect(out.ok).toBe(true);
    expect(out.message).toContain('hàng đợi');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('admin1'));
  });

  it('không có dòng nào đổi: không đưa vào hàng đợi, lý do theo trạng thái thật', async () => {
    const cases: Array<[Row, string, new (...a: never[]) => Error, string]> = [
      [null, 'pancake', NotFoundException, 'Không tìm thấy'],
      [{ status: 'PROCESSED', dismissedAt: null }, 'pancake', BadRequestException, 'xử lý xong'],
      [{ status: 'IGNORED', dismissedAt: null }, 'gomdon', BadRequestException, 'xử lý xong'],
      [{ status: 'FAILED', dismissedAt: null, eventType: PANCAKE_STOCK_EVENT }, 'pancake', BadRequestException, STOCK_EVENT_NO_RETRY],
      [{ status: 'PROCESSING', dismissedAt: NOW, eventType: 'order.updated' }, 'pancake', BadRequestException, 'đánh dấu đã xử lý trước đó'],
      [{ status: 'PROCESSING', dismissedAt: null, eventType: 'order.updated' }, 'pancake', BadRequestException, 'đang được xử lý'],
    ];
    for (const [row, source, cls, text] of cases) {
      const { svc } = setup({ count: 0, row });
      const err = await svc.retry(source as 'pancake' | 'gomdon', 'e1', 'a').catch((e) => e);
      expect(err).toBeInstanceOf(cls);
      expect(String(err.message)).toContain(text);
    }
    expect(addJob).not.toHaveBeenCalled();
  });

  it('hàng đợi lỗi: 503 nêu cron cứu hộ, ghi log lỗi, KHÔNG ghi log "chạy lại" thành công', async () => {
    addJob.mockRejectedValue(new Error('redis down'));
    const { svc, error, warn } = setup();
    await expect(svc.retry('gomdon', 'g1', 'admin1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('redis down'));
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('OpsWebhookEventsService.dismiss', () => {
  it('chỉ dòng chưa đánh dấu và chưa PROCESSED/IGNORED; ghi giờ và người bấm', async () => {
    const { svc, pancake, gomdon } = setup();
    await svc.dismiss('pancake', 'e1', 'admin1');
    expect(pancake.updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', dismissedAt: null, status: { notIn: ['PROCESSED', 'IGNORED'] } },
      data: { dismissedAt: NOW, dismissedById: 'admin1' },
    });
    await svc.dismiss('gomdon', 'g1', 'admin2');
    expect(gomdon.updateMany.mock.calls[0]![0].data).toEqual({ dismissedAt: NOW, dismissedById: 'admin2' });
    expect(addJob).not.toHaveBeenCalled();
  });

  it('bấm lần hai: không đổi dòng nào, báo đã đánh dấu trước đó; dòng đã xong báo đã xử lý; không có thì NotFound', async () => {
    const twice = setup({ count: 0, row: { status: 'FAILED', dismissedAt: NOW } });
    await expect(twice.svc.dismiss('gomdon', 'g1', 'a')).rejects.toThrow('đánh dấu đã xử lý trước đó');
    const done = setup({ count: 0, row: { status: 'PROCESSED', dismissedAt: null } });
    await expect(done.svc.dismiss('pancake', 'e1', 'a')).rejects.toThrow('xử lý xong');
    const none = setup({ count: 0, row: null });
    await expect(none.svc.dismiss('pancake', 'e1', 'a')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('dismiss không bị chặn bởi sự kiện tồn kho (chỉ "Chạy lại" bị chặn)', async () => {
    const { svc, pancake } = setup();
    await svc.dismiss('pancake', 'stock1', 'admin1');
    expect(pancake.updateMany.mock.calls[0]![0].where).not.toHaveProperty('eventType');
  });
});
