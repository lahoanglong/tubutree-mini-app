import 'reflect-metadata';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { RolesGuard } from '../../common/guards/roles.guard';
import { createValidationPipe } from '../../common/validation-pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { RestockGuestWaitersController } from './restock-guest.controller';
import { RestockGuestService } from './restock-guest.service';
import { RestockPlannerController } from './restock-planner.controller';
import { RestockPlannerService } from './restock-planner.service';

const PHONE = '0912345678';

const ROUTES = [
  ['GET', 'guest-ready'],
  ['GET', 'guest-waiters?variationId=v1'],
  ['POST', 'guest-waiters/w1/phone'],
  ['POST', 'guest-waiters/w1/contacted'],
  ['DELETE', 'guest-waiters/w1/contacted'],
] as const;

describe('kho hoặc CSKH gọi khách để lại số (HTTP thật, RolesGuard thật)', () => {
  let app: INestApplication;
  let base: string;
  const guest = { waiters: jest.fn(), ready: jest.fn(), revealPhone: jest.fn(), markContacted: jest.fn(), undoContacted: jest.fn() };
  const planner = { inputs: jest.fn() };

  beforeAll(async () => {
    const asUser = {
      canActivate(ctx: ExecutionContext) {
        const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string>; user?: unknown }>();
        const [role, perm] = (req.headers['x-as'] ?? '').split(':');
        req.user = { sub: 'nv-1', role, staffPermissions: perm ? [perm] : [] };
        return true;
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [RestockGuestWaitersController, RestockPlannerController],
      providers: [
        { provide: RestockGuestService, useValue: guest },
        { provide: RestockPlannerService, useValue: planner },
        { provide: PrismaService, useValue: { adminExportLog: { create: async () => ({}) } } },
        { provide: APP_GUARD, useValue: asUser },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}/admin/restock-planner`;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    guest.waiters.mockResolvedValue({ variationId: 'v1', total: 0, items: [], nextCursor: null });
    guest.ready.mockResolvedValue({ rows: [] });
    guest.revealPhone.mockResolvedValue({ phone: PHONE });
    guest.markContacted.mockResolvedValue({ contactedBy: 'me' });
    guest.undoContacted.mockResolvedValue({ ok: true });
    planner.inputs.mockResolvedValue([]);
  });
  afterAll(async () => {
    await app?.close();
  });

  const call = (method: string, path: string, as: string) => fetch(`${base}/${path}`, { method, headers: { 'x-as': as } });

  it.each(['', 'export'])('phần còn lại của Kế hoạch nhập hàng "%s": CSKH vẫn 403, KHO vẫn vào được', async (path) => {
    for (const as of ['STAFF:CSKH', 'STAFF:MARKETING', 'STAFF:KE_TOAN', 'STAFF']) expect(`${as} ${(await call('GET', path, as)).status}`).toBe(`${as} 403`);
    expect(planner.inputs).not.toHaveBeenCalled();
    expect((await call('GET', path, 'STAFF:KHO')).status).toBe(200);
  });

  it.each(ROUTES)('%s %s: ADMIN, KHO và CSKH vào được, vai khác 403 và không tới dịch vụ', async (method, path) => {
    for (const as of ['STAFF:MARKETING', 'STAFF:KE_TOAN', 'STAFF', 'CTV', 'DEALER', 'CUSTOMER']) {
      const res = await call(method, path, as);
      expect(`${as} ${res.status}`).toBe(`${as} 403`);
      expect(await res.text()).not.toContain(PHONE);
    }
    for (const fn of Object.values(guest)) expect(fn).not.toHaveBeenCalled();
    for (const as of ['ADMIN', 'STAFF:KHO', 'STAFF:CSKH']) {
      const res = await call(method, path, as);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
  });

  it('người ghi nhật ký lấy từ phiên, không từ thân yêu cầu', async () => {
    const res = await fetch(`${base}/guest-waiters/w1/phone`, {
      method: 'POST',
      headers: { 'x-as': 'STAFF:KHO', 'content-type': 'application/json' },
      body: JSON.stringify({ actorId: 'nguoi-khac' }),
    });
    expect(await res.json()).toEqual({ phone: PHONE });
    expect(guest.revealPhone).toHaveBeenCalledWith('nv-1', 'w1');
  });

  it('mã dòng sai khuôn: 400', async () => {
    expect((await call('POST', 'guest-waiters/a%20b/phone', 'ADMIN')).status).toBe(400);
    expect(guest.revealPhone).not.toHaveBeenCalled();
  });

  it('xem số chịu cùng trần tra cứu khách của nhân viên (30 lượt mỗi phút)', () => {
    const handler = RestockGuestWaitersController.prototype.phone;
    expect(Reflect.getMetadata('tubu:staff-lookup-throttle', handler)).toBe(true);
    expect(Reflect.getMetadata('THROTTLER:LIMITstaffLookup', handler)).toBe(30);
  });
});
