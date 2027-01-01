import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NotFoundException, RequestMethod, StreamableFile, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import {
  AdminController,
  ConfirmOrderPaymentDto,
  CreateCouponDto,
  ImportDealerPricesDto,
  ImportSoldExternalDto,
  DealerAppsQuery,
  DealerPriceHistoryQuery,
  ExportOrdersQuery,
  GomdonMarkHandledDto,
  GomdonRetryDto,
  ListOrdersQuery,
  ResolvePancakeAttentionDto,
  ReviewMerchantProductDto,
  SetUserRoleDto,
  UnlinkMerchantProductDto,
} from './admin.controller';
import { ReturnRequestsQuery, ReturnsAdminController } from '../orders/returns-admin.controller';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';

const VIEWER = { sub: 'admin-1', role: 'ADMIN' as const };

const asBodyDto = (metatype: new () => object, value: Record<string, unknown>) =>
  new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }).transform(value, {
    type: 'body',
    metatype,
    data: undefined,
  });

// Kiểm chứng 2 finding tồn đọng từ Phase 1 (đã sửa ở admin.controller.ts):
// 1) perUserLimit: @Min(0) — 0 vẫn hợp lệ (= không giới hạn, nhất quán coupons.service.ts).
// 2) value: @MaxIfPercent(100) — chặn admin nhập PERCENT > 100% nhưng KHÔNG áp cho AMOUNT.
describe('CreateCouponDto validation (Phase 1 findings)', () => {
  const base = {
    code: 'SALE10',
    type: 'PERCENT',
    value: 10,
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2026-12-31T00:00:00.000Z',
    scope: 'PUBLIC',
  };

  function makeDto(overrides: Record<string, unknown>) {
    return plainToInstance(CreateCouponDto, { ...base, ...overrides });
  }

  it('perUserLimit âm → lỗi validate (chặn số vô nghĩa)', async () => {
    const errors = await validate(makeDto({ perUserLimit: -1 }));
    expect(errors.some((e) => e.property === 'perUserLimit')).toBe(true);
  });

  it('perUserLimit = 0 → HỢP LỆ (0 = không giới hạn, nhất quán với coupons.service.ts)', async () => {
    const errors = await validate(makeDto({ perUserLimit: 0 }));
    expect(errors.some((e) => e.property === 'perUserLimit')).toBe(false);
  });

  it('D2-03: scope CLAIM (mã ẩn) + newCustomerOnly → hợp lệ, không cần scopeMeta; newCustomerOnly phải là boolean', async () => {
    expect(await validate(makeDto({ scope: 'CLAIM', newCustomerOnly: true }))).toHaveLength(0);
    const errors = await validate(makeDto({ newCustomerOnly: 'yes' }));
    expect(errors.some((e) => e.property === 'newCustomerOnly')).toBe(true);
  });

  it('perUserLimit không truyền → hợp lệ (optional)', async () => {
    const errors = await validate(makeDto({}));
    expect(errors.some((e) => e.property === 'perUserLimit')).toBe(false);
  });

  it('type=PERCENT, value=500 → lỗi validate (chặn % vô lý)', async () => {
    const errors = await validate(makeDto({ type: 'PERCENT', value: 500 }));
    expect(errors.some((e) => e.property === 'value')).toBe(true);
  });

  it('type=PERCENT, value=150 → lời báo là câu tiếng Việt cho admin, không lộ tên trường kỹ thuật', async () => {
    const errors = await validate(makeDto({ type: 'PERCENT', value: 150 }));
    const messages = errors.filter((e) => e.property === 'value').flatMap((e) => Object.values(e.constraints ?? {}));
    expect(messages).toEqual(['Mã giảm theo % chỉ được giảm tối đa 100%.']);
  });

  it('type=PERCENT, value=100 → hợp lệ (biên trên cho phép)', async () => {
    const errors = await validate(makeDto({ type: 'PERCENT', value: 100 }));
    expect(errors.some((e) => e.property === 'value')).toBe(false);
  });

  it('type=AMOUNT, value=500 → hợp lệ (không giới hạn trên cho AMOUNT)', async () => {
    const errors = await validate(makeDto({ type: 'AMOUNT', value: 500 }));
    expect(errors.some((e) => e.property === 'value')).toBe(false);
  });

  it('value âm → lỗi validate (cả PERCENT lẫn AMOUNT)', async () => {
    const errors = await validate(makeDto({ type: 'AMOUNT', value: -5 }));
    expect(errors.some((e) => e.property === 'value')).toBe(true);
  });
});

