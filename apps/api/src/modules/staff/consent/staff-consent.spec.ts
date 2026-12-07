import 'reflect-metadata';
import { ForbiddenException, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { ATTENDANCE_LOCATION_CONSENT_KEY } from '../../system-config/attendance-location-consent';
import { AttendanceController } from '../attendance/attendance.controller';
import { AttendanceService } from '../attendance/attendance.service';
import { PayrollService } from '../payroll/payroll.service';
import { ConfigService } from '@nestjs/config';
import { LocationConsentGuard } from './location-consent.guard';
import { LOCATION_CONSENT_TEXT, LOCATION_CONSENT_VERSION } from './location-consent.text';
import { StaffConsentController } from './staff-consent.controller';
import { StaffConsentService } from './staff-consent.service';

@Injectable()
class FakeAuth implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string>; user?: unknown }>();
    req.user = { sub: req.headers['x-user'], role: 'STAFF' };
    return true;
  }
}

describe('đồng ý định vị trước khi chấm công (TB-24)', () => {
  let app: INestApplication;
  let base: string;
  let flag: unknown;
  const rows = new Map<string, { acceptedAt: Date; source: string }>();
  const key = (w: { userId: string; kind: string; textVersion: string }) => `${w.userId}|${w.kind}|${w.textVersion}`;
  const prisma = {
    staffConsent: {
      findUnique: jest.fn(async ({ where }: { where: { userId_kind_textVersion: { userId: string; kind: string; textVersion: string } } }) => {
        const r = rows.get(key(where.userId_kind_textVersion));
        return r ? { id: 'c1', ...r } : null;
      }),
      upsert: jest.fn(async ({ where, create }: { where: { userId_kind_textVersion: { userId: string; kind: string; textVersion: string } }; create: { source: string } }) => {
        const k = key(where.userId_kind_textVersion);
        if (!rows.has(k)) rows.set(k, { acceptedAt: new Date('2026-12-05T01:00:00Z'), source: create.source });
        return {};
      }),
    },
  };
  const attendance = { rawCoordsAllowed: jest.fn().mockResolvedValue(true), shiftOwner: jest.fn().mockResolvedValue({ workDate: new Date('2026-12-05T00:00:00Z') }), checkin: jest.fn() };
  const payroll = { writeInMonth: jest.fn().mockResolvedValue({ sessionId: 's1', isLate: false }) };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [StaffConsentController, AttendanceController],
      providers: [
        { provide: APP_GUARD, useClass: FakeAuth },
        StaffConsentService,
        LocationConsentGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: SystemConfigService, useValue: { get: jest.fn(async (k: string, d: unknown) => (k === ATTENDANCE_LOCATION_CONSENT_KEY ? flag : d)) } },
        { provide: AttendanceService, useValue: attendance },
        { provide: PayrollService, useValue: payroll },
        { provide: ConfigService, useValue: { get: () => 'secret' } },
      ],
    }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  afterAll(async () => app?.close());
  beforeEach(() => {
    flag = undefined;
    rows.clear();
    jest.clearAllMocks();
  });

  const json = async (res: Response) => (await res.json()) as Record<string, unknown>;
  const call = (method: string, path: string, user: string, body?: unknown) =>
    fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-user': user }, body: body === undefined ? undefined : JSON.stringify(body) });
  const CHECKIN = { shiftId: 'sh1', lat: 10.7, lng: 106.7 };

  it('cờ TẮT/thiếu (mặc định): checkin không bị chặn và không đọc bảng đồng ý', async () => {
    for (const v of [undefined, false, 'true', 1]) {
      flag = v;
      const res = await call('POST', '/staff/attendance/checkin', 'u1', CHECKIN);
      expect(res.status).not.toBe(403);
    }
    expect(prisma.staffConsent.findUnique).not.toHaveBeenCalled();
  });

  it('cờ BẬT, chưa đồng ý: checkin 403 staff_consent_required, không giải mã vị trí, không tạo phiên', async () => {
    flag = true;
    const res = await call('POST', '/staff/attendance/checkin', 'u1', CHECKIN);
    expect(res.status).toBe(403);
    expect((await json(res)).code).toBe('staff_consent_required');
    expect(attendance.shiftOwner).not.toHaveBeenCalled();
    expect(payroll.writeInMonth).not.toHaveBeenCalled();
  });

  it('POST đồng ý xong thì checkin qua; đồng ý của người khác không tính', async () => {
    flag = true;
    const acc = await call('POST', '/staff/consent/location', 'u1', { textVersion: LOCATION_CONSENT_VERSION });
    expect(acc.status).toBe(201);
    expect(await json(acc)).toMatchObject({ required: true, accepted: true, textVersion: LOCATION_CONSENT_VERSION });
    expect((await call('POST', '/staff/attendance/checkin', 'u1', CHECKIN)).status).toBe(201);
    expect((await call('POST', '/staff/attendance/checkin', 'u2', CHECKIN)).status).toBe(403);
  });

  it('đổi phiên bản chữ: đồng ý cũ không còn tính, POST với phiên bản cũ bị 409 staff_consent_text_changed, không ghi', async () => {
    flag = true;
    rows.set(key({ userId: 'u1', kind: 'LOCATION', textVersion: 'v0' }), { acceptedAt: new Date(), source: 'miniapp' });
    expect((await call('POST', '/staff/attendance/checkin', 'u1', CHECKIN)).status).toBe(403);
    const stale = await call('POST', '/staff/consent/location', 'u1', { textVersion: 'v0' });
    expect(stale.status).toBe(409);
    expect((await json(stale)).code).toBe('staff_consent_text_changed');
    expect(prisma.staffConsent.upsert).not.toHaveBeenCalled();
  });

  it('GET trả trạng thái của chính mình kèm chữ hiện hành; POST lặp không đổi mốc đồng ý đầu tiên', async () => {
    const before = await json(await call('GET', '/staff/consent/location', 'u1'));
    expect(before).toMatchObject({ required: false, accepted: false, acceptedAt: null, textVersion: LOCATION_CONSENT_VERSION, text: LOCATION_CONSENT_TEXT });
    const a = await json(await call('POST', '/staff/consent/location', 'u1', { textVersion: LOCATION_CONSENT_VERSION, source: 'web' }));
    const b = await json(await call('POST', '/staff/consent/location', 'u1', { textVersion: LOCATION_CONSENT_VERSION }));
    expect(b.acceptedAt).toBe(a.acceptedAt);
    expect(rows.get(key({ userId: 'u1', kind: 'LOCATION', textVersion: LOCATION_CONSENT_VERSION }))!.source).toBe('web');
  });

  it('nguồn lạ bị từ chối (400), không ghi', async () => {
    const res = await call('POST', '/staff/consent/location', 'u1', { textVersion: LOCATION_CONSENT_VERSION, source: 'hacker' });
    expect(res.status).toBe(400);
    expect(prisma.staffConsent.upsert).not.toHaveBeenCalled();
  });

  it('guard: không có user trong request thì 403 khi cờ bật', async () => {
    flag = true;
    const svc = new StaffConsentService(prisma as never, { get: async () => true } as never);
    const guard = new LocationConsentGuard(svc);
    const ctx = { switchToHttp: () => ({ getRequest: () => ({}) }) } as unknown as ExecutionContext;
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
