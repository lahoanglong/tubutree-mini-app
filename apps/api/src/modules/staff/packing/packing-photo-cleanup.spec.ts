import 'reflect-metadata';
import { ServiceUnavailableException } from '@nestjs/common';
import { PACKING_PHOTOS_DAYS_KEY, PACKING_PHOTOS_ENABLED_KEY, PACKING_PHOTOS_PURGE_KEY } from '../../system-config/packing-photos';
import { PACKING_CLEANUP_BATCH, PACKING_CLEANUP_MAX_BATCHES, PACKING_PENDING_MAX_AGE_MS, PackingPhotoCleanupService, packingRetentionDays } from './packing-photo-cleanup.service';
import { PackingStorage } from './packing-storage.service';

const NOW = new Date('2026-12-05T21:50:00Z');
const DAY = 86_400_000;
const FULL: Record<string, string> = { PACKING_R2_ACCOUNT_ID: 'a', PACKING_R2_ACCESS_KEY_ID: 'k', PACKING_R2_SECRET_ACCESS_KEY: 's', PACKING_R2_BUCKET: 'b', PACKING_R2_ENDPOINT: '' };

function setup(opts: { flags?: Record<string, unknown>; pending?: Array<{ id: string; objectKey: string }>; expired?: Array<{ id: string; objectKey: string }>; deleteFails?: Set<string> } = {}) {
  const pending = opts.pending ?? [{ id: 'p1', objectKey: 'packing/2026/12/p1.jpg' }];
  const expired = opts.expired ?? [{ id: 'e1', objectKey: 'packing/2026/08/e1.jpg' }];
  const where: Array<{ status: string }> = [];
  const packingPhoto = {
    count: jest.fn(async ({ where: w }: { where: { status: string } }) => (w.status === 'PENDING' ? pending.length : expired.length)),
    findMany: jest.fn(async ({ where: w }: { where: { status: string } }) => {
      where.push(w);
      return w.status === 'PENDING' ? pending : expired;
    }),
    deleteMany: jest.fn(async (_a?: { where: { id: string } }) => ({ count: 1 })),
  };
  const prisma = { packingPhoto, $queryRaw: jest.fn(async () => [{ locked: true }]), $executeRaw: jest.fn(async () => 1) };
  const storage = new PackingStorage({ get: (k: string) => FULL[k] ?? '' } as never);
  const del = jest.spyOn(storage, 'delete').mockImplementation(async (key: string) => {
    if (opts.deleteFails?.has(key)) throw new Error('r2 down');
  });
  const flags: Record<string, unknown> = { [PACKING_PHOTOS_ENABLED_KEY]: true, ...(opts.flags ?? {}) };
  const config = { get: jest.fn(async (k: string, d: unknown) => (k in flags ? flags[k] : d)) };
  const svc = new PackingPhotoCleanupService(prisma as never, storage, config as never);
  return { svc, packingPhoto, del, config };
}

describe('packingRetentionDays', () => {
  it.each([[90, 90], [365, 365], [10, 30], [0, 30], [-5, 30], [45.9, 45], ['90', 90], [null, 90], [undefined, 90], [NaN, 90]])('%p → %p (sàn 30, rác → 90)', (raw, want) => {
    expect(packingRetentionDays(raw)).toBe(want);
  });
});