// Bug 2 (audit round): code chỉ @IsString() thiếu @IsNotEmpty()/@MaxLength(); startAt/endAt chỉ
// @IsString() thay vì @IsDateString() — ngày sai định dạng lọt qua validation, new Date() ra
// Invalid Date, Prisma serialize RangeError khi ghi → lọt qua PrismaExceptionFilter (chỉ bắt
// PrismaClientKnownRequestError) → 500 trần thay vì 400 rõ ràng cho admin.
describe('CreateCouponDto — code/startAt/endAt validation (Bug 2)', () => {
  const base = {
    code: 'SALE10',
    type: 'PERCENT',
    value: 10,
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2026-12-31T00:00:00.000Z',
    scope: 'PUBLIC',
  };

  function makeDto(overrides: Record<string, unknown>) {
    return plainToInstance(CreateCouponDto, { ...base, ...overrides });
  }

  it('code rỗng → lỗi validate', async () => {
    const errors = await validate(makeDto({ code: '' }));
    expect(errors.some((e) => e.property === 'code')).toBe(true);
  });

  it('code quá dài (>64 ký tự) → lỗi validate', async () => {
    const errors = await validate(makeDto({ code: 'A'.repeat(65) }));
    expect(errors.some((e) => e.property === 'code')).toBe(true);
  });

  it('code hợp lệ → PASS', async () => {
    const errors = await validate(makeDto({ code: 'SALE10' }));
    expect(errors.some((e) => e.property === 'code')).toBe(false);
  });

  it('startAt sai định dạng ngày (vd chuỗi bất kỳ) → lỗi validate thay vì lọt qua tới Prisma', async () => {
    const errors = await validate(makeDto({ startAt: 'khong-phai-ngay' }));
    expect(errors.some((e) => e.property === 'startAt')).toBe(true);
  });

  it('endAt sai định dạng ngày → lỗi validate', async () => {
    const errors = await validate(makeDto({ endAt: 'không phải ngày' }));
    expect(errors.some((e) => e.property === 'endAt')).toBe(true);
  });

  it('startAt/endAt là ISO date string hợp lệ → PASS', async () => {
    const errors = await validate(makeDto({}));
    expect(errors.some((e) => e.property === 'startAt' || e.property === 'endAt')).toBe(false);
  });
});

describe('CreateCouponDto — chuẩn hoá mã + chặn số vô lý (ADMINOPS-7/8)', () => {
  const base = {
    code: 'SALE10',
    type: 'AMOUNT',
    value: 10000,
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2026-12-31T00:00:00.000Z',
    scope: 'PUBLIC',
  };
  const run = (over: Record<string, unknown>) => asBodyDto(CreateCouponDto, { ...base, ...over });

  it('tên hiển thị quá 60 ký tự hoặc listed không phải boolean → 400', async () => {
    await expect(run({ title: 'x'.repeat(61) })).rejects.toBeDefined();
    await expect(run({ listed: 'yes' })).rejects.toBeDefined();
    const ok = (await run({ title: 'x'.repeat(60), listed: true })) as CreateCouponDto;
    expect(ok.title).toHaveLength(60);
  });

  it('mã chữ thường + khoảng trắng hai đầu → tự chuẩn hoá HOA, bỏ khoảng trắng', async () => {
    const dto = (await run({ code: '  summer10 ' })) as CreateCouponDto;
    expect(dto.code).toBe('SUMMER10');
  });

  it('mã có khoảng trắng ở giữa / ký tự lạ → 400 tiếng Việt', async () => {
    await expect(run({ code: 'sale 50' })).rejects.toMatchObject({ response: { message: expect.arrayContaining([expect.stringContaining('Mã chỉ gồm')]) } });
    await expect(run({ code: 'GIẢM50' })).rejects.toBeDefined();
  });

  it('minOrder/maxDiscount âm, usageLimit âm hoặc 0 → 400', async () => {
    await expect(run({ minOrder: -5 })).rejects.toBeDefined();
    await expect(run({ maxDiscount: -100 })).rejects.toBeDefined();
    await expect(run({ usageLimit: -1 })).rejects.toBeDefined();
    await expect(run({ usageLimit: 0 })).rejects.toBeDefined();
  });

  it('AMOUNT 999.999.999đ → 400 (vượt trần 5.000.000đ)', async () => {
    await expect(run({ value: 999_999_999 })).rejects.toBeDefined();
    await expect(run({ value: 5_000_000 })).resolves.toBeDefined();
  });
});

