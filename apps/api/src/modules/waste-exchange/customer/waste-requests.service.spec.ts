import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WasteRequestsService } from './waste-requests.service';
import * as mapper from './waste-request.mapper';
import { WASTE_REQUEST_FULL_INCLUDE, WASTE_REQUEST_SUMMARY_INCLUDE } from './waste-request.mapper';
import { computeWastePublicFlags } from '../core/waste-public-config';

jest.mock('../core/waste-public-config', () => ({ computeWastePublicFlags: jest.fn().mockResolvedValue({ enabled: true, dropoff: true, mailin: true, pickup: true }) }));

const make = (found: unknown) => {
  const findFirst = jest.fn().mockResolvedValue(found);
  const findMany = jest.fn().mockResolvedValue([]);
  const access = { availablePointIds: jest.fn().mockResolvedValue(new Set(['wh'])) };
  const prisma = { wasteRequest: { findFirst, findMany } } as unknown as PrismaService;
  return { svc: new WasteRequestsService(prisma, access as never, {} as never, {} as never, {} as never), findFirst, findMany, access };
};

describe('WasteRequestsService reads (ownership, spec 15.1)', () => {
  it('detail looks up by id AND userId; another user\'s id is the same 404 as a missing id', async () => {
    const { svc, findFirst } = make(null);
    await expect(svc.detail('uB', 'rA')).rejects.toThrow(new NotFoundException('Không tìm thấy yêu cầu'));
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 'rA', userId: 'uB' }, include: WASTE_REQUEST_FULL_INCLUDE });
  });
  it('byOrder looks up by orderId AND userId', async () => {
    const { svc, findFirst } = make(null);
    await expect(svc.byOrder('uB', 'oA')).rejects.toBeInstanceOf(NotFoundException);
    expect(findFirst).toHaveBeenCalledWith({ where: { orderId: 'oA', userId: 'uB' }, include: WASTE_REQUEST_FULL_INCLUDE });
  });
  it('list: own rows, newest first, at most 100', async () => {
    const { svc, findMany } = make(null);
    await expect(svc.list('u1')).resolves.toEqual([]);
    expect(findMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, include: WASTE_REQUEST_SUMMARY_INCLUDE, orderBy: { createdAt: 'desc' }, take: 100 });
  });
  it('W424: receivedCredit chỉ khi cờ bật (boolean true), khách tự mang tới và còn mở', async () => {
    const spy = jest.spyOn(mapper, 'toRequestDetail').mockReturnValue({ id: 'r1' } as never);
    const run = async (row: Record<string, unknown>, flag: unknown) => {
      const prisma = { wasteRequest: { findFirst: jest.fn().mockResolvedValue({ id: 'r1', pointId: 'p9', ...row }) } };
      const access = { availablePointIds: jest.fn().mockResolvedValue(new Set()) };
      const systemConfig = { get: jest.fn().mockResolvedValue(flag) };
      return new WasteRequestsService(prisma as never, access as never, {} as never, {} as never, systemConfig as never).detail('u1', 'r1');
    };
    await expect(run({ method: 'DROP_OFF', status: 'OPEN' }, true)).resolves.toEqual({ id: 'r1', receivedCredit: true });
    await expect(run({ method: 'DROP_OFF', status: 'OPEN' }, 'true')).resolves.toEqual({ id: 'r1' });
    await expect(run({ method: 'MAIL_IN', status: 'OPEN' }, true)).resolves.toEqual({ id: 'r1' });
    await expect(run({ method: 'DROP_OFF', status: 'COMPLETED' }, true)).resolves.toEqual({ id: 'r1' });
    spy.mockRestore();
  });
  it('detail passes pointAvailable = availablePointIds([row.pointId]).has(row.pointId) to the mapper', async () => {
    const row = { id: 'r1', pointId: 'p9' };
    const { svc, access } = make(row);
    const spy = jest.spyOn(mapper, 'toRequestDetail').mockReturnValue({ id: 'r1' } as never);
    await expect(svc.detail('u1', 'r1')).resolves.toEqual({ id: 'r1' });
    expect(access.availablePointIds).toHaveBeenCalledWith(expect.anything(), ['p9']);
    expect(spy).toHaveBeenCalledWith(row, false);
    spy.mockRestore();
  });
});