describe('PackingPhotoCleanupService (TB-88 hạn lưu)', () => {
  it('cờ xoá TẮT (mặc định): chỉ đếm, không xoá tệp, không xoá dòng', async () => {
    const { svc, packingPhoto, del } = setup();
    expect(await svc.runOnce(NOW)).toEqual({ purge: false, pendingFound: 1, expiredFound: 1, deleted: 0, failed: 0 });
    expect(del).not.toHaveBeenCalled();
    expect(packingPhoto.deleteMany).not.toHaveBeenCalled();
    expect(packingPhoto.findMany).not.toHaveBeenCalled();
  });

  it.each([['true'], [1], ['yes'], [null]])('cờ %p không phải boolean true → vẫn chỉ đếm', async (v) => {
    const { svc, del } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: v } });
    expect((await svc.runOnce(NOW)).purge).toBe(false);
    expect(del).not.toHaveBeenCalled();
  });

  it('cờ BẬT: xoá tệp rồi xoá dòng, cả PENDING quá 7 ngày lẫn UPLOADED quá hạn', async () => {
    const { svc, packingPhoto, del } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true } });
    expect(await svc.runOnce(NOW)).toEqual({ purge: true, pendingFound: 1, expiredFound: 1, deleted: 2, failed: 0 });
    // chạy trọn thì KHÔNG có cờ dừng sớm
    expect(del.mock.calls.map((c) => c[0])).toEqual(['packing/2026/12/p1.jpg', 'packing/2026/08/e1.jpg']);
    expect(packingPhoto.deleteMany.mock.calls.map((c) => (c as unknown as [{ where: { id: string; status: string } }])[0].where)).toEqual([
      { id: 'p1', status: 'PENDING' },
      { id: 'e1', status: 'UPLOADED' },
    ]);
  });

  it('mốc cắt: PENDING > 7 ngày; UPLOADED > số ngày cấu hình (mặc định 90, kẹp sàn 30) tính từ lúc xác nhận', async () => {
    const a = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true } });
    await a.svc.runOnce(NOW);
    const [pend, exp] = a.packingPhoto.findMany.mock.calls.map((c) => (c as unknown as [{ where: Record<string, unknown>; take: number }])[0]);
    expect(pend!.where).toEqual({ status: 'PENDING', createdAt: { lt: new Date(NOW.getTime() - PACKING_PENDING_MAX_AGE_MS) } });
    expect(exp!.where).toMatchObject({ status: 'UPLOADED', OR: [{ confirmedAt: { lt: new Date(NOW.getTime() - 90 * DAY) } }, { confirmedAt: null, createdAt: { lt: new Date(NOW.getTime() - 90 * DAY) } }] });
    expect(exp!.take).toBe(PACKING_CLEANUP_BATCH);
    const b = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true, [PACKING_PHOTOS_DAYS_KEY]: 1 } });
    await b.svc.runOnce(NOW);
    const e2 = (b.packingPhoto.findMany.mock.calls[1] as unknown as [{ where: { OR: Array<{ confirmedAt?: { lt: Date } }> } }])[0];
    expect(e2.where.OR[0]!.confirmedAt!.lt).toEqual(new Date(NOW.getTime() - 30 * DAY));
  });

  it('xoá tệp lỗi: GIỮ dòng (đêm sau thử lại), đếm failed, vẫn xoá các dòng khác', async () => {
    const { svc, packingPhoto } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true }, deleteFails: new Set(['packing/2026/12/p1.jpg']) });
    expect(await svc.runOnce(NOW)).toMatchObject({ deleted: 1, failed: 1 });
    expect(packingPhoto.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('tồn đọng > 1 lô: lặp lô tới khi hết, dòng xoá lỗi không chặn lô sau', async () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, objectKey: `packing/2026/08/e${i}.jpg` }));
    const all = mk(PACKING_CLEANUP_BATCH + 30);
    const { svc, packingPhoto } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true }, pending: [], expired: all, deleteFails: new Set(['packing/2026/08/e0.jpg']) });
    const left = new Set(all.map((r) => r.id));
    packingPhoto.findMany.mockImplementation(async (a: { where: { status: string; id?: { notIn: string[] } } }) => {
      if (a.where.status === 'PENDING') return [];
      const skip = new Set(a.where.id?.notIn ?? []);
      return all.filter((r) => left.has(r.id) && !skip.has(r.id)).slice(0, PACKING_CLEANUP_BATCH);
    });
    packingPhoto.deleteMany.mockImplementation(async (a?: { where: { id: string } }) => {
      if (a) left.delete(a.where.id);
      return { count: 1 };
    });
    const st = await svc.runOnce(NOW);
    expect(st).toMatchObject({ deleted: all.length - 1, failed: 1, firstError: 'r2 down' });
    expect(left.size).toBe(1);
  });

  it('công tắc xoá bị TẮT giữa lúc đang chạy: lô kế tiếp không xoá gì nữa (đọc lại trước mỗi lô)', async () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, objectKey: `packing/2026/08/e${i}.jpg` }));
    const all = mk(PACKING_CLEANUP_BATCH * 3);
    const { svc, packingPhoto, del, config } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true }, pending: [], expired: all });
    let purgeReads = 0;
    config.get.mockImplementation(async (k: string, d: unknown) => {
      if (k === PACKING_PHOTOS_PURGE_KEY) return ++purgeReads <= 2 ? true : false;
      return k === PACKING_PHOTOS_ENABLED_KEY ? true : d;
    });
    const left = new Set(all.map((r) => r.id));
    packingPhoto.findMany.mockImplementation(async (a: { where: { status: string } }) => (a.where.status === 'PENDING' ? [] : all.filter((r) => left.has(r.id)).slice(0, PACKING_CLEANUP_BATCH)));
    packingPhoto.deleteMany.mockImplementation(async (a?: { where: { id: string } }) => {
      if (a) left.delete(a.where.id);
      return { count: 1 };
    });
    const st = await svc.runOnce(NOW);
    expect(st.stoppedEarly).toBe(true);
    expect(st.deleted).toBeLessThanOrEqual(PACKING_CLEANUP_BATCH);
    expect(del.mock.calls.length).toBeLessThanOrEqual(PACKING_CLEANUP_BATCH);
    expect(left.size).toBeGreaterThanOrEqual(PACKING_CLEANUP_BATCH * 2);
  });

  it('công tắc TẮT ngay giữa một lô: các dòng còn lại của lô đó cũng không bị xoá', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, objectKey: `packing/2026/08/e${i}.jpg` }));
    const { svc, packingPhoto, del, config } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true }, pending: [], expired: rows });
    packingPhoto.findMany.mockImplementation(async (a: { where: { status: string } }) => (a.where.status === 'PENDING' ? [] : rows));
    let n = 0;
    packingPhoto.deleteMany.mockImplementation(async () => {
      n++;
      return { count: 1 };
    });
    config.get.mockImplementation(async (k: string, d: unknown) => {
      if (k === PACKING_PHOTOS_PURGE_KEY) return n < 3;
      return k === PACKING_PHOTOS_ENABLED_KEY ? true : d;
    });
    const st = await svc.runOnce(NOW);
    expect(st.deleted).toBe(3);
    expect(st.stoppedEarly).toBe(true);
    expect(del).toHaveBeenCalledTimes(3);
  });

  it('số ngày giữ được tăng giữa lúc đang chạy: lô kế tiếp dùng mốc cắt mới', async () => {
    const all = Array.from({ length: PACKING_CLEANUP_BATCH + 5 }, (_, i) => ({ id: `e${i}`, objectKey: `packing/2026/08/e${i}.jpg` }));
    const { svc, packingPhoto, config } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true }, pending: [], expired: all });
    let dayReads = 0;
    config.get.mockImplementation(async (k: string, d: unknown) => {
      if (k === PACKING_PHOTOS_PURGE_KEY || k === PACKING_PHOTOS_ENABLED_KEY) return true;
      if (k === PACKING_PHOTOS_DAYS_KEY) return ++dayReads <= 2 ? 90 : 365;
      return d;
    });
    (packingPhoto as unknown as { findFirst: jest.Mock }).findFirst = jest.fn(async () => null);
    const cutoffs: number[] = [];
    packingPhoto.findMany.mockImplementation(async (a: { where: { status: string; OR?: Array<{ confirmedAt?: { lt: Date } }> } }) => {
      if (a.where.status === 'PENDING') return [];
      cutoffs.push(a.where.OR![0]!.confirmedAt!.lt.getTime());
      return all.slice(0, PACKING_CLEANUP_BATCH);
    });
    await svc.runOnce(NOW);
    expect(cutoffs.length).toBeGreaterThanOrEqual(2);
    expect(cutoffs[0]).toBe(NOW.getTime() - 90 * DAY);
    expect(cutoffs[1]).toBe(NOW.getTime() - 365 * DAY);
  });

  it('dòng đã đổi trạng thái giữa chừng (PENDING → UPLOADED): deleteMany lọc theo trạng thái nên không xoá nhầm', async () => {
    const { svc, packingPhoto } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true }, expired: [] });
    packingPhoto.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect((await svc.runOnce(NOW)).deleted).toBe(0);
  });

  it('tick: dừng sớm vì công tắc tắt thì log ghi rõ "dừng sớm", không giả là chạy trọn', async () => {
    const { svc } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true } });
    jest.spyOn(svc, 'runOnce').mockResolvedValue({ purge: true, pendingFound: 0, expiredFound: 4, deleted: 3, failed: 0, stoppedEarly: true });
    const log = jest.spyOn((svc as unknown as { logger: { log: (m: string) => void; warn: (m: string) => void } }).logger, 'log').mockImplementation();
    const warn = jest.spyOn((svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation();
    await svc.tick();
    const lines = [...log.mock.calls, ...warn.mock.calls].map((c) => String(c[0]));
    expect(lines.some((l) => /dừng sớm/i.test(l))).toBe(true);
  });

  it('đúng 50 lô đầy và hết việc: KHÔNG báo hitBatchCap (không còn gì cho đêm sau)', async () => {
    const all = Array.from({ length: PACKING_CLEANUP_BATCH * PACKING_CLEANUP_MAX_BATCHES }, (_, i) => ({ id: `e${i}`, objectKey: `packing/2026/08/e${i}.jpg` }));
    const { svc, packingPhoto } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true }, pending: [], expired: all });
    const left = new Set(all.map((r) => r.id));
    packingPhoto.findMany.mockImplementation(async (a: { where: { status: string } }) => (a.where.status === 'PENDING' ? [] : all.filter((r) => left.has(r.id)).slice(0, PACKING_CLEANUP_BATCH)));
    (packingPhoto as unknown as { findFirst: jest.Mock }).findFirst = jest.fn(async () => (left.size > 0 ? { id: 'x' } : null));
    packingPhoto.deleteMany.mockImplementation(async (a?: { where: { id: string } }) => {
      if (a) left.delete(a.where.id);
      return { count: 1 };
    });
    const st = await svc.runOnce(NOW);
    expect(st.deleted).toBe(all.length);
    expect(st.hitBatchCap).toBeUndefined();
  });

  it('tick: có cả hitBatchCap lẫn stoppedEarly thì dòng warn nêu cả hai', async () => {
    const { svc } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true } });
    jest.spyOn(svc, 'runOnce').mockResolvedValue({ purge: true, pendingFound: 5000, expiredFound: 3, deleted: 5003, failed: 0, hitBatchCap: true, stoppedEarly: true });
    const warn = jest.spyOn((svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation();
    await svc.tick();
    const line = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(line).toMatch(/hết trần/);
    expect(line).toMatch(/dừng sớm/);
  });

  it('hết trần số lô mà còn việc: stats có hitBatchCap, không giả là xong', async () => {
    const rows = Array.from({ length: PACKING_CLEANUP_BATCH }, (_, i) => ({ id: `e${i}`, objectKey: `packing/2026/08/e${i}.jpg` }));
    const { svc, packingPhoto } = setup({ flags: { [PACKING_PHOTOS_PURGE_KEY]: true }, pending: [], expired: rows });
    packingPhoto.findMany.mockImplementation(async (a: { where: { status: string } }) => (a.where.status === 'PENDING' ? [] : rows));
    (packingPhoto as unknown as { findFirst: jest.Mock }).findFirst = jest.fn(async () => ({ id: 'còn' }));
    const st = await svc.runOnce(NOW);
    expect(st.hitBatchCap).toBe(true);
  });

  it('chưa cấu hình kho: tick không làm gì; cờ ảnh chưa từng bật: không làm gì', async () => {
    const off = setup({ flags: { [PACKING_PHOTOS_ENABLED_KEY]: false } });
    const spy = jest.spyOn(off.svc, 'runOnce');
    await off.svc.tick();
    expect(spy).not.toHaveBeenCalled();
    const s = setup();
    jest.spyOn(PackingStorage.prototype, 'isConfigured').mockReturnValueOnce(false);
    const spy2 = jest.spyOn(s.svc, 'runOnce');
    await s.svc.tick();
    expect(spy2).not.toHaveBeenCalled();
  });
});

describe('PackingStorage.delete', () => {
  it('thiếu env → 503, không gọi mạng; đủ env → gửi DeleteObject đúng khoá', async () => {
    const send = jest.fn().mockResolvedValue({});
    await expect(new PackingStorage({ get: () => '' } as never, { send } as never).delete('packing/2026/12/a.jpg')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(send).not.toHaveBeenCalled();
    await new PackingStorage({ get: (k: string) => FULL[k] ?? '' } as never, { send } as never).delete('packing/2026/12/a.jpg');
    expect(send.mock.calls[0]![0].input).toEqual({ Bucket: 'b', Key: 'packing/2026/12/a.jpg' });
    await expect(new PackingStorage({ get: (k: string) => FULL[k] ?? '' } as never, { send } as never).delete('../x')).rejects.toThrow();
  });
});