// Việc 9 (audit round 2): CreateCouponDto thiếu scopeMeta cho scope TIER/USER_GROUP → coupon tạo
// ra fail-closed ở MỌI user trong isCouponEligible (coupon-scope.ts), không lỗi khi tạo — bug
// chức năng im lặng. RequiredScopeMeta() bắt buộc đúng field theo scope.
describe('CreateCouponDto.scopeMeta validation (Việc 9)', () => {
  const base = {
    code: 'SALE10',
    type: 'PERCENT',
    value: 10,
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2026-12-31T00:00:00.000Z',
  };

  function makeDto(overrides: Record<string, unknown>) {
    return plainToInstance(CreateCouponDto, { ...base, ...overrides });
  }

  it('scope=PUBLIC, không truyền scopeMeta → hợp lệ (không bắt buộc)', async () => {
    const errors = await validate(makeDto({ scope: 'PUBLIC' }));
    expect(errors.some((e) => e.property === 'scopeMeta')).toBe(false);
  });

  it('scope=TIER, thiếu scopeMeta hoàn toàn → lỗi validate (tránh coupon fail-closed im lặng)', async () => {
    const errors = await validate(makeDto({ scope: 'TIER' }));
    expect(errors.some((e) => e.property === 'scopeMeta')).toBe(true);
  });

  it('scope=TIER, scopeMeta.tierId rỗng → lỗi validate', async () => {
    const errors = await validate(makeDto({ scope: 'TIER', scopeMeta: { tierId: '   ' } }));
    expect(errors.some((e) => e.property === 'scopeMeta')).toBe(true);
  });

  it('scope=TIER, scopeMeta.tierId hợp lệ → PASS', async () => {
    const errors = await validate(makeDto({ scope: 'TIER', scopeMeta: { tierId: 'GOLD' } }));
    expect(errors.some((e) => e.property === 'scopeMeta')).toBe(false);
  });

  it('scope=USER_GROUP, thiếu scopeMeta hoàn toàn → lỗi validate', async () => {
    const errors = await validate(makeDto({ scope: 'USER_GROUP' }));
    expect(errors.some((e) => e.property === 'scopeMeta')).toBe(true);
  });

  it('scope=USER_GROUP, scopeMeta.userId rỗng → lỗi validate', async () => {
    const errors = await validate(makeDto({ scope: 'USER_GROUP', scopeMeta: { userId: '' } }));
    expect(errors.some((e) => e.property === 'scopeMeta')).toBe(true);
  });

  it('scope=USER_GROUP, scopeMeta.userId hợp lệ → PASS', async () => {
    const errors = await validate(makeDto({ scope: 'USER_GROUP', scopeMeta: { userId: 'u1' } }));
    expect(errors.some((e) => e.property === 'scopeMeta')).toBe(false);
  });

  it('scope=USER_GROUP nhưng gửi nhầm scopeMeta.tierId (thiếu userId) → lỗi validate', async () => {
    const errors = await validate(makeDto({ scope: 'USER_GROUP', scopeMeta: { tierId: 'GOLD' } }));
    expect(errors.some((e) => e.property === 'scopeMeta')).toBe(true);
  });
});

// ── Query có lọc + endpoint thu gom Gomdon ──

/** Đúng cấu hình ValidationPipe toàn cục ở main.ts. */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const asQuery = (metatype: new () => object, value: Record<string, unknown>) =>
  pipe.transform(value, { type: 'query', metatype, data: undefined });
const asBody = (metatype: new () => object, value: Record<string, unknown>) =>
  pipe.transform(value, { type: 'body', metatype, data: undefined });

/**
 * Trước đây controller nhận `@Query() q: PaginationQuery` + `@Query('status')` riêng. Với
 * forbidNonWhitelisted, cả object query bị kiểm theo PaginationQuery → `?status=` / `?search=` luôn
 * 400 "property status should not exist": lọc trạng thái + tìm đơn, lọc hồ sơ đại lý (mặc định PENDING),
 * lọc đổi/trả (mặc định REQUESTED) trên web admin đều hỏng.
 */
