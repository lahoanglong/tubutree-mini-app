import { Logger, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { bodyParserErrorHandler, createBodyParsers, requestInputGuard } from '../../common/body-limits';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { STAFF_PERMISSIONS } from '../../common/staff-permissions';
import { createValidationPipe } from '../../common/validation-pipe';
import { SessionStateService } from '../auth/session-state.service';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { SEARCH_FILE_MAX_CHARS } from './dto/search-stats.dto';
import { SearchStatsController } from './search-stats.controller';
import { SearchStatsService } from './search-stats.service';

const SECRET = 'search-stats-controller-test-secret-0123456789';
const PERIOD = 'from=2026-11-24&to=2026-12-20';
const BODY = { from: '2026-11-24', to: '2026-12-20', files: [{ name: 'Trang.csv', text: 'Top pages,Clicks' }] };
/** Nhân viên giữ mọi quyền vẫn không được vào. */
const USERS: Record<string, { role: string; isBlocked: boolean; staffPermissions?: string[] }> = {
  admin: { role: 'ADMIN', isBlocked: false },
  staff: { role: 'STAFF', isBlocked: false, staffPermissions: [...STAFF_PERMISSIONS] },
  customer: { role: 'CUSTOMER', isBlocked: false },
};

describe('/admin/search-stats: quyền và giới hạn tệp (HTTP thật)', () => {
  let app: INestApplication;
  let base: string;
  let jwt: JwtService;
  const service = { overview: jest.fn(async () => ({})), exportCsv: jest.fn(async () => 'x'), importCsv: jest.fn(async () => ({ imported: [] })), remove: jest.fn(async () => ({ removed: 1 })) };

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mod = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: SECRET, signOptions: { expiresIn: '15m' } })],
      controllers: [SearchStatsController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: SearchStatsService, useValue: service },
        { provide: ConfigService, useValue: { get: () => SECRET } },
        { provide: SessionStateService, useValue: { get: async (id: string) => USERS[id] } },
      ],
    }).compile();
    app = mod.createNestApplication({ bodyParser: false, logger: false });
    app.use(...createBodyParsers(SECRET, 30), bodyParserErrorHandler, requestInputGuard);
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}/api/admin/search-stats`;
    jwt = mod.get(JwtService);
  });
  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });
  beforeEach(() => jest.clearAllMocks());

  const call = (method: string, path: string, who: string | null, body?: unknown) =>
    fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(who && { authorization: `Bearer ${jwt.sign({ sub: who, role: USERS[who]!.role })}` }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });

  const ROUTES: [string, string, unknown][] = [
    ['GET', '', undefined],
    ['GET', `/export.csv?${PERIOD}&kind=PAGE`, undefined],
    ['POST', '/import', BODY],
    ['DELETE', `?${PERIOD}`, undefined],
  ];

  it.each(ROUTES)('%s %s: STAFF và khách hàng 403, chưa đăng nhập 401, ADMIN qua', async (method, path, body) => {
    expect((await call(method, path, 'staff', body)).status).toBe(403);
    expect((await call(method, path, 'customer', body)).status).toBe(403);
    expect((await call(method, path, null, body)).status).toBe(401);
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
    expect((await call(method, path, 'admin', body)).ok).toBe(true);
  });

  it('nhập ghi đúng người nhập', async () => {
    await call('POST', '/import', 'admin', BODY);
    expect(service.importCsv).toHaveBeenCalledWith(expect.objectContaining({ from: BODY.from, to: BODY.to }), [BODY.files[0]], 'admin');
  });

  it('tệp đúng trần đi qua cả tầng thân, quá 1 ký tự thì 400', async () => {
    const withText = (n: number) => ({ ...BODY, files: [{ name: 'a.csv', text: 'ữ'.repeat(n) }] });
    expect((await call('POST', '/import', 'admin', withText(SEARCH_FILE_MAX_CHARS))).status).toBe(201);
    expect((await call('POST', '/import', 'admin', withText(SEARCH_FILE_MAX_CHARS + 1))).status).toBe(400);
  });

  it.each([
    ['không có tệp', { ...BODY, files: [] }],
    ['ba tệp', { ...BODY, files: [BODY.files[0], BODY.files[0], BODY.files[0]] }],
    ['ngày không có thật', { ...BODY, to: '2026-02-30' }],
    ['ngày kèm giờ', { ...BODY, to: '2026-12-20T00:00:00Z' }],
  ])('%s: 400', async (_n, body) => {
    expect((await call('POST', '/import', 'admin', body)).status).toBe(400);
    expect(service.importCsv).not.toHaveBeenCalled();
  });
});