const SNAP = { enabled: true, rulesVersion: '2026-10-17.1', laneDropoff: true, laneMailin: true, lanePickup: false, mailinMinPoints: 15_000, pickupMinPoints: 10_000, customerMonthlyCapPoints: 60_000, maxOpenRequests: 3, requestHoldDays: 7, receivedCredit: false };
type CreatePrior = { id: string; method?: string; pointId?: string; lines?: { itemId: string; declaredQty: number }[] } | null;
function makeCreate(o: { prior: CreatePrior; hold?: unknown; failWith?: unknown[]; reread?: CreatePrior; codeTaken?: number; snap?: Partial<typeof SNAP> }) {
  const order: string[] = [];
  const fails = [...(o.failWith ?? [])];
  let taken = o.codeTaken ?? 0;
  const tx = {
    $executeRaw: jest.fn(async (..._sql: unknown[]) => { order.push('lock'); return 1; }),
    wasteRequest: {
      findUnique: jest.fn(async (args: { where: { code?: string; userId_idempotencyKey?: unknown } }) => {
        if (args.where.code === undefined) { order.push('replay'); return o.prior; }
        if (!order.includes('codeCheck')) order.push('codeCheck');
        if (taken > 0) { taken -= 1; return { id: 'taken' }; }
        return null;
      }),
      create: jest.fn(async (_args: { data: Record<string, unknown> }) => { order.push('create'); return { id: 'r1' }; }),
    },
    wasteEvent: { create: jest.fn(async (_args: { data: Record<string, unknown> }) => { order.push('event'); return { id: 'e1' }; }) },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => {
      const f = fails.shift();
      if (f !== undefined) throw f;
      return fn(tx);
    }),
    wasteRequest: { findUnique: jest.fn().mockResolvedValue(o.reread ?? null) },
  };
  const hold = { validateAndHold: jest.fn(async (_tx: unknown, _input: unknown, _cfg: unknown) => { order.push('hold'); return o.hold; }) };
  const config = { snapshot: jest.fn().mockResolvedValue({ ...SNAP, ...o.snap }) };
  const svc = new WasteRequestsService(prisma as never, {} as never, hold as never, config as never, {} as never);
  const loadDetail = jest.spyOn(svc, 'loadDetail').mockImplementation(async (...args: unknown[]) => ({ id: args[2] }) as never);
  return { svc, tx, prisma, hold, loadDetail, order };
}