describe('Query DTO lọc danh sách admin — qua ValidationPipe thật (forbidNonWhitelisted)', () => {
  it('ListOrdersQuery nhận status + search + recycling + page', async () => {
    const q = (await asQuery(ListOrdersQuery, {
      page: '2',
      status: 'CONFIRMED',
      search: 'TB-1',
      recycling: 'attention',
    })) as ListOrdersQuery;
    expect(q).toEqual(expect.objectContaining({ page: 2, limit: 20, status: 'CONFIRMED', search: 'TB-1', recycling: 'attention' }));
  });

  it('ListOrdersQuery từ chối recycling/status lạ', async () => {
    await expect(asQuery(ListOrdersQuery, { recycling: 'bogus' })).rejects.toThrow();
    await expect(asQuery(ListOrdersQuery, { status: 'SHIPPED' })).rejects.toThrow();
  });

  it('DealerAppsQuery / ReturnRequestsQuery nhận status hợp lệ, chặn giá trị lạ (không để Prisma ném 500)', async () => {
    const d = (await asQuery(DealerAppsQuery, { status: 'PENDING', limit: '100' })) as DealerAppsQuery;
    expect(d).toEqual(expect.objectContaining({ status: 'PENDING', limit: 100 }));
    const r = (await asQuery(ReturnRequestsQuery, { status: 'REQUESTED' })) as ReturnRequestsQuery;
    expect(r.status).toBe('REQUESTED');
    expect(((await asQuery(ReturnRequestsQuery, { status: 'TO_RECEIVE' })) as ReturnRequestsQuery).status).toBe('TO_RECEIVE');
    await expect(asQuery(DealerAppsQuery, { status: 'pending' })).rejects.toThrow();
    await expect(asQuery(ReturnRequestsQuery, { status: 'PENDING' })).rejects.toThrow();
  });

  it('DealerAppsQuery / ReturnRequestsQuery nhận order=asc|desc (hàng chờ duyệt xem cũ nhất trước), chặn giá trị lạ', async () => {
    const d = (await asQuery(DealerAppsQuery, { status: 'PENDING', order: 'asc' })) as DealerAppsQuery;
    expect(d).toEqual(expect.objectContaining({ status: 'PENDING', order: 'asc' }));
    const r = (await asQuery(ReturnRequestsQuery, { status: 'REQUESTED', order: 'desc' })) as ReturnRequestsQuery;
    expect(r.order).toBe('desc');
    expect(((await asQuery(ReturnRequestsQuery, {})) as ReturnRequestsQuery).order).toBeUndefined();
    for (const bad of ['ASC', 'random', 'createdAt']) {
      await expect(asQuery(DealerAppsQuery, { order: bad })).rejects.toThrow();
      await expect(asQuery(ReturnRequestsQuery, { order: bad })).rejects.toThrow();
    }
  });

  it('route ảnh hồ sơ đại lý: byte + nosniff; URL → JSON; tên trường lạ → 404', async () => {
    const admin = {
      dealerApplicationImage: jest
        .fn()
        .mockResolvedValueOnce({ kind: 'data', mime: 'image/png', data: Buffer.from('x') })
        .mockResolvedValueOnce({ kind: 'url', url: 'https://res.cloudinary.com/a.jpg' }),
    };
    const ctrl = new AdminController(admin as never, {} as never);
    const res = { set: jest.fn() };
    const file = await ctrl.dealerAppImage('a1', 'cccdFront', res as never);
    expect(res.set).toHaveBeenCalledWith(expect.objectContaining({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }));
    expect(file).toBeInstanceOf(StreamableFile);
    expect(await ctrl.dealerAppImage('a1', 'cccdBack', res as never)).toEqual({ url: 'https://res.cloudinary.com/a.jpg' });
    await expect(ctrl.dealerAppImage('a1', 'constructor', res as never)).rejects.toThrow(NotFoundException);
    expect(Reflect.getMetadata('roles', AdminController)).toEqual(['ADMIN']);
  });

  it('controller chuyển order xuống AdminService (thiếu → undefined, service mặc định desc)', async () => {
    const admin = {
      listDealerApplications: jest.fn().mockResolvedValue({ data: [], meta: {} }),
    };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.dealerApps(Object.assign(new DealerAppsQuery(), { page: 1, limit: 20, status: 'PENDING' as const, order: 'asc' as const }));
    expect(admin.listDealerApplications).toHaveBeenCalledWith('PENDING', 1, 20, 'asc');
    const returns = { listForAdmin: jest.fn().mockResolvedValue({ data: [], meta: {} }) };
    await new ReturnsAdminController(returns as never).list(Object.assign(new ReturnRequestsQuery(), { page: 2, limit: 10 }));
    expect(returns.listForAdmin).toHaveBeenCalledWith(undefined, 2, 10, undefined, undefined);
  });

  it('xuất CSV đơn: người xuất không phải quản trị viên thì che SĐT (D1-05)', async () => {
    async function* empty(): AsyncGenerator<string> {}
    const admin = { orderCsv: jest.fn().mockImplementation(async () => empty()) };
    const ctrl = new AdminController(admin as never, {} as never);
    const res = { setHeader: jest.fn(), write: jest.fn(() => true), end: jest.fn(), on: jest.fn() };
    await ctrl.exportOrders({} as never, 'STAFF', res as never);
    expect(admin.orderCsv).toHaveBeenLastCalledWith({}, { maskPhones: true });
    await ctrl.exportOrders({} as never, 'ADMIN', res as never);
    expect(admin.orderCsv).toHaveBeenLastCalledWith({}, { maskPhones: false });
  });

  it('xuất CSV đơn và người dùng ghi nhật ký xuất: người xuất, route, bộ lọc, số dòng (L1-07)', async () => {
    async function* rows(): AsyncGenerator<string> {
      yield 'a\r\n';
      yield '1\r\n';
      yield '2\r\n';
    }
    const admin = { orderCsv: jest.fn().mockImplementation(async () => rows()), userCsv: jest.fn().mockImplementation(() => rows()), recordExport: jest.fn() };
    const ctrl = new AdminController(admin as never, {} as never);
    const res = { setHeader: jest.fn(), write: jest.fn(() => true), end: jest.fn(), on: jest.fn() };
    const q = { kind: 'ctv' } as never;
    await ctrl.exportOrders(q, 'KE_TOAN', res as never, 'acc1');
    expect(admin.recordExport).toHaveBeenLastCalledWith('acc1', 'orders/export', q, 2);
    const uq = { search: '09' } as never;
    await ctrl.exportUsers(uq, res as never, 'adm1');
    expect(admin.recordExport).toHaveBeenLastCalledWith('adm1', 'users/export', uq, 2);
  });

  it('xuất CSV đơn có bộ lọc mới (loại đơn, thanh toán, ngày, gian hàng): kế toán vẫn bị che SĐT, bộ lọc giữ nguyên (D1-05, D1-17)', async () => {
    async function* empty(): AsyncGenerator<string> {}
    const admin = { orderCsv: jest.fn().mockImplementation(async () => empty()) };
    const ctrl = new AdminController(admin as never, {} as never);
    const res = { setHeader: jest.fn(), write: jest.fn(() => true), end: jest.fn(), on: jest.fn() };
    const q = Object.assign(new ExportOrdersQuery(), {
      kind: 'ctv' as const,
      payment: 'PAID' as const,
      platform: 'miniapp' as const,
      from: '2026-10-01',
      to: '2026-10-18',
      storefront: 'an',
    });
    await ctrl.exportOrders(q, 'STAFF', res as never);
    expect(admin.orderCsv).toHaveBeenLastCalledWith(q, { maskPhones: true });
  });

  it('DealerPriceHistoryQuery nhận variationId', async () => {
    const q = (await asQuery(DealerPriceHistoryQuery, { variationId: 'v1' })) as DealerPriceHistoryQuery;
    expect(q.variationId).toBe('v1');
  });

  it('GomdonRetryDto: confirmedNoWaybill boolean tuỳ chọn, chặn field lạ', async () => {
    await expect(asBody(GomdonRetryDto, {})).resolves.toEqual({});
    await expect(asBody(GomdonRetryDto, { confirmedNoWaybill: true })).resolves.toEqual({ confirmedNoWaybill: true });
    await expect(asBody(GomdonRetryDto, { confirmedNoWaybill: 'yes' })).rejects.toThrow();
    await expect(asBody(GomdonRetryDto, { force: true })).rejects.toThrow();
  });

  it('GomdonMarkHandledDto: note chuỗi tuỳ chọn ≤ 500 ký tự, chặn field lạ', async () => {
    await expect(asBody(GomdonMarkHandledDto, {})).resolves.toEqual({});
    await expect(asBody(GomdonMarkHandledDto, { note: 'Đã tạo vận đơn GHN tay' })).resolves.toEqual({ note: 'Đã tạo vận đơn GHN tay' });
    await expect(asBody(GomdonMarkHandledDto, { note: 'x'.repeat(501) })).rejects.toThrow();
    await expect(asBody(GomdonMarkHandledDto, { note: 5 })).rejects.toThrow();
    await expect(asBody(GomdonMarkHandledDto, { gomdonStatus: 'MANUAL_HANDLED' })).rejects.toThrow();
  });
});

