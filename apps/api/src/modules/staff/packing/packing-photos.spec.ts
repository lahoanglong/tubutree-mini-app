import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createValidationPipe } from '../../../common/validation-pipe';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PACKING_CONFIRM_MAX_AGE_MS } from './packing-photo-cleanup.service';
import { PackingLookupService } from './packing-lookup.service';
import { PackingPhotosController } from './packing-photos.controller';
import { HidePackingPhotoDto, ListPackingPhotosQuery, PresignPackingPhotoDto } from './packing-photos.dto';
import { PACKING_MAX_PHOTOS_PER_ORDER, PackingPhotosService } from './packing-photos.service';
import { PACKING_MAX_PHOTO_BYTES, PACKING_NOT_CONFIGURED_MESSAGE, PACKING_URL_TTL_SECONDS, PackingStorage, newPackingKey } from './packing-storage.service';

const FULL: Record<string, string> = {
  PACKING_R2_ACCOUNT_ID: 'acct123',
  PACKING_R2_ACCESS_KEY_ID: 'AKIATEST',
  PACKING_R2_SECRET_ACCESS_KEY: 'secret-test-key',
  PACKING_R2_BUCKET: 'tubu-packing-private',
  PACKING_R2_ENDPOINT: '',
};
const storageOf = (env: Record<string, string> = FULL, client?: { send: jest.Mock }) => new PackingStorage({ get: (k: string) => env[k] ?? '' } as never, client as never);
const KEY = 'packing/2026/12/abc-123.jpg';