describe('WasteRequestsService.create (spec 11.2, 15.2)', () => {
  const HOLD = { pointId: 'p1', capDayKey: '2026-10-17', capMonthKey: '2026-10', expiresAt: new Date('2026-10-24T03:00:00Z'), lines: [{ itemId: 'carton', itemCode: 'CARTON', itemName: 'Thùng carton', unitLabel: 'thùng', unitsPerPoint: 1, pointsPerGroup: 1_000, dropsPerUnit: 2, gramsPerUnit: 300, declaredQty: 5, hazardous: false }], estimatedPoints: 5_000, estimatedDrops: 10 };
  const body = { method: 'DROP_OFF' as const, pointId: 'p1', lines: [{ itemId: 'carton', declaredQty: 5 }], consent: true as const };
  beforeEach(() => jest.mocked(computeWastePublicFlags).mockClear());
  it('takes the customer lock first, then the replay read, then validateAndHold; writes one OPEN request and one CUSTOMER event', async () => {
    const { svc, tx, hold, order } = makeCreate({ prior: null, hold: HOLD });
    await svc.create('u1', 'key-00000001', body);
    expect(order).toEqual(['lock', 'replay', 'hold', 'codeCheck', 'create', 'event']);
    expect(tx.wasteRequest.create.mock.calls[0]![0].data).toMatchObject({ userId: 'u1', method: 'DROP_OFF', status: 'OPEN', pointId: 'p1', estimatedPoints: 5_000, estimatedDrops: 10, capDayKey: '2026-10-17', capMonthKey: '2026-10', expiresAt: HOLD.expiresAt, idempotencyKey: 'key-00000001', consentVersion: '2026-10-17.1' });
    expect(tx.wasteRequest.create.mock.calls[0]![0].data.code).toMatch(/^TR-[2-9A-HJKMNP-TV-Z]{5}$/);
    expect(tx.wasteEvent.create.mock.calls[0]![0].data).toMatchObject({ kind: 'REQUEST_CREATED', actorUserId: 'u1', actorRole: 'CUSTOMER', pointId: 'p1', meta: { before: null, after: { method: 'DROP_OFF', pointId: 'p1', estimatedPoints: 5_000, lines: body.lines } } });
    expect(hold.validateAndHold.mock.calls[0]![1]).toMatchObject({ path: 'CREATE', userId: 'u1', method: 'DROP_OFF', pointId: 'p1' });
  });
  it('W424c: cờ received_credit bật trong cấu hình thì cfg đưa vào validateAndHold mang receivedCredit: true (tắt thì false)', async () => {
    const on = makeCreate({ prior: null, hold: HOLD, snap: { receivedCredit: true } });
    await on.svc.create('u1', 'key-00000001', body);
    expect(on.hold.validateAndHold.mock.calls[0]![2]).toMatchObject({ receivedCredit: true });
    const off = makeCreate({ prior: null, hold: HOLD });
    await off.svc.create('u1', 'key-00000001', body);
    expect(off.hold.validateAndHold.mock.calls[0]![2]).toMatchObject({ receivedCredit: false });
  });
  it('consentVersion comes from the admin config, not from a constant', async () => {
    const { svc, tx } = makeCreate({ prior: null, hold: HOLD, snap: { rulesVersion: '2026-11-05.2' } });
    await svc.create('u1', 'key-00000001', { ...body, consentVersion: '2026-11-05.2' });
    expect(tx.wasteRequest.create.mock.calls[0]![0].data).toMatchObject({ consentVersion: '2026-11-05.2' });
  });
  it('a client that read an older rules version is refused with a read-again message, nothing held or written', async () => {
    const { svc, tx, hold } = makeCreate({ prior: null, hold: HOLD, snap: { rulesVersion: '2026-11-05.2' } });
    const call = svc.create('u1', 'key-00000001', { ...body, consentVersion: '2026-10-17.1' });
    await expect(call).rejects.toThrow(new BadRequestException('Thể lệ đã được cập nhật. Bạn hãy đọc lại Thể lệ rồi đồng ý lại để tạo yêu cầu'));
    await expect(call).rejects.toBeInstanceOf(BadRequestException);
    expect(hold.validateAndHold).not.toHaveBeenCalled();
    expect(tx.wasteRequest.create).not.toHaveBeenCalled();
  });
  it('an older Mini App that sends no consentVersion is accepted and stored with the current version', async () => {
    const { svc, tx } = makeCreate({ prior: null, hold: HOLD, snap: { rulesVersion: '2026-11-05.2' } });
    await svc.create('u1', 'key-00000001', body);
    expect(tx.wasteRequest.create.mock.calls[0]![0].data).toMatchObject({ consentVersion: '2026-11-05.2' });
  });
  it('a retry of a request created under the old version returns it even after the version changed', async () => {
    const { svc, tx, loadDetail } = makeCreate({ prior: { id: 'r0', method: 'DROP_OFF', pointId: 'p1', lines: [{ itemId: 'carton', declaredQty: 5 }] }, snap: { rulesVersion: '2026-11-05.2' } });
    await svc.create('u1', 'key-00000001', { ...body, consentVersion: '2026-10-17.1' });
    expect(tx.wasteRequest.create).not.toHaveBeenCalled();
    expect(loadDetail).toHaveBeenCalledWith(expect.anything(), 'u1', 'r0');
  });
  it('same key + same content returns the stored request without any check (even at max open)', async () => {
    const { svc, tx, hold, loadDetail } = makeCreate({ prior: { id: 'r0', method: 'DROP_OFF', pointId: 'p1', lines: [{ itemId: 'carton', declaredQty: 5 }] } });
    await svc.create('u1', 'key-00000001', body);
    expect(hold.validateAndHold).not.toHaveBeenCalled();
    expect(tx.wasteRequest.create).not.toHaveBeenCalled();
    expect(tx.wasteEvent.create).not.toHaveBeenCalled();
    expect(loadDetail).toHaveBeenCalledWith(expect.anything(), 'u1', 'r0');
  });
  it.each<[string, Record<string, unknown>, Record<string, unknown>, boolean]>([
    ['MAIL_IN ignores pointId', { method: 'MAIL_IN', pointId: 'wh' }, { method: 'MAIL_IN', pointId: 'anything', packagingConsent: true, postagePaidConsent: true }, true],
    ['PICKUP ignores pointId', { method: 'PICKUP', pointId: 'wh' }, { method: 'PICKUP', pointId: undefined }, true],
    ['DROP_OFF compares pointId', { method: 'DROP_OFF', pointId: 'p1' }, { method: 'DROP_OFF', pointId: 'p2' }, false],
    ['different qty', { method: 'DROP_OFF', pointId: 'p1', lines: [{ itemId: 'carton', declaredQty: 6 }] }, {}, false],
    ['different method', { method: 'MAIL_IN', pointId: 'wh' }, {}, false],
    ['line order does not matter', { method: 'DROP_OFF', pointId: 'p1', lines: [{ itemId: 'film', declaredQty: 1 }, { itemId: 'carton', declaredQty: 5 }] }, { lines: [{ itemId: 'carton', declaredQty: 5 }, { itemId: 'film', declaredQty: 1 }] }, true],
  ])('replay rule: %s', async (_n, prior, over, same) => {
    const { svc } = makeCreate({ prior: { id: 'r0', lines: body.lines, ...prior } });
    const call = svc.create('u1', 'key-00000001', { ...body, ...over } as never);
    if (same) {
      await expect(call).resolves.toBeDefined();
    } else {
      await expect(call).rejects.toThrow(new ConflictException('Mã chống gửi lặp này đã dùng cho một yêu cầu khác'));
      await expect(call).rejects.toBeInstanceOf(ConflictException);
    }
  });
  it('MAIL_IN without both commitments -> 400 after the replay check, nothing held', async () => {
    const { svc, hold } = makeCreate({ prior: null });
    const call = svc.create('u1', 'key-00000001', { ...body, method: 'MAIL_IN', packagingConsent: true });
    await expect(call).rejects.toThrow(new BadRequestException('Bạn cần đồng ý quy tắc đóng gói và cam kết đã trả đủ cước để gửi về kho'));
    await expect(call).rejects.toBeInstanceOf(BadRequestException);
    expect(hold.validateAndHold).not.toHaveBeenCalled();
  });
  it('MAIL_IN passes pointId null to validateAndHold', async () => {
    const { svc, hold } = makeCreate({ prior: null, hold: { ...HOLD, pointId: 'wh' } });
    await svc.create('u1', 'key-00000001', { ...body, method: 'MAIL_IN', pointId: 'p9', packagingConsent: true, postagePaidConsent: true });
    expect(hold.validateAndHold.mock.calls[0]![1]).toMatchObject({ method: 'MAIL_IN', pointId: null });
  });
  it('PICKUP while Gomdon is off passes lanePickup false to validateAndHold (spec 11.5)', async () => {
    const { svc, hold } = makeCreate({ prior: null, hold: { ...HOLD, pointId: 'wh' }, snap: { lanePickup: true } });
    jest.mocked(computeWastePublicFlags).mockResolvedValueOnce({ enabled: true, dropoff: true, mailin: true, pickup: false });
    await svc.create('u1', 'key-00000001', { method: 'PICKUP', lines: [{ itemId: 'carton', declaredQty: 10 }], consent: true });
    expect(hold.validateAndHold.mock.calls[0]![2]).toMatchObject({ lanePickup: false });
  });
  it('DROP_OFF never reads the public flags', async () => {
    const { svc } = makeCreate({ prior: null, hold: HOLD });
    await svc.create('u1', 'key-00000001', body);
    expect(computeWastePublicFlags).not.toHaveBeenCalled();
  });
  it.each([
    ['a plain error carrying code and meta', Object.assign(new Error('dup'), { code: 'P2002', meta: { target: ['userId', 'idempotencyKey'] } })],
    ['a Prisma known request error', new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test', meta: { target: ['userId', 'idempotencyKey'] } })],
  ])('a P2002 on (userId, idempotencyKey) escaping the tx (%s) is re-read outside and replayed', async (_n, dup) => {
    const { svc, loadDetail, prisma } = makeCreate({ prior: null, hold: HOLD, failWith: [dup], reread: { id: 'r7', method: 'DROP_OFF', pointId: 'p1', lines: body.lines } });
    await svc.create('u1', 'key-00000001', body);
    expect(loadDetail).toHaveBeenCalledWith(prisma, 'u1', 'r7');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it('a P2002 on code re-runs the whole transaction once; a second one is rethrown (registry 4.3)', async () => {
    const dupCode = () => Object.assign(new Error('dup'), { code: 'P2002', meta: { target: ['code'] } });
    const once = makeCreate({ prior: null, hold: HOLD, failWith: [dupCode()] });
    await once.svc.create('u1', 'key-00000001', body);
    expect(once.prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(once.loadDetail).toHaveBeenCalledWith(once.prisma, 'u1', 'r1');
    const twice = makeCreate({ prior: null, hold: HOLD, failWith: [dupCode(), dupCode()] });
    await expect(twice.svc.create('u1', 'key-00000001', body)).rejects.toMatchObject({ code: 'P2002' });
    expect(twice.prisma.$transaction).toHaveBeenCalledTimes(2);
  });
  it('a TR code taken at the pre-insert check is regenerated (max 5 tries)', async () => {
    const { svc, tx } = makeCreate({ prior: null, hold: HOLD, codeTaken: 2 });
    await svc.create('u1', 'key-00000001', body);
    expect(tx.wasteRequest.findUnique.mock.calls.filter((c) => c[0].where.code !== undefined).length).toBe(3);
  });
  it('five taken TR codes -> 409 Conflict RETRY, nothing created', async () => {
    const { svc, tx } = makeCreate({ prior: null, hold: HOLD, codeTaken: 5 });
    const call = svc.create('u1', 'key-00000001', body);
    await expect(call).rejects.toThrow(new ConflictException('Bạn thử lại nhé'));
    await expect(call).rejects.toBeInstanceOf(ConflictException);
    expect(tx.wasteRequest.create).not.toHaveBeenCalled();
  });
});

function makeEdit(o: { row: unknown; hold: unknown; before: { itemId: string; declaredQty: number }[]; updateCount?: number }) {
  const order: string[] = [];
  const tx = {
    $executeRaw: jest.fn(async (..._sql: unknown[]) => { order.push('lock'); return 1; }),
    $queryRaw: jest.fn(async (..._sql: unknown[]) => { order.push('forUpdate'); return o.row ? [o.row] : []; }),
    wasteRequestLine: {
      findMany: jest.fn(async (_args: unknown) => { order.push('before'); return o.before; }),
      deleteMany: jest.fn(async (_args: unknown) => { order.push('deleteLines'); return { count: o.before.length }; }),
      createMany: jest.fn(async (_args: { data: Record<string, unknown>[] }) => { order.push('createLines'); return { count: 1 }; }),
    },
    wasteRequest: { updateMany: jest.fn(async (_args: { where: Record<string, unknown>; data: Record<string, unknown> }) => { order.push('update'); return { count: o.updateCount ?? 1 }; }) },
    wasteEvent: { create: jest.fn(async (_args: { data: Record<string, unknown> }) => { order.push('event'); return { id: 'e1' }; }) },
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
  const hold = { validateAndHold: jest.fn(async (_tx: unknown, _input: Record<string, unknown>, _cfg: unknown) => { order.push('hold'); return o.hold; }) };
  const config = { snapshot: jest.fn().mockResolvedValue(SNAP) };
  const svc = new WasteRequestsService(prisma as never, {} as never, hold as never, config as never, {} as never);
  const loadDetail = jest.spyOn(svc, 'loadDetail').mockResolvedValue({ id: 'r1' } as never);
  return { svc, tx, hold, loadDetail, order };
}

describe('WasteRequestsService.edit (spec 15.2 PATCH)', () => {
  const row = { id: 'r1', method: 'DROP_OFF', status: 'OPEN', orderId: null, trackingCode: null, pointId: 'p1', capDayKey: '2026-10-15', capMonthKey: '2026-10' };
  const HOLD = { pointId: 'p1', capDayKey: '2026-10-15', capMonthKey: '2026-10', expiresAt: null, lines: [{ itemId: 'carton', itemCode: 'CARTON', itemName: 'Thùng carton', unitLabel: 'thùng', unitsPerPoint: 2, pointsPerGroup: 1_000, dropsPerUnit: 1, gramsPerUnit: null, declaredQty: 8, hazardous: false }], estimatedPoints: 4_000, estimatedDrops: 8 };
  it('lock, FOR UPDATE on (id, userId), hold EDIT with stored keys, replace lines, conditional updateMany, one event', async () => {
    const { svc, tx, hold, order } = makeEdit({ row, hold: HOLD, before: [{ itemId: 'carton', declaredQty: 5 }] });
    await svc.edit('u1', 'r1', { lines: [{ itemId: 'carton', declaredQty: 8 }] });
    expect(order).toEqual(['lock', 'forUpdate', 'hold', 'before', 'deleteLines', 'createLines', 'update', 'event']);
    const [strings, ...values] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(strings.join('?')).toMatch(/FOR UPDATE/);
    expect(values).toEqual(['r1', 'u1']);
    expect(hold.validateAndHold.mock.calls[0]![1]).toMatchObject({ path: 'EDIT', method: 'DROP_OFF', pointId: 'p1', existing: { id: 'r1', pointId: 'p1', capDayKey: '2026-10-15', capMonthKey: '2026-10' } });
    expect(tx.wasteRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', userId: 'u1', status: 'OPEN', orderId: null, trackingCode: null }, data: { pointId: 'p1', estimatedPoints: 4_000, estimatedDrops: 8 } });
    expect(tx.wasteRequestLine.createMany.mock.calls[0]![0].data[0]).toMatchObject({ requestId: 'r1', itemId: 'carton', unitsPerPoint: 2, declaredQty: 8 });
    expect(tx.wasteRequestLine.createMany.mock.calls[0]![0].data[0]).not.toHaveProperty('hazardous');
    expect(tx.wasteEvent.create.mock.calls[0]![0].data).toMatchObject({ kind: 'REQUEST_EDITED', actorRole: 'CUSTOMER', actorUserId: 'u1', requestId: 'r1', meta: { before: { pointId: 'p1', lines: [{ itemId: 'carton', declaredQty: 5 }] }, after: { pointId: 'p1', lines: [{ itemId: 'carton', declaredQty: 8 }], estimatedPoints: 4_000 } } });
  });
  it('the update data never touches code, expiresAt, consentAt, capDayKey, capMonthKey, method', async () => {
    const { svc, tx } = makeEdit({ row, hold: HOLD, before: [] });
    await svc.edit('u1', 'r1', { lines: [{ itemId: 'carton', declaredQty: 8 }] });
    expect(Object.keys(tx.wasteRequest.updateMany.mock.calls[0]![0].data).sort()).toEqual(['estimatedDrops', 'estimatedPoints', 'pointId']);
  });
  it('DROP_OFF body pointId switches the point; MAIL_IN body pointId is ignored', async () => {
    const a = makeEdit({ row, hold: HOLD, before: [] });
    await a.svc.edit('u1', 'r1', { lines: [{ itemId: 'carton', declaredQty: 8 }], pointId: 'p2' });
    expect(a.hold.validateAndHold.mock.calls[0]![1].pointId).toBe('p2');
    const b = makeEdit({ row: { ...row, method: 'MAIL_IN', pointId: 'wh' }, hold: { ...HOLD, pointId: 'wh' }, before: [] });
    await b.svc.edit('u1', 'r1', { lines: [{ itemId: 'carton', declaredQty: 16 }], pointId: 'p2' });
    expect(b.hold.validateAndHold.mock.calls[0]![1].pointId).toBeNull();
  });
  it.each<[string, unknown, unknown]>([
    ['missing or foreign id', null, new NotFoundException('Không tìm thấy yêu cầu')],
    ['IN_TRANSIT', { ...row, status: 'IN_TRANSIT' }, new ConflictException('Yêu cầu này không còn sửa được')],
    ['attached PICKUP', { ...row, method: 'PICKUP', orderId: 'o1' }, new ConflictException('Yêu cầu này không còn sửa được')],
    ['tracking entered', { ...row, method: 'MAIL_IN', trackingCode: 'S1' }, new ConflictException('Yêu cầu này không còn sửa được')],
    ['CANCELLED', { ...row, status: 'CANCELLED' }, new ConflictException('Yêu cầu này không còn sửa được')],
    ['COMPLETED', { ...row, status: 'COMPLETED' }, new ConflictException('Yêu cầu này không còn sửa được')],
  ])('%s -> error, nothing written', async (_n, r, err) => {
    const { svc, tx, hold } = makeEdit({ row: r, hold: HOLD, before: [] });
    const call = svc.edit('u1', 'r1', { lines: [{ itemId: 'carton', declaredQty: 1 }] });
    await expect(call).rejects.toThrow(err as Error);
    await expect(call).rejects.toBeInstanceOf((err as Error).constructor);
    expect(hold.validateAndHold).not.toHaveBeenCalled();
    expect(tx.wasteRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.wasteEvent.create).not.toHaveBeenCalled();
  });
  it('updateMany hitting 0 rows is 409 and writes no event', async () => {
    const { svc, tx } = makeEdit({ row, hold: HOLD, before: [], updateCount: 0 });
    await expect(svc.edit('u1', 'r1', { lines: [{ itemId: 'carton', declaredQty: 8 }] })).rejects.toThrow('Yêu cầu này không còn sửa được');
    expect(tx.wasteEvent.create).not.toHaveBeenCalled();
  });
});

function makeTracking(o: { row: unknown; dup?: unknown }) {
  const order: string[] = [];
  const tx = {
    $executeRaw: jest.fn(async (...args: unknown[]) => {
      order.push((args[0] as TemplateStringsArray).join('?').includes('pg_advisory_xact_lock') ? 'lockTracking' : 'conflict');
      return 1;
    }),
    $queryRaw: jest.fn(async (..._sql: unknown[]) => { order.push('forUpdate'); return o.row ? [o.row] : []; }),
    wasteRequest: {
      findFirst: jest.fn(async (_args: unknown) => { order.push('ownDup'); return o.dup ?? null; }),
      updateMany: jest.fn(async (_args: { where: Record<string, unknown>; data: Record<string, unknown> }) => { order.push('update'); return { count: 1 }; }),
    },
    wasteEvent: { create: jest.fn(async (_args: { data: Record<string, unknown> }) => { order.push('event'); return { id: 'e1' }; }) },
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
  const svc = new WasteRequestsService(prisma as never, {} as never, {} as never, { snapshot: jest.fn().mockResolvedValue(SNAP) } as never, {} as never);
  const loadDetail = jest.spyOn(svc, 'loadDetail').mockResolvedValue({ id: 'r1' } as never);
  return { svc, tx, loadDetail, order };
}
function makeCancel(o: { row: unknown }) {
  const tx = {
    $queryRaw: jest.fn(async (..._sql: unknown[]) => (o.row ? [o.row] : [])),
    wasteRequest: { updateMany: jest.fn(async (_args: { where: Record<string, unknown>; data: Record<string, unknown> }) => ({ count: 1 })) },
    wasteEvent: { create: jest.fn(async (_args: { data: Record<string, unknown> }) => ({ id: 'e1' })) },
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
  const svc = new WasteRequestsService(prisma as never, {} as never, {} as never, { snapshot: jest.fn().mockResolvedValue(SNAP) } as never, {} as never);
  const loadDetail = jest.spyOn(svc, 'loadDetail').mockResolvedValue({ id: 'r1' } as never);
  return { svc, tx, loadDetail };
}

describe('WasteRequestsService.setTracking (spec 15.2)', () => {
  const open = { id: 'r1', method: 'MAIL_IN', status: 'OPEN', carrier: null, trackingCode: null, trackingNorm: null };
  it('TRACKING lock first, then own row FOR UPDATE, own-duplicate check, OPEN->IN_TRANSIT with inTransitAt and expiresAt null, conflict statement, TRACKING_SET', async () => {
    const { svc, tx, order } = makeTracking({ row: open });
    await svc.setTracking('u1', 'r1', { carrier: 'GHTK', trackingCode: ' s 123 abc ' });
    expect(order).toEqual(['lockTracking', 'forUpdate', 'ownDup', 'update', 'conflict', 'event']);
    const [lockStrings] = tx.$executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(lockStrings.join('?')).toContain('pg_advisory_xact_lock(731002, 0)');
    expect(tx.wasteRequest.findFirst).toHaveBeenCalledWith({ where: { userId: 'u1', id: { not: 'r1' }, trackingNorm: 'S123ABC', status: { in: ['OPEN', 'IN_TRANSIT', 'RECEIVED'] } }, select: { id: true } });
    const upd = tx.wasteRequest.updateMany.mock.calls[0]![0];
    expect(upd.where).toEqual({ id: 'r1', userId: 'u1', method: 'MAIL_IN', status: 'OPEN' });
    expect(upd.data).toMatchObject({ status: 'IN_TRANSIT', carrier: 'GHTK', trackingCode: 's 123 abc', trackingNorm: 'S123ABC', expiresAt: null, inTransitAt: expect.any(Date) });
    expect(tx.wasteEvent.create.mock.calls[0]![0].data).toMatchObject({ kind: 'TRACKING_SET', actorRole: 'CUSTOMER', actorUserId: 'u1', requestId: 'r1' });
  });
  it('IN_TRANSIT edit changes carrier and code only, TRACKING_EDITED; trackingConflict is never cleared', async () => {
    const { svc, tx } = makeTracking({ row: { ...open, status: 'IN_TRANSIT', carrier: 'GHTK', trackingCode: 'S123', trackingNorm: 'S123' } });
    await svc.setTracking('u1', 'r1', { carrier: 'GHN', trackingCode: 'S124' });
    const upd = tx.wasteRequest.updateMany.mock.calls[0]![0];
    expect(upd.where).toEqual({ id: 'r1', userId: 'u1', method: 'MAIL_IN', status: 'IN_TRANSIT' });
    expect(Object.keys(upd.data).sort()).toEqual(['carrier', 'trackingCode', 'trackingNorm']);
    expect(tx.wasteEvent.create.mock.calls[0]![0].data.kind).toBe('TRACKING_EDITED');
  });
  it('re-sending the same carrier and code on IN_TRANSIT is a no-op: no write, no event', async () => {
    const { svc, tx } = makeTracking({ row: { ...open, status: 'IN_TRANSIT', carrier: 'GHTK', trackingCode: 'S123', trackingNorm: 'S123' } });
    await svc.setTracking('u1', 'r1', { carrier: 'GHTK', trackingCode: 's123' });
    expect(tx.wasteRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.wasteEvent.create).not.toHaveBeenCalled();
  });
  it.each<[string, unknown, unknown, unknown]>([
    ['foreign or missing id', null, null, new NotFoundException('Không tìm thấy yêu cầu')],
    ['PICKUP', { ...open, method: 'PICKUP' }, null, new ConflictException('Yêu cầu này không dùng mã vận đơn')],
    ['DROP_OFF', { ...open, method: 'DROP_OFF' }, null, new ConflictException('Yêu cầu này không dùng mã vận đơn')],
    ['RECEIVED', { ...open, status: 'RECEIVED' }, null, new ConflictException('Yêu cầu này không còn nhập mã vận đơn được')],
    ['EXPIRED', { ...open, status: 'EXPIRED' }, null, new ConflictException('Yêu cầu này không còn nhập mã vận đơn được')],
    ['own duplicate', open, { id: 'r2' }, new ConflictException('Bạn đã dùng mã vận đơn này cho một yêu cầu khác')],
  ])('%s -> error, nothing written', async (_n, row, dup, err) => {
    const { svc, tx } = makeTracking({ row, dup });
    const call = svc.setTracking('u1', 'r1', { carrier: 'GHTK', trackingCode: 'S123' });
    await expect(call).rejects.toThrow(err as Error);
    await expect(call).rejects.toBeInstanceOf((err as Error).constructor);
    expect(tx.wasteRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.wasteEvent.create).not.toHaveBeenCalled();
  });
});

describe('WasteRequestsService.cancel (spec 15.2)', () => {
  it('OPEN unattached: FOR UPDATE then conditional updateMany with closedAt, one CUSTOMER event', async () => {
    const { svc, tx } = makeCancel({ row: { id: 'r1', status: 'OPEN', orderId: null, closeReason: null } });
    await svc.cancel('u1', 'r1');
    const upd = tx.wasteRequest.updateMany.mock.calls[0]![0];
    expect(upd.where).toEqual({ id: 'r1', userId: 'u1', status: 'OPEN', orderId: null });
    expect(upd.data).toEqual({ status: 'CANCELLED', closedAt: expect.any(Date) });
    expect(tx.wasteEvent.create.mock.calls[0]![0].data).toMatchObject({ kind: 'REQUEST_CANCELLED', actorRole: 'CUSTOMER', actorUserId: 'u1', requestId: 'r1' });
  });
  it('already cancelled by the customer (closeReason null): replay, no write, no event', async () => {
    const { svc, tx, loadDetail } = makeCancel({ row: { id: 'r1', status: 'CANCELLED', orderId: null, closeReason: null } });
    await svc.cancel('u1', 'r1');
    expect(tx.wasteRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.wasteEvent.create).not.toHaveBeenCalled();
    expect(loadDetail).toHaveBeenCalled();
  });
  it.each<[string, unknown, unknown]>([
    ['foreign or missing id', null, new NotFoundException('Không tìm thấy yêu cầu')],
    ['cancelled by the ship lock', { id: 'r1', status: 'CANCELLED', orderId: null, closeReason: 'SHIP_LOCKED' }, new ConflictException('Yêu cầu này không còn huỷ được')],
    ['cancelled with its order', { id: 'r1', status: 'CANCELLED', orderId: 'o1', closeReason: 'ORDER_CANCELLED' }, new ConflictException('Yêu cầu này không còn huỷ được')],
    ['attached PICKUP', { id: 'r1', status: 'OPEN', orderId: 'o1', closeReason: null }, new ConflictException('Yêu cầu này không còn huỷ được')],
    ['IN_TRANSIT', { id: 'r1', status: 'IN_TRANSIT', orderId: null, closeReason: null }, new ConflictException('Yêu cầu này không còn huỷ được')],
  ])('%s -> error, nothing written', async (_n, row, err) => {
    const { svc, tx } = makeCancel({ row });
    const call = svc.cancel('u1', 'r1');
    await expect(call).rejects.toThrow(err as Error);
    await expect(call).rejects.toBeInstanceOf((err as Error).constructor);
    expect(tx.wasteRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe('WasteRequestsService: HOME_PICKUP (shipper lấy rác tận nhà) đi đường riêng', () => {
  const detailRow = { id: 'r9', pointId: 'wh' };
  function makeHome() {
    const prisma = { wasteRequest: { findFirst: jest.fn().mockResolvedValue(detailRow), findMany: jest.fn() }, $transaction: jest.fn() };
    const access = { availablePointIds: jest.fn().mockResolvedValue(new Set(['wh'])) };
    const homePickup = {
      quote: jest.fn().mockResolvedValue({ shipFeeVnd: 25_000 }),
      create: jest.fn().mockResolvedValue('r9'),
      cancel: jest.fn().mockResolvedValue(undefined),
      isHomePickup: jest.fn().mockResolvedValue(true),
    };
    const svc = new WasteRequestsService(prisma as never, access as never, {} as never, {} as never, {} as never, homePickup as never);
    return { svc, prisma, homePickup };
  }
  const body = { method: 'HOME_PICKUP', lines: [{ itemId: 'carton', declaredQty: 10 }], consent: true, pickupAddressId: 'a1', declaredWeightGrams: 2000, usePointsForShipFee: true } as never;
  let spy: jest.SpyInstance;
  beforeEach(() => { spy = jest.spyOn(mapper, 'toRequestDetail').mockReturnValue({ id: 'r9' } as never); });
  afterEach(() => spy.mockRestore());

  it('create HOME_PICKUP giao cho dịch vụ thu gom tận nhà (một transaction riêng), không đi đường DROP_OFF/MAIL_IN, trả chi tiết phiếu', async () => {
    const { svc, prisma, homePickup } = makeHome();
    await expect(svc.create('u1', 'key-12345678', body)).resolves.toEqual({ id: 'r9' });
    expect(homePickup.create).toHaveBeenCalledWith('u1', 'key-12345678', body);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.wasteRequest.findFirst).toHaveBeenCalledWith({ where: { id: 'r9', userId: 'u1' }, include: WASTE_REQUEST_FULL_INCLUDE });
  });

  it('pickupQuote giao cho dịch vụ thu gom tận nhà', async () => {
    const { svc, homePickup } = makeHome();
    const q = { addressId: 'a1', declaredWeightGrams: 2000, lines: [{ itemId: 'carton', declaredQty: 10 }] };
    await expect(svc.pickupQuote('u1', q)).resolves.toEqual({ shipFeeVnd: 25_000 });
    expect(homePickup.quote).toHaveBeenCalledWith('u1', q);
  });

  it('thiếu dịch vụ thu gom tận nhà (module chưa nối): 503, không rơi sang đường khác', async () => {
    const prisma = { wasteRequest: {}, $transaction: jest.fn() };
    const svc = new WasteRequestsService(prisma as never, {} as never, {} as never, {} as never, {} as never);
    await expect(svc.create('u1', 'key-12345678', body)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(svc.pickupQuote('u1', { addressId: 'a1', declaredWeightGrams: 2000, lines: [] })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('cancel phiếu HOME_PICKUP: hoàn điểm + huỷ vận đơn do dịch vụ riêng làm, không chạy câu huỷ thường', async () => {
    const { svc, prisma, homePickup } = makeHome();
    await expect(svc.cancel('u1', 'r9')).resolves.toEqual({ id: 'r9' });
    expect(homePickup.isHomePickup).toHaveBeenCalledWith('u1', 'r9');
    expect(homePickup.cancel).toHaveBeenCalledWith('u1', 'r9');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('cancel phiếu khác HOME_PICKUP vẫn đi đường cũ (không gọi dịch vụ thu gom tận nhà)', async () => {
    const { svc, prisma, homePickup } = makeHome();
    homePickup.isHomePickup.mockResolvedValue(false);
    prisma.$transaction.mockRejectedValue(new NotFoundException('x'));
    await expect(svc.cancel('u1', 'r1')).rejects.toBeInstanceOf(NotFoundException);
    expect(homePickup.cancel).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('edit phiếu HOME_PICKUP: không sửa được (địa chỉ, cân nặng, phí đã khoá trên vận đơn)', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'r9', method: 'HOME_PICKUP', status: 'OPEN', orderId: null, trackingCode: null, pointId: 'wh', capDayKey: 'd', capMonthKey: 'm' }]),
      $executeRaw: jest.fn(),
      wasteRequest: { updateMany: jest.fn() },
    };
    const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
    const svc = new WasteRequestsService(prisma as never, {} as never, {} as never, { snapshot: jest.fn().mockResolvedValue({ ...SNAP }) } as never, {} as never);
    await expect(svc.edit('u1', 'r9', { lines: [{ itemId: 'carton', declaredQty: 5 }] } as never)).rejects.toThrow(new ConflictException('Yêu cầu này không còn sửa được'));
    expect(tx.wasteRequest.updateMany).not.toHaveBeenCalled();
  });
});