describe('AdminController — quyền + passthrough endpoint thu gom', () => {
  it('@Roles(ADMIN) ở cấp controller; endpoint Gomdon/config KHÔNG hạ quyền ở cấp method', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminController)).toEqual(['ADMIN']);
    for (const m of ['retryGomdon', 'cancelGomdonWaybill', 'markGomdonHandled', 'gomdonStatus', 'getConfig', 'setConfig', 'orders'] as const) {
      const methodRoles = Reflect.getMetadata(ROLES_KEY, AdminController.prototype[m]);
      expect(methodRoles === undefined || JSON.stringify(methodRoles) === JSON.stringify(['ADMIN'])).toBe(true);
    }
  });

  it('retry/cancel chuyển đúng tham số xuống AdminService', async () => {
    const admin = {
      retryGomdonPush: jest.fn().mockResolvedValue({ queued: true, message: 'ok' }),
      cancelGomdonWaybill: jest.fn().mockResolvedValue({ result: 'QUEUED', message: 'ok' }),
      listOrders: jest.fn().mockResolvedValue({ data: [], meta: {} }),
    };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.retryGomdon('admin-1', 'o1', { confirmedNoWaybill: true });
    expect(admin.retryGomdonPush).toHaveBeenCalledWith('admin-1', 'o1', true);
    await ctrl.cancelGomdonWaybill('admin-1', 'o1');
    expect(admin.cancelGomdonWaybill).toHaveBeenCalledWith('admin-1', 'o1');
    await ctrl.orders(Object.assign(new ListOrdersQuery(), { page: 1, limit: 20, recycling: 'attention' as const }), VIEWER);
    expect(admin.listOrders).toHaveBeenCalledWith(1, 20, undefined, undefined, 'attention', undefined, undefined, undefined, undefined, VIEWER, {});
  });

  it('POST orders/:id/gomdon/mark-handled chuyển adminId + id + note xuống AdminService', async () => {
    const admin = { markGomdonHandled: jest.fn().mockResolvedValue({ result: 'MANUAL_HANDLED', message: 'ok' }) };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.markGomdonHandled('admin-1', 'o1', { note: 'đã hẹn lại' });
    expect(admin.markGomdonHandled).toHaveBeenCalledWith('admin-1', 'o1', 'đã hẹn lại');
    expect(Reflect.getMetadata(PATH_METADATA, AdminController.prototype.markGomdonHandled)).toBe('orders/:id/gomdon/mark-handled');
    expect(Reflect.getMetadata(METHOD_METADATA, AdminController.prototype.markGomdonHandled)).toBe(RequestMethod.POST);
  });
});