describe('PackingStorage (TB-88)', () => {
  it('khoá tệp theo năm/tháng UTC và KHÔNG chứa mã đơn', () => {
    expect(newPackingKey(new Date('2026-12-05T00:00:00Z'), 'u-1', 'jpg')).toBe('packing/2026/12/u-1.jpg');
  });

  it('isConfigured: đủ PACKING_R2_* mới true; thiếu một biến, hoặc chỉ có biến R2_* của kho video, thì false', () => {
    expect(storageOf().isConfigured()).toBe(true);
    expect(storageOf({ ...FULL, PACKING_R2_ACCOUNT_ID: '', PACKING_R2_ENDPOINT: 'http://localhost:59000' }).isConfigured()).toBe(true);
    for (const k of ['PACKING_R2_ACCOUNT_ID', 'PACKING_R2_ACCESS_KEY_ID', 'PACKING_R2_SECRET_ACCESS_KEY', 'PACKING_R2_BUCKET']) expect(storageOf({ ...FULL, [k]: '' }).isConfigured()).toBe(false);
    expect(storageOf({ R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'b', R2_SECRET_ACCESS_KEY: 'c', R2_BUCKET: 'video', VIDEO_PUBLIC_BASE: 'https://v.example' }).isConfigured()).toBe(false);
  });

  it('thiếu env: mọi đường ký/đọc ném 503 có lời báo, không gọi mạng', async () => {
    const send = jest.fn();
    const s = storageOf({}, { send });
    for (const run of [() => s.presignUpload(KEY, 'image/jpeg', 100), () => s.presignView(KEY), () => s.head(KEY)]) {
      await expect(run()).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(run()).rejects.toThrow(PACKING_NOT_CONFIGURED_MESSAGE);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('URL tải lên sống đúng 300 giây, ký loại tệp và kích thước; URL xem ≤ 300 giây dù xin lâu hơn', async () => {
    const s = storageOf();
    const up = await s.presignUpload(KEY, 'image/jpeg', 12345);
    expect(up.expiresInSeconds).toBe(300);
    const upUrl = new URL(up.url);
    expect(upUrl.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(upUrl.searchParams.get('X-Amz-SignedHeaders')).toMatch(/content-length/);
    expect(upUrl.host).toContain('acct123.r2.cloudflarestorage.com');
    expect(up.headers['Content-Type']).toBe('image/jpeg');
    for (const ask of [undefined, 10_000, 300]) {
      const view = await s.presignView(KEY, ask);
      expect(view.expiresInSeconds).toBeLessThanOrEqual(PACKING_URL_TTL_SECONDS);
      expect(Number(new URL(view.url).searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(300);
    }
    expect(Number(new URL((await s.presignView(KEY, 60)).url).searchParams.get('X-Amz-Expires'))).toBe(60);
  });

  it('từ chối khoá sai dạng, ảnh quá lớn, kích thước không hợp lệ, đuôi không khớp loại', async () => {
    const s = storageOf();
    await expect(s.presignUpload('../etc/passwd', 'image/jpeg', 10)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.presignUpload(KEY, 'image/jpeg', PACKING_MAX_PHOTO_BYTES + 1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.presignUpload(KEY, 'image/jpeg', 0)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.presignUpload(KEY, 'image/webp', 10)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.presignView('clips/2026/12/a.mp4')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('head: không có tệp → null; lỗi khác ném tiếp', async () => {
    expect(await storageOf(FULL, { send: jest.fn().mockResolvedValue({ ContentLength: 5, ContentType: 'image/jpeg', ETag: '"abc123"' }) }).head(KEY)).toEqual({ bytes: 5, contentType: 'image/jpeg', etag: 'abc123' });
    expect(await storageOf(FULL, { send: jest.fn().mockRejectedValue({ name: 'NotFound', $metadata: { httpStatusCode: 404 } }) }).head(KEY)).toBeNull();
    await expect(storageOf(FULL, { send: jest.fn().mockRejectedValue(new Error('boom')) }).head(KEY)).rejects.toThrow('boom');
  });
});

type Row = { id: string; orderKind: string; orderId: string; orderCode: string; objectKey: string; contentType: string; bytes: number; status: string; uploadedById: string; createdAt: Date; hiddenAt: Date | null; hiddenById: string | null; hiddenReason: string | null; confirmedAt: Date | null; etag?: string | null };

function setup(opts: { flag?: unknown; env?: Record<string, string>; found?: { id: string; kind: 'ORDER' | 'EXTERNAL_ORDER'; code: string } | null; head?: { bytes: number; contentType: string; etag?: string } | null } = {}) {
  const rows: Row[] = [];
  let seq = 0;
  const packingPhoto = {
    count: jest.fn(async ({ where }: { where: { orderKind: string; orderId: string; status?: string; hiddenAt?: null; OR?: Array<{ status: string; hiddenAt?: null; createdAt?: { gt: Date } }> } }) =>
      rows.filter(
        (r) =>
          r.orderKind === where.orderKind &&
          r.orderId === where.orderId &&
          (where.status ? r.status === where.status && (where.hiddenAt === undefined || r.hiddenAt === null) : where.OR!.some((c) => c.status === r.status && (c.hiddenAt === undefined || r.hiddenAt === null) && (!c.createdAt || r.createdAt > c.createdAt.gt))),
      ).length,
    ),
    create: jest.fn(async ({ data }: { data: Partial<Row> }) => {
      const row = { id: `p${++seq}`, status: 'PENDING', createdAt: new Date('2026-12-05T01:00:00Z'), hiddenAt: null, hiddenById: null, hiddenReason: null, confirmedAt: null, ...data } as Row;
      rows.push(row);
      return { id: row.id };
    }),
    findUnique: jest.fn(async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null),
    findMany: jest.fn(async ({ where }: { where: { orderKind: string; orderId: string; status: string; hiddenAt?: null } }) =>
      rows.filter((r) => r.orderKind === where.orderKind && r.orderId === where.orderId && r.status === where.status && (where.hiddenAt === undefined || r.hiddenAt === where.hiddenAt)),
    ),
    updateMany: jest.fn(async ({ where, data }: { where: { id: string; status: string }; data: Partial<Row> }) => {
      const r = rows.find((x) => x.id === where.id && x.status === where.status);
      if (r) Object.assign(r, data);
      return { count: r ? 1 : 0 };
    }),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(rows.find((r) => r.id === where.id)!, data)),
  };
  const tx = { packingPhoto, $executeRaw: jest.fn(async () => 1) };
  const prisma = { packingPhoto, $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const found = 'found' in opts ? opts.found : { id: 'o1', kind: 'ORDER' as const, code: 'TT2612050001' };
  const lookup = {
    enabled: jest.fn(async () => (opts.flag ?? true) === true),
    resolve: jest.fn(async () => (found ? { id: found.id, match: { result: 'MATCHED', kind: found.kind, code: found.code, channel: null, status: 'PACKED', itemCount: 1, pancakeOrderId: null } } : null)),
  };
  const storage = storageOf(opts.env ?? FULL);
  const heads = new Map<string, { bytes: number; contentType: string; etag: string } | null>();
  const defaultHead = 'head' in opts ? (opts.head ? { etag: 'e1', ...opts.head } : null) : { bytes: 1000, contentType: 'image/jpeg', etag: 'e1' };
  const send = jest.spyOn(storage, 'head').mockImplementation(async (key: string) => (heads.has(key) ? heads.get(key)! : defaultHead));
  const svc = new PackingPhotosService(prisma as never, lookup as unknown as PackingLookupService, storage);
  return { svc, rows, prisma, packingPhoto, tx, lookup, send, heads };
}

const KHO = { sub: 'kho1', role: 'STAFF' };
const ADMIN = { sub: 'admin1', role: 'ADMIN' };

describe('PackingPhotosService (TB-88)', () => {
  it('cờ tắt → 404 trước mọi thứ khác (kể cả khi thiếu env), không chạm DB hay kho', async () => {
    const { svc, prisma, send, lookup } = setup({ flag: false, env: {} });
    for (const run of [() => svc.presign(KHO, 'X', 'image/jpeg', 100), () => svc.confirm(KHO, 'p1'), () => svc.list(KHO, 'X'), () => svc.setHidden(ADMIN.sub, 'p1', true)]) {
      await expect(run()).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(lookup.resolve).not.toHaveBeenCalled();
  });

  it('cờ bật nhưng thiếu env kho → 503, không ghi DB', async () => {
    const { svc, prisma } = setup({ env: {} });
    await expect(svc.presign(KHO, 'X', 'image/jpeg', 100)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(svc.list(KHO, 'X')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('mã không ra đơn → 404, không tạo ảnh', async () => {
    const { svc, packingPhoto } = setup({ found: null });
    await expect(svc.presign(KHO, 'LA', 'image/jpeg', 100)).rejects.toBeInstanceOf(NotFoundException);
    expect(packingPhoto.create).not.toHaveBeenCalled();
  });

  it('6 ảnh đầu qua, ảnh thứ 7 bị 400; khoá theo đơn trong giao dịch', async () => {
    const { svc, rows, tx } = setup();
    for (let i = 0; i < PACKING_MAX_PHOTOS_PER_ORDER; i++) {
      const out = await svc.presign(KHO, 'TT2612050001', 'image/jpeg', 1000);
      rows.find((r) => r.id === out.photoId)!.status = 'UPLOADED';
    }
    expect(rows).toHaveLength(6);
    await expect(svc.presign(KHO, 'TT2612050001', 'image/jpeg', 1000)).rejects.toBeInstanceOf(BadRequestException);
    expect(rows).toHaveLength(6);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(7);
  });

  it('ảnh đã ẩn KHÔNG tính vào trần; PENDING quá hạn thì không giữ chỗ; đơn khác có trần riêng', async () => {
    const a = setup();
    for (let i = 0; i < 6; i++) {
      const out = await a.svc.presign(KHO, 'X', 'image/jpeg', 1000);
      const r = a.rows.find((x) => x.id === out.photoId)!;
      r.status = 'UPLOADED';
      r.hiddenAt = new Date();
    }
    await expect(a.svc.presign(KHO, 'X', 'image/jpeg', 1000)).resolves.toHaveProperty('photoId');
    a.rows.at(-1)!.status = 'UPLOADED';
    for (let i = 0; i < 5; i++) a.rows.push({ ...a.rows[0]!, id: `v${i}`, hiddenAt: null, status: 'UPLOADED' });
    await expect(a.svc.presign(KHO, 'X', 'image/jpeg', 1000)).rejects.toBeInstanceOf(BadRequestException);

    const b = setup();
    for (let i = 0; i < 6; i++) await b.svc.presign(KHO, 'X', 'image/jpeg', 1000, new Date('2026-12-05T01:00:00Z'));
    await expect(b.svc.presign(KHO, 'X', 'image/jpeg', 1000, new Date('2026-12-05T01:01:00Z'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(b.svc.presign(KHO, 'X', 'image/jpeg', 1000, new Date('2026-12-05T01:30:00Z'))).resolves.toHaveProperty('photoId');
  });

  it('hiện lại ảnh ẩn không được vượt trần: đủ 6 ảnh đang hiện thì 400, ảnh vẫn ẩn', async () => {
    const { svc, rows } = setup();
    for (let i = 0; i < 6; i++) await svc.presign(KHO, 'X', 'image/jpeg', 1000);
    rows.forEach((r) => (r.status = 'UPLOADED'));
    rows[0]!.hiddenAt = new Date();
    const extra = await svc.presign(KHO, 'X', 'image/jpeg', 1000);
    rows.find((r) => r.id === extra.photoId)!.status = 'UPLOADED';
    await expect(svc.setHidden('admin1', rows[0]!.id, false)).rejects.toBeInstanceOf(BadRequestException);
    expect(rows[0]!.hiddenAt).not.toBeNull();
    rows[1]!.hiddenAt = new Date();
    expect(await svc.setHidden('admin1', rows[0]!.id, false)).toEqual({ photoId: rows[0]!.id, hidden: false });
  });

  it('presign trả URL hạn 300 giây, ghi khoá tệp không chứa mã đơn, ghi người chụp; không lưu SĐT/địa chỉ', async () => {
    const { svc, rows } = setup();
    const out = await svc.presign(KHO, 'TT2612050001', 'image/webp', 2048);
    expect(out.upload.expiresInSeconds).toBe(300);
    expect(new URL(out.upload.url).searchParams.get('X-Amz-Expires')).toBe('300');
    expect(rows[0]).toMatchObject({ orderKind: 'ORDER', orderId: 'o1', orderCode: 'TT2612050001', contentType: 'image/webp', bytes: 2048, uploadedById: 'kho1', status: 'PENDING' });
    expect(rows[0]!.objectKey).toMatch(/^packing\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.webp$/);
    expect(rows[0]!.objectKey).not.toContain('TT2612050001');
    expect(JSON.stringify(out)).not.toMatch(/phone|address|recipient/i);
  });

  it('confirm: tệp khớp thì PENDING → UPLOADED; chưa có tệp hoặc lệch kích thước/loại thì 400; người khác 403; lặp lại idempotent', async () => {
    const ok = setup({ head: { bytes: 1000, contentType: 'image/jpeg' } });
    const { photoId } = await ok.svc.presign(KHO, 'X', 'image/jpeg', 1000);
    await expect(ok.svc.confirm({ sub: 'kho2', role: 'STAFF' }, photoId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await ok.svc.confirm(KHO, photoId)).toEqual({ photoId, status: 'UPLOADED' });
    expect(ok.rows[0]!.status).toBe('UPLOADED');
    const sends = ok.send.mock.calls.length;
    expect(await ok.svc.confirm(KHO, photoId)).toEqual({ photoId, status: 'UPLOADED' });
    expect(ok.send.mock.calls.length).toBe(sends);
    expect(await ok.svc.confirm(ADMIN, photoId)).toEqual({ photoId, status: 'UPLOADED' });

    const missing = setup();
    missing.send.mockResolvedValue(null);
    const m = await missing.svc.presign(KHO, 'X', 'image/jpeg', 1000);
    await expect(missing.svc.confirm(KHO, m.photoId)).rejects.toBeInstanceOf(BadRequestException);
    expect(missing.rows[0]!.status).toBe('PENDING');

    const wrong = setup({ head: { bytes: 999, contentType: 'image/jpeg' } });
    const w = await wrong.svc.presign(KHO, 'X', 'image/jpeg', 1000);
    await expect(wrong.svc.confirm(KHO, w.photoId)).rejects.toBeInstanceOf(BadRequestException);
    expect(wrong.rows[0]!.status).toBe('PENDING');
  });

  it('confirm muộn không vượt trần: đơn đã có 6 ảnh UPLOADED thì ảnh PENDING quá hạn xác nhận → 400, vẫn PENDING', async () => {
    const { svc, rows } = setup();
    for (let i = 0; i < 6; i++) await svc.presign(KHO, 'X', 'image/jpeg', 1000, new Date('2026-12-05T01:00:00Z'));
    rows.forEach((r) => (r.status = 'UPLOADED'));
    const late = await svc.presign(KHO, 'X', 'image/jpeg', 1000, new Date('2026-12-05T01:00:00Z')).catch(() => null);
    expect(late).toBeNull();
    rows.push({ ...rows[0]!, id: 'late', objectKey: 'packing/2026/12/late.jpg', status: 'PENDING' });
    await expect(svc.confirm(KHO, 'late')).rejects.toBeInstanceOf(BadRequestException);
    expect(rows.find((r) => r.id === 'late')!.status).toBe('PENDING');
  });

  it('confirm dòng PENDING quá cũ (quá hạn xác nhận, sát hạn dọn 7 ngày) → 400, không HEAD kho, vẫn PENDING', async () => {
    const { svc, rows, send } = setup({ head: { bytes: 1000, contentType: 'image/jpeg', etag: 'abc' } });
    const { photoId } = await svc.presign(KHO, 'X', 'image/jpeg', 1000);
    const sends = send.mock.calls.length;
    const base = rows[0]!.createdAt.getTime();
    await expect(svc.confirm(KHO, photoId, new Date(base + PACKING_CONFIRM_MAX_AGE_MS + 60_000))).rejects.toBeInstanceOf(BadRequestException);
    expect(send.mock.calls.length).toBe(sends);
    expect(rows[0]!.status).toBe('PENDING');
    expect(await svc.confirm(KHO, photoId, new Date(base + PACKING_CONFIRM_MAX_AGE_MS - 60_000))).toEqual({ photoId, status: 'UPLOADED' });
  });

  it('confirm lưu ETag; kho không trả ETag → 400', async () => {
    const ok = setup({ head: { bytes: 1000, contentType: 'image/jpeg', etag: 'abc' } });
    const { photoId } = await ok.svc.presign(KHO, 'X', 'image/jpeg', 1000);
    await ok.svc.confirm(KHO, photoId);
    expect(ok.rows[0]!.etag).toBe('abc');
    const none = setup({ head: { bytes: 1000, contentType: 'image/jpeg', etag: '' } });
    const n = await none.svc.presign(KHO, 'X', 'image/jpeg', 1000);
    await expect(none.svc.confirm(KHO, n.photoId)).rejects.toBeInstanceOf(BadRequestException);
    expect(none.rows[0]!.status).toBe('PENDING');
  });

  it('tệp bị ghi đè sau khi xác nhận (ETag đổi): nhân viên không thấy ảnh, ADMIN thấy changed=true; tệp mất cũng vậy', async () => {
    const { svc, rows, heads } = setup();
    for (let i = 0; i < 3; i++) await svc.presign(KHO, 'X', 'image/jpeg', 1000);
    for (const r of rows) {
      r.status = 'UPLOADED';
      r.etag = 'e1';
    }
    heads.set(rows[1]!.objectKey, { bytes: 1000, contentType: 'image/jpeg', etag: 'OVERWRITTEN' });
    heads.set(rows[2]!.objectKey, null);
    expect((await svc.list(KHO, 'X')).photos.map((p) => p.id)).toEqual([rows[0]!.id]);
    const admin = await svc.list(ADMIN, 'X');
    expect(admin.photos.map((p) => [p.id, (p as { changed?: boolean }).changed])).toEqual([[rows[0]!.id, false], [rows[1]!.id, true], [rows[2]!.id, true]]);
    expect(JSON.stringify(await svc.list(KHO, 'X'))).not.toContain('changed');
  });

  it('list: chỉ ảnh UPLOADED; nhân viên không thấy ảnh đã ẩn, ADMIN thấy kèm hidden=true; URL xem ≤ 300 giây; không lộ khoá tệp hay người chụp', async () => {
    const { svc, rows } = setup();
    for (let i = 0; i < 3; i++) await svc.presign(KHO, 'X', 'image/jpeg', 1000);
    rows[0]!.status = 'UPLOADED';
    rows[1]!.status = 'UPLOADED';
    rows[0]!.etag = rows[1]!.etag = 'e1';
    rows[1]!.hiddenAt = new Date();
    const staff = await svc.list(KHO, 'X');
    expect(staff.photos.map((p) => p.id)).toEqual([rows[0]!.id]);
    const admin = await svc.list(ADMIN, 'X');
    expect(admin.photos.map((p) => [p.id, p.hidden])).toEqual([[rows[0]!.id, false], [rows[1]!.id, true]]);
    for (const p of admin.photos) {
      expect(Number(new URL(p.url).searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(300);
      expect(p.expiresInSeconds).toBeLessThanOrEqual(300);
    }
    const json = JSON.stringify(admin);
    expect(json).not.toContain('objectKey');
    expect(json).not.toContain('kho1');
    expect(json).not.toMatch(/phone|address|recipient/i);
  });

  it('ẩn/hiện lại: ghi người ẩn, không xoá dòng; ảnh chưa UPLOADED hoặc không có → 404', async () => {
    const { svc, rows, packingPhoto } = setup();
    const { photoId } = await svc.presign(KHO, 'X', 'image/jpeg', 1000);
    await expect(svc.setHidden('admin1', photoId, true)).rejects.toBeInstanceOf(NotFoundException);
    rows[0]!.status = 'UPLOADED';
    expect(await svc.setHidden('admin1', photoId, true, ' ảnh có nhãn khách ')).toEqual({ photoId, hidden: true });
    expect(rows[0]).toMatchObject({ hiddenById: 'admin1', hiddenReason: 'ảnh có nhãn khách' });
    expect(rows[0]!.hiddenAt).not.toBeNull();
    expect(await svc.setHidden('admin1', photoId, false)).toEqual({ photoId, hidden: false });
    expect(rows[0]!.hiddenAt).toBeNull();
    expect(rows).toHaveLength(1);
    expect(Object.keys(packingPhoto)).not.toContain('delete');
    await expect(svc.setHidden('admin1', 'nope', true)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('quyền route ảnh đóng gói', () => {
  const guard = new RolesGuard(new Reflector());
  const ctx = (handler: (...a: never[]) => unknown, user: unknown) =>
    ({ getHandler: () => handler, getClass: () => PackingPhotosController, switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;
  const proto = PackingPhotosController.prototype as unknown as Record<string, (...a: never[]) => unknown>;

  it('tải lên/xác nhận/xem: ADMIN và STAFF có KHO vào được; STAFF không KHO, CSKH, khách: 403', () => {
    for (const h of ['presign', 'confirm', 'list'] as const) {
      expect(guard.canActivate(ctx(proto[h]!, { role: 'STAFF', staffPermissions: ['KHO'] }))).toBe(true);
      expect(guard.canActivate(ctx(proto[h]!, { role: 'ADMIN' }))).toBe(true);
      for (const user of [{ role: 'STAFF', staffPermissions: [] }, { role: 'STAFF', staffPermissions: ['CSKH'] }, { role: 'CUSTOMER' }]) {
        expect(() => guard.canActivate(ctx(proto[h]!, user))).toThrow();
      }
    }
  });

  it('ẩn/hiện lại ảnh: CHỈ ADMIN, kể cả nhân viên có KHO', () => {
    for (const h of ['hide', 'unhide'] as const) {
      expect(guard.canActivate(ctx(proto[h]!, { role: 'ADMIN' }))).toBe(true);
      for (const user of [{ role: 'STAFF', staffPermissions: ['KHO'] }, { role: 'STAFF', staffPermissions: ['KHO', 'CSKH', 'MARKETING', 'KE_TOAN'] }, { role: 'CUSTOMER' }]) {
        expect(() => guard.canActivate(ctx(proto[h]!, user))).toThrow();
      }
    }
  });
});

describe('thân yêu cầu ảnh đóng gói: không nhận data URL', () => {
  const pipe = createValidationPipe();
  const run = (type: 'body' | 'query', metatype: new () => object, value: unknown) => pipe.transform(value, { type, metatype });
  const good = { code: 'TT2612050001', contentType: 'image/jpeg', bytes: 1000 };

  it('thân hợp lệ qua', async () => {
    await expect(run('body', PresignPackingPhotoDto, good)).resolves.toMatchObject(good);
  });

  it.each([
    ['code là data URL', { ...good, code: 'data:image/jpeg;base64,/9j/4AAQ' }],
    ['code là data URL có khoảng trắng đầu', { ...good, code: ' DATA:image/png;base64,AAAA' }],
    ['gửi kèm trường ảnh (image)', { ...good, image: 'data:image/jpeg;base64,AAAA' }],
    ['gửi kèm dataUrl', { ...good, dataUrl: 'data:image/jpeg;base64,AAAA' }],
    ['loại tệp không cho phép', { ...good, contentType: 'image/svg+xml' }],
    ['loại tệp là data URL', { ...good, contentType: 'data:image/jpeg;base64,AAAA' }],
    ['kích thước vượt trần', { ...good, bytes: PACKING_MAX_PHOTO_BYTES + 1 }],
    ['kích thước 0', { ...good, bytes: 0 }],
    ['kích thước là chuỗi', { ...good, bytes: '1000' }],
    ['code rỗng', { ...good, code: '' }],
    ['code quá dài', { ...good, code: 'A'.repeat(65) }],
  ])('%s → 400', async (_n, body) => {
    await expect(run('body', PresignPackingPhotoDto, body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('truy vấn danh sách: code data URL hoặc thiếu → 400; lý do ẩn quá dài → 400', async () => {
    await expect(run('query', ListPackingPhotosQuery, { code: 'data:image/png;base64,AAAA' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run('query', ListPackingPhotosQuery, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(run('body', HidePackingPhotoDto, { reason: 'x'.repeat(201) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run('body', HidePackingPhotoDto, {})).resolves.toBeDefined();
  });
});
