import {
  DEFAULT_FLASH_ADMISSION_CAP,
  FLASH_ADMISSION_CAP_KEY,
  FLASH_ADMISSION_ENABLED_KEY,
  FlashAdmissionService,
  LEASE_MS,
  MemoryFlashAdmissionStore,
  RedisFlashAdmissionStore,
  TOKEN_TTL_MS,
  type FlashAdmissionStore,
} from './flash-admission';
import { resetQueueBreaker, withQueueTimeout } from '../../jobs/queue-timeout';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

function setup(opts: { quota?: number; sold?: number; config?: Record<string, unknown>; store?: FlashAdmissionStore } = {}) {
  let now = 1_000_000;
  const clock = () => now;
  const item = { quota: opts.quota ?? 3, soldCount: opts.sold ?? 0 };
  const prisma = { flashSaleItem: { findUnique: jest.fn(async () => ({ ...item })) } };
  const config = { get: jest.fn(async (k: string, d: unknown) => (opts.config && k in opts.config ? opts.config[k] : d)) };
  const store = opts.store ?? new MemoryFlashAdmissionStore(clock);
  const svc = new FlashAdmissionService(prisma as unknown as PrismaService, config as unknown as SystemConfigService, store, clock);
  return { svc, prisma, item, store, advance: (ms: number) => { now += ms; } };
}

const line = (flashSaleItemId: string, quantity = 1) => ({ flashSaleItemId, quantity });