describe('AdminController — hàng đợi "Cần xử lý Pancake"', () => {
  it('GET /admin/orders nhận ?pancake=attention (giá trị lạ bị chặn) và chuyển xuống listOrders', async () => {
    await expect(asQuery(ListOrdersQuery, { pancake: 'attention' })).resolves.toMatchObject({ pancake: 'attention' });
    await expect(asQuery(ListOrdersQuery, { pancake: 'all' })).rejects.toThrow();
    const admin = { listOrders: jest.fn().mockResolvedValue({ data: [], meta: {} }) };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.orders(Object.assign(new ListOrdersQuery(), { page: 1, limit: 1, pancake: 'attention' as const }), VIEWER);
    expect(admin.listOrders).toHaveBeenCalledWith(1, 1, undefined, undefined, undefined, undefined, 'attention', undefined, undefined, VIEWER, {});
  });

  it('POST orders/:id/pancake-attention/resolve: chỉ ADMIN, chuyển adminId + id + note; note ≤ 500, chặn field lạ', async () => {
    const admin = { resolvePancakeAttention: jest.fn().mockResolvedValue({ ok: true, message: 'ok' }) };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.resolvePancakeAttention('admin-1', 'o1', { note: 'đã gọi khách' });
    expect(admin.resolvePancakeAttention).toHaveBeenCalledWith('admin-1', 'o1', 'đã gọi khách');
    expect(Reflect.getMetadata(PATH_METADATA, AdminController.prototype.resolvePancakeAttention)).toBe(
      'orders/:id/pancake-attention/resolve',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, AdminController.prototype.resolvePancakeAttention)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(ROLES_KEY, AdminController.prototype.resolvePancakeAttention)).toBeUndefined();
    await expect(asBody(ResolvePancakeAttentionDto, {})).resolves.toEqual({});
    await expect(asBody(ResolvePancakeAttentionDto, { note: 'x'.repeat(501) })).rejects.toThrow();
    await expect(asBody(ResolvePancakeAttentionDto, { pancakeAttention: null })).rejects.toThrow();
  });
});

describe('POST /admin/orders/:id/confirm-payment (C-024)', () => {
  it('route POST, chỉ ADMIN (kế thừa class), chuyển adminId + id + body xuống AdminService', async () => {
    const admin = { confirmOrderPayment: jest.fn().mockResolvedValue({ ok: true }) };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.confirmOrderPayment('admin-1', 'ADMIN', 'TB-1', { bankRef: 'FT1' });
    expect(admin.confirmOrderPayment).toHaveBeenCalledWith('admin-1', 'TB-1', { bankRef: 'FT1' }, { byStaff: false });
    await ctrl.confirmOrderPayment('kt-1', 'STAFF', 'TB-1', {});
    expect(admin.confirmOrderPayment).toHaveBeenLastCalledWith('kt-1', 'TB-1', {}, { byStaff: true });
    expect(Reflect.getMetadata(PATH_METADATA, AdminController.prototype.confirmOrderPayment)).toBe('orders/:id/confirm-payment');
    expect(Reflect.getMetadata(METHOD_METADATA, AdminController.prototype.confirmOrderPayment)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(ROLES_KEY, AdminController)).toEqual(['ADMIN']);
  });

  it('body rỗng hợp lệ; mã GD quá dài hoặc không phải chuỗi → lỗi validate', async () => {
    expect(await validate(plainToInstance(ConfirmOrderPaymentDto, {}))).toHaveLength(0);
    const long = await validate(plainToInstance(ConfirmOrderPaymentDto, { bankRef: 'x'.repeat(101) }));
    expect(long.some((e) => e.property === 'bankRef')).toBe(true);
    const notString = await validate(plainToInstance(ConfirmOrderPaymentDto, { note: 123 }));
    expect(notString.some((e) => e.property === 'note')).toBe(true);
  });
});

describe('POST /admin/users/role — tierId cho DEALER (C-008)', () => {
  it('DTO nhận tierId (forbidNonWhitelisted không chặn) và controller chuyển xuống AdminService', async () => {
    const dto = (await asBody(SetUserRoleDto, { phone: '0900000240', role: 'DEALER', tierId: 'dealer_l3', reason: 'Đã ký hợp đồng đại lý' })) as SetUserRoleDto;
    expect(dto).toEqual(expect.objectContaining({ phone: '0900000240', role: 'DEALER', tierId: 'dealer_l3' }));
    const admin = { setUserRole: jest.fn().mockResolvedValue({ ok: true }) };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.setUserRole('admin-1', dto);
    expect(admin.setUserRole).toHaveBeenCalledWith('admin-1', '0900000240', 'DEALER', 'dealer_l3', 'Đã ký hợp đồng đại lý');
  });

  it('tierId sai kiểu / quá dài → 400', async () => {
    await expect(asBody(SetUserRoleDto, { phone: '0900000240', role: 'DEALER', tierId: 5, reason: 'Hợp lệ' })).rejects.toThrow();
    await expect(asBody(SetUserRoleDto, { phone: '0900000240', role: 'DEALER', tierId: 'x'.repeat(101), reason: 'Hợp lệ' })).rejects.toThrow();
  });
});

describe('UnlinkMerchantProductDto (R3-MERCHANT-6)', () => {
  it('lý do chỉ có khoảng trắng bị chặn như để trống: đối tác phải nhận được lý do thật', async () => {
    await expect(asBodyDto(UnlinkMerchantProductDto, { reason: '   ' })).rejects.toMatchObject({
      response: { message: expect.arrayContaining(['Nhập lý do gỡ liên kết để báo đối tác.']) },
    });
    await expect(asBodyDto(UnlinkMerchantProductDto, {})).rejects.toBeDefined();
  });

  it('lý do hợp lệ được cắt khoảng trắng hai đầu', async () => {
    await expect(asBodyDto(UnlinkMerchantProductDto, { reason: '  Sai thương hiệu  ' })).resolves.toMatchObject({
      reason: 'Sai thương hiệu',
    });
  });
});

describe('ReviewMerchantProductDto (R3-MERCHANT-4)', () => {
  it('dòng "Bản sửa chờ duyệt" gửi editVersion dạng ISO, dòng thường không gửi', async () => {
    await expect(
      asBodyDto(ReviewMerchantProductDto, { approve: false, rejectReason: 'x', editVersion: '2026-10-14T03:00:00.000Z' }),
    ).resolves.toMatchObject({ editVersion: '2026-10-14T03:00:00.000Z' });
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true })).resolves.toMatchObject({ approve: true });
  });

  it('editVersion không phải thời điểm hợp lệ bị chặn', async () => {
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true, editVersion: 'hôm qua' })).rejects.toBeDefined();
  });

  it('mã Pancake và sản phẩm đang bán admin đã xem là tuỳ chọn: gửi (chuỗi rỗng: dòng không có mã), bỏ trống hoặc null đều hợp lệ', async () => {
    await expect(
      asBodyDto(ReviewMerchantProductDto, { approve: true, confirmTakeover: true, expectedPancakeCode: 'PK-1', expectedTakeoverProductId: 'p-x' }),
    ).resolves.toMatchObject({ expectedPancakeCode: 'PK-1', expectedTakeoverProductId: 'p-x' });
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true, expectedPancakeCode: '' })).resolves.toMatchObject({ expectedPancakeCode: '' });
    const bare = await asBodyDto(ReviewMerchantProductDto, { approve: true, confirmTakeover: true });
    expect(bare.expectedPancakeCode).toBeUndefined();
    expect(bare.expectedTakeoverProductId).toBeUndefined();
    await expect(
      asBodyDto(ReviewMerchantProductDto, { approve: true, expectedPancakeCode: null, expectedTakeoverProductId: null }),
    ).resolves.toMatchObject({ expectedPancakeCode: null, expectedTakeoverProductId: null });
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true, expectedPancakeCode: 123 })).rejects.toBeDefined();
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true, expectedTakeoverProductId: 'x'.repeat(101) })).rejects.toBeDefined();
  });

  it('swagger khai báo hai trường đã xem là tuỳ chọn, có thể null, kèm mô tả cách xử lý khi bỏ trống', () => {
    const field = (name: string) => Reflect.getMetadata(DECORATORS.API_MODEL_PROPERTIES, ReviewMerchantProductDto.prototype, name);
    expect(field('approve')).not.toMatchObject({ required: false });
    for (const name of ['expectedPancakeCode', 'expectedTakeoverProductId']) {
      expect(field(name)).toMatchObject({ required: false, nullable: true, maxLength: 100, description: expect.stringContaining('Bỏ trống') });
    }
    expect(field('expectedUpdatedAt')).toMatchObject({ required: false, nullable: true, description: expect.stringContaining('Bỏ trống') });
  });

  it('R5-PARTNER-1: expectedUpdatedAt là ngày giờ ISO tuỳ chọn; rỗng hoặc toàn khoảng trắng coi như không gửi; sai định dạng bị chặn', async () => {
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true, expectedUpdatedAt: '2026-10-14T03:00:00.000Z' })).resolves.toMatchObject({
      expectedUpdatedAt: '2026-10-14T03:00:00.000Z',
    });
    expect((await asBodyDto(ReviewMerchantProductDto, { approve: true })).expectedUpdatedAt).toBeUndefined();
    expect((await asBodyDto(ReviewMerchantProductDto, { approve: true, expectedUpdatedAt: '' })).expectedUpdatedAt).toBeUndefined();
    expect((await asBodyDto(ReviewMerchantProductDto, { approve: true, expectedUpdatedAt: '  ' })).expectedUpdatedAt).toBeUndefined();
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true, expectedUpdatedAt: null })).resolves.toMatchObject({ expectedUpdatedAt: null });
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true, expectedUpdatedAt: 'hôm qua' })).rejects.toBeDefined();
    await expect(asBodyDto(ReviewMerchantProductDto, { approve: true, expectedUpdatedAt: 20261014 })).rejects.toBeDefined();
  });

  it('controller chuyển mã và sản phẩm đã xem xuống service', async () => {
    const admin = { reviewMerchantProduct: jest.fn().mockResolvedValue({}) };
    const dto = Object.assign(new ReviewMerchantProductDto(), {
      approve: true,
      confirmTakeover: true,
      expectedPancakeCode: 'PK-1',
      expectedTakeoverProductId: 'p-x',
      expectedUpdatedAt: '2026-10-14T03:00:00.000Z',
    });
    await new AdminController(admin as never, {} as never).reviewMerchantProduct('admin-1', 'p1', dto);
    expect(admin.reviewMerchantProduct).toHaveBeenCalledWith('admin-1', 'p1', true, undefined, true, undefined, {
      pancakeCode: 'PK-1',
      takeoverProductId: 'p-x',
      updatedAt: '2026-10-14T03:00:00.000Z',
    });
  });

  it('controller không bịa mã đã xem khi client không gửi: service nhận undefined', async () => {
    const admin = { reviewMerchantProduct: jest.fn().mockResolvedValue({}) };
    const dto = Object.assign(new ReviewMerchantProductDto(), { approve: true, confirmTakeover: true });
    await new AdminController(admin as never, {} as never).reviewMerchantProduct('admin-1', 'p1', dto);
    expect(admin.reviewMerchantProduct).toHaveBeenCalledWith('admin-1', 'p1', true, undefined, true, undefined, {
      pancakeCode: undefined,
      takeoverProductId: undefined,
      updatedAt: undefined,
    });
  });
});