describe('FlashAdmissionService', () => {
  it('còn suất: cho vào, vé nạp từ DB một lần rồi trừ trong Redis', async () => {
    const { svc, prisma } = setup({ quota: 3, sold: 1 });
    expect((await svc.admit([line('i1')])).kind).toBe('admitted');
    expect((await svc.admit([line('i1')])).kind).toBe('admitted');
    expect(prisma.flashSaleItem.findUnique).toHaveBeenCalledTimes(1);
    // Còn 2 suất, 2 lượt đang giữ (chưa xong): lượt thứ ba chờ thử lại (BUSY), chưa báo hết suất vì hai lượt kia có thể hỏng và
    // trả vé. Không chạm DB.
    expect(await svc.admit([line('i1')])).toEqual({ kind: 'busy', flashSaleItemId: 'i1' });
    expect(prisma.flashSaleItem.findUnique).toHaveBeenCalledTimes(1);
  });

  it('hết vé và không còn lượt nào đang chạy: báo hết suất', async () => {
    const { svc } = setup({ quota: 1 });
    const a = await svc.admit([line('i1')]);
    if (a.kind !== 'admitted') throw new Error('phải vào được');
    await a.settle(true);
    expect(await svc.admit([line('i1')])).toEqual({ kind: 'sold_out', flashSaleItemId: 'i1' });
  });

  it('nhiều lượt cùng lúc khi chưa có vé: một lượt đọc DB', async () => {
    const { svc, prisma } = setup({ quota: 50 });
    await Promise.all(Array.from({ length: 10 }, () => svc.admit([line('i1')])));
    expect(prisma.flashSaleItem.findUnique).toHaveBeenCalledTimes(1);
  });

  it('kho lỗi giữa chừng (quá hạn): trả chỗ cho MỌI suất của lượt, kể cả suất đang dở', async () => {
    const store = new MemoryFlashAdmissionStore();
    const release = jest.spyOn(store, 'release');
    jest.spyOn(store, 'acquire').mockResolvedValueOnce('OK').mockRejectedValueOnce(new Error('timeout'));
    const svc = new FlashAdmissionService({ flashSaleItem: { findUnique: jest.fn() } } as never, undefined, store);
    const res = await svc.admit([line('a'), line('b')]);
    expect(res.kind).toBe('admitted');
    await new Promise((r) => setImmediate(r));
    expect(release.mock.calls.map((c) => [c[0], c[3]]).sort()).toEqual([['a', true], ['b', true]]);
  });

  it('lượt không thành đơn trả lại vé; lượt thành đơn giữ vé', async () => {
    const { svc } = setup({ quota: 1 });
    const a = await svc.admit([line('i1')]);
    if (a.kind !== 'admitted') throw new Error('phải vào được');
    await a.settle(false);
    const b = await svc.admit([line('i1')]);
    if (b.kind !== 'admitted') throw new Error('vé phải được trả lại');
    await b.settle(true);
    expect((await svc.admit([line('i1')])).kind).toBe('sold_out');
  });

  it('đủ số lượt cùng lúc: lượt mới nhận busy; một lượt xong thì có chỗ', async () => {
    const { svc } = setup({ quota: 100, config: { [FLASH_ADMISSION_CAP_KEY]: 2 } });
    const a = await svc.admit([line('i1')]);
    await svc.admit([line('i1')]);
    expect(await svc.admit([line('i1')])).toEqual({ kind: 'busy', flashSaleItemId: 'i1' });
    if (a.kind === 'admitted') await a.settle(true);
    expect((await svc.admit([line('i1')])).kind).toBe('admitted');
  });

  it('chỗ của lượt chết giữa chừng tự hết hạn sau LEASE_MS', async () => {
    const { svc, advance } = setup({ quota: 100, config: { [FLASH_ADMISSION_CAP_KEY]: 1 } });
    await svc.admit([line('i1')]);
    expect((await svc.admit([line('i1')])).kind).toBe('busy');
    advance(LEASE_MS);
    expect((await svc.admit([line('i1')])).kind).toBe('admitted');
  });

  it('vé hết hạn thì nạp lại từ DB: suất trả về (huỷ đơn) mở bán lại sau vài giây', async () => {
    const { svc, item, advance } = setup({ quota: 1 });
    const a = await svc.admit([line('i1')]);
    if (a.kind === 'admitted') await a.settle(true);
    item.soldCount = 1;
    expect((await svc.admit([line('i1')])).kind).toBe('sold_out');
    item.soldCount = 0;
    advance(TOKEN_TTL_MS);
    expect((await svc.admit([line('i1')])).kind).toBe('admitted');
  });

  it('DB báo hết suất trong khi vé còn: bỏ vé để lần sau đọc lại DB, không trả vé', async () => {
    const { svc, item, prisma } = setup({ quota: 5 });
    const a = await svc.admit([line('i1')]);
    if (a.kind !== 'admitted') throw new Error('phải vào được');
    item.soldCount = 5;
    await a.settle(false, ['i1']);
    expect((await svc.admit([line('i1')])).kind).toBe('sold_out');
    expect(prisma.flashSaleItem.findUnique).toHaveBeenCalledTimes(2);
  });

  it('nhiều dòng: một dòng bị chặn thì trả hết chỗ đã giữ của dòng khác', async () => {
    const { svc, prisma } = setup();
    prisma.flashSaleItem.findUnique.mockImplementation((async (args: { where: { id: string } }) =>
      args.where.id === 'b' ? { quota: 0, soldCount: 0 } : { quota: 1, soldCount: 0 }) as never);
    expect(await svc.admit([line('b'), line('a')])).toEqual({ kind: 'sold_out', flashSaleItemId: 'b' });
    expect((await svc.admit([line('a')])).kind).toBe('admitted');
  });

  it('cùng suất trên nhiều dòng: cộng số lượng', async () => {
    const { svc } = setup({ quota: 3 });
    expect((await svc.admit([line('i1', 2), line('i1', 2)])).kind).toBe('sold_out');
    expect((await svc.admit([line('i1', 2), line('i1', 1)])).kind).toBe('admitted');
  });

  it('kho lỗi: cho đi thẳng xuống DB, không ném', async () => {
    const broken: FlashAdmissionStore = {
      acquire: jest.fn().mockRejectedValue(new Error('redis down')),
      release: jest.fn().mockRejectedValue(new Error('redis down')),
      forget: jest.fn(),
    };
    const { svc } = setup({ store: broken });
    const v = await svc.admit([line('i1')]);
    expect(v.kind).toBe('admitted');
    if (v.kind === 'admitted') await expect(v.settle(false)).resolves.toBeUndefined();
  });

  it('trả chỗ lỗi sau khi vào được: settle không ném', async () => {
    const mem = new MemoryFlashAdmissionStore(() => 0);
    const flaky: FlashAdmissionStore = { acquire: (i) => mem.acquire(i), release: jest.fn().mockRejectedValue(new Error('x')), forget: jest.fn() };
    const { svc } = setup({ store: flaky });
    const v = await svc.admit([line('i1')]);
    if (v.kind !== 'admitted') throw new Error('phải vào được');
    await expect(v.settle(true)).resolves.toBeUndefined();
  });

  it('cổng tắt bằng cấu hình hoặc không có kho: không đụng kho, không đọc DB', async () => {
    const off = setup({ config: { [FLASH_ADMISSION_ENABLED_KEY]: false } });
    const spy = jest.spyOn(off.store, 'acquire');
    expect((await off.svc.admit([line('i1')])).kind).toBe('admitted');
    expect(spy).not.toHaveBeenCalled();
    const prisma = { flashSaleItem: { findUnique: jest.fn() } };
    const noStore = new FlashAdmissionService(prisma as unknown as PrismaService);
    expect((await noStore.admit([line('i1')])).kind).toBe('admitted');
    expect(prisma.flashSaleItem.findUnique).not.toHaveBeenCalled();
  });

  it('không có dòng Giờ vàng: không đụng kho', async () => {
    const { svc, store } = setup();
    const spy = jest.spyOn(store, 'acquire');
    expect((await svc.admit([])).kind).toBe('admitted');
    expect(spy).not.toHaveBeenCalled();
  });

  it('cấu hình cap sai kiểu thì dùng mặc định; 0 là không giới hạn lượt cùng lúc', async () => {
    const bad = setup({ quota: 100, config: { [FLASH_ADMISSION_CAP_KEY]: 'abc' } });
    for (let i = 0; i < DEFAULT_FLASH_ADMISSION_CAP; i++) expect((await bad.svc.admit([line('i1')])).kind).toBe('admitted');
    expect((await bad.svc.admit([line('i1')])).kind).toBe('busy');
    const unlimited = setup({ quota: 100, config: { [FLASH_ADMISSION_CAP_KEY]: 0 } });
    for (let i = 0; i < 20; i++) expect((await unlimited.svc.admit([line('i1')])).kind).toBe('admitted');
  });
});

describe('RedisFlashAdmissionStore', () => {
  afterEach(() => resetQueueBreaker());

  it('Redis chậm lúc Giờ vàng đông: quá hạn của cổng không mở breaker Redis chung của cả tiến trình', async () => {
    resetQueueBreaker();
    const hang = () => new Promise<never>(() => undefined);
    const store = new RedisFlashAdmissionStore({ client: Promise.resolve({ eval: hang, del: hang }) } as never);
    const input = { itemId: 'i1', qty: 1, ticket: 't', nowMs: 0, leaseMs: LEASE_MS, cap: 5, tokenTtlMs: TOKEN_TTL_MS } as Parameters<FlashAdmissionStore['acquire']>[0];
    const results = await Promise.allSettled([store.acquire(input), store.acquire(input), store.acquire(input), store.acquire(input)]);
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    await expect(withQueueTimeout(Promise.resolve('enqueued'), 'pancake enqueue', 50)).resolves.toBe('enqueued');
  });
});