describe('POST /admin/products/sold-external — CSV đọc số chặt', () => {
  const run = (csv: string) => {
    const catalog = { setSoldExternal: jest.fn().mockResolvedValue({ updated: 1 }) };
    const ctrl = new AdminController({} as never, catalog as never);
    return { catalog, call: () => ctrl.setSoldExternal('admin1', { csv }) };
  };

  it('"1.250" là 1250 (trước đây thành 1) và cho đặt về 0', async () => {
    const { catalog, call } = run('A1,1.250\nA2,0');
    await call();
    expect(catalog.setSoldExternal).toHaveBeenCalledWith(
      [
        { sku: 'A1', count: 1250 },
        { sku: 'A2', count: 0 },
      ],
      { actorId: 'admin1', confirmJump: undefined, expectHeld: undefined, askNewShop: true },
    );
  });

  it('có dòng không đọc được → 400, không ghi dòng nào', async () => {
    const { catalog, call } = run('A1,1250\nA2,12.5');
    await expect(Promise.resolve().then(call)).rejects.toThrow('dòng 2');
    expect(catalog.setSoldExternal).not.toHaveBeenCalled();
  });
});

describe('trần mảng rows của nhập giá đại lý và đã bán ngoài', () => {
  const soldRows = (n: number) => Array.from({ length: n }, (_, i) => ({ sku: `S${i}`, count: 1 }));
  const priceRows = (n: number) => Array.from({ length: n }, (_, i) => ({ sku: `S${i}`, price: 1000 }));

  it('sold-external: 500 dòng hợp lệ, 501 dòng bị từ chối ở rows', async () => {
    expect(await validate(plainToInstance(ImportSoldExternalDto, { rows: soldRows(500) }))).toHaveLength(0);
    const over = await validate(plainToInstance(ImportSoldExternalDto, { rows: soldRows(501) }));
    expect(over.some((e) => e.property === 'rows')).toBe(true);
  });

  it('mỗi phần tử rows được kiểm kiểu: phần tử không phải object, sku quá dài, số âm/không phải số → lỗi', async () => {
    const bad = (cls: new () => object, rows: unknown[], extra: object = {}) =>
      validate(plainToInstance(cls, { ...extra, rows })).then((e) => e.some((x) => x.property === 'rows'));
    for (const rows of [['x'], [null], [{ sku: 'x'.repeat(101), count: 1 }], [{ sku: 'A', count: -1 }], [{ sku: 'A', count: 'abc' }], [{ sku: 'A' }]]) {
      expect(await bad(ImportSoldExternalDto, rows)).toBe(true);
    }
    for (const rows of [['x'], [{ sku: 'x'.repeat(101), price: 1000 }], [{ sku: 'A', price: -1 }], [{ sku: 'A', price: 1e15 }], [{ sku: 'A', price: 'abc' }]]) {
      expect(await bad(ImportDealerPricesDto, rows, { tierId: 't1' })).toBe(true);
    }
  });

  it('csv nhập đã bán ngoài có trần độ dài như csv giá đại lý', async () => {
    expect(await validate(plainToInstance(ImportSoldExternalDto, { csv: 'a'.repeat(300_000) }))).toHaveLength(0);
    const over = await validate(plainToInstance(ImportSoldExternalDto, { csv: 'a'.repeat(300_001) }));
    expect(over.some((e) => e.property === 'csv')).toBe(true);
  });

  it('dealer-prices import (và preview): 500 dòng hợp lệ, 501 dòng bị từ chối ở rows', async () => {
    expect(await validate(plainToInstance(ImportDealerPricesDto, { tierId: 't1', rows: priceRows(500) }))).toHaveLength(0);
    const over = await validate(plainToInstance(ImportDealerPricesDto, { tierId: 't1', rows: priceRows(501) }));
    expect(over.some((e) => e.property === 'rows')).toBe(true);
  });
});
