import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PACKING_MAX_PHOTOS_PER_CODE, PackingPhotosService } from './packing-photos.service';
import { PackingLookupController } from './packing-lookup.controller';
import { isOwnedPackingUpload, packingCodeSegment, signPackingUpload } from './packing-upload';
import { cloudinarySignature, ownerTag } from '../../reviews/review-upload';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator';

const CFG = { cloudName: 'demo', apiKey: 'key123', apiSecret: 'sekret', secret: 's'.repeat(40) };
const ENV = { CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: 'key123', CLOUDINARY_API_SECRET: 'sekret', REVIEW_UPLOAD_SECRET: 's'.repeat(40) };
const urlFor = (staffId: string, code: string, file = 'abcd1234EFGH.jpg', ver = 'v1700000000/') => `https://res.cloudinary.com/demo/image/upload/${ver}packing/${ownerTag(staffId, CFG.secret)}/${packingCodeSegment(code)}/${file}`;

describe('packing-upload', () => {
  it('ký đúng chuẩn Cloudinary, public_id mang nhãn nhân viên + mã đơn, không lộ staffId', () => {
    const s = signPackingUpload(CFG, { staffId: 'staff-1', code: 'TT26.12/05' }, new Date('2026-12-13T00:00:00Z'), () => 'RANDOM1234');
    expect(s.publicId).toBe(`packing/${ownerTag('staff-1', CFG.secret)}/TT26_12_05/RANDOM1234`);
    expect(s.publicId).not.toContain('staff-1');
    expect(s.signature).toBe(cloudinarySignature({ public_id: s.publicId, timestamp: s.timestamp, overwrite: 'false', allowed_formats: 'jpg,jpeg,png,webp,heic' }, CFG.apiSecret));
    expect(s).toMatchObject({ resourceType: 'image', overwrite: 'false', cloudName: 'demo', apiKey: 'key123' });
    expect(JSON.stringify(s)).not.toContain('sekret');
  });

  const ctx = { staffId: 'staff-1', code: 'TT2612050001', cloudName: 'demo', secret: CFG.secret };
  it('nhận URL do chính nhân viên tải cho chính mã đó (có hoặc không có phiên bản)', () => {
    expect(isOwnedPackingUpload(urlFor('staff-1', 'TT2612050001'), ctx)).toBe(true);
    expect(isOwnedPackingUpload(urlFor('staff-1', 'TT2612050001', 'abcd1234EFGH.webp', ''), ctx)).toBe(true);
  });
  it.each([
    ['nhân viên khác', urlFor('staff-2', 'TT2612050001')],
    ['mã đơn khác', urlFor('staff-1', 'TT9999999999')],
    ['thư mục đánh giá', urlFor('staff-1', 'TT2612050001').replace('/packing/', '/reviews/')],
    ['cloud khác', urlFor('staff-1', 'TT2612050001').replace('/demo/', '/evil/')],
    ['host lạ', urlFor('staff-1', 'TT2612050001').replace('res.cloudinary.com', 'evil.com')],
    ['http', urlFor('staff-1', 'TT2612050001').replace('https', 'http')],
    ['có query', `${urlFor('staff-1', 'TT2612050001')}?x=1`],
    ['đoạn biến đổi', urlFor('staff-1', 'TT2612050001').replace('/upload/', '/upload/l_text:evil/')],
    ['đuôi svg', urlFor('staff-1', 'TT2612050001', 'abcd1234EFGH.svg')],
    ['video', urlFor('staff-1', 'TT2612050001').replace('/image/', '/video/')],
    ['tên ngẫu nhiên quá ngắn', urlFor('staff-1', 'TT2612050001', 'ab.jpg')],
    ['không phải chuỗi', 42],
  ])('từ chối: %s', (_n, u) => {
    expect(isOwnedPackingUpload(u, ctx)).toBe(false);
  });
});

function setup(opts: { match?: boolean; count?: number; dupe?: Record<string, unknown> | null } = {}) {
  const lookup = { lookup: jest.fn(async () => (opts.match === false ? { result: 'UNMATCHED' } : { result: 'MATCHED', kind: 'ORDER', code: 'TT2612050001' })) };
  const create = jest.fn(async ({ data }: { data: { url: string } }) => {
    if (opts.dupe) throw Object.assign(new Error('dup'), { code: 'P2002' });
    return { id: 'P1', url: data.url, createdAt: new Date('2026-12-13T01:00:00Z') };
  });
  const prisma = {
    packingPhoto: {
      count: jest.fn(async () => opts.count ?? 0),
      create,
      findUnique: jest.fn(async () => opts.dupe ?? null),
      findMany: jest.fn(async () => [
        { id: 'A', url: 'u1', createdAt: new Date('2026-12-13T01:00:00Z'), staffId: 'staff-1' },
        { id: 'B', url: 'u2', createdAt: new Date('2026-12-13T02:00:00Z'), staffId: 'staff-9' },
      ]),
    },
  };
  return { svc: new PackingPhotosService(prisma as never, lookup as never), prisma, lookup };
}

describe('PackingPhotosService', () => {
  const saved = { ...process.env };
  beforeEach(() => Object.assign(process.env, ENV));
  afterEach(() => {
    for (const k of Object.keys(ENV)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it('cờ tắt: lookup ném 404 và mọi route đi theo (không chạm DB)', async () => {
    const { svc, prisma, lookup } = setup();
    lookup.lookup.mockRejectedValue(new NotFoundException());
    await expect(svc.list('staff-1', 'X')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.sign('staff-1', 'X')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.add('staff-1', 'X', 'u')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.packingPhoto.count).not.toHaveBeenCalled();
  });

  it('mã không ra đơn: 404, không ký, không lưu', async () => {
    const { svc, prisma } = setup({ match: false });
    await expect(svc.sign('staff-1', 'X')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.add('staff-1', 'X', urlFor('staff-1', 'X'))).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.packingPhoto.create).not.toHaveBeenCalled();
  });

  it('ký: dùng mã đã chuẩn hoá của đơn (không phải chuỗi quét thô); thiếu khoá Cloudinary → { enabled: false }', async () => {
    const { svc } = setup();
    const r = await svc.sign('staff-1', ' tt2612050001 ');
    expect(r).toMatchObject({ enabled: true, resourceType: 'image' });
    expect((r as { publicId: string }).publicId).toContain('/TT2612050001/');
    delete process.env.CLOUDINARY_API_SECRET;
    expect(await svc.sign('staff-1', 'x')).toEqual({ enabled: false });
  });

  it('lưu: ảnh hợp lệ được ghi kèm kind, staffId, mã chuẩn hoá', async () => {
    const { svc, prisma } = setup();
    const url = urlFor('staff-1', 'TT2612050001');
    const r = await svc.add('staff-1', 'x', url);
    expect(prisma.packingPhoto.create).toHaveBeenCalledWith(expect.objectContaining({ data: { code: 'TT2612050001', kind: 'ORDER', url, staffId: 'staff-1' } }));
    expect(r).toMatchObject({ id: 'P1', url, mine: true });
  });

  it('lưu: từ chối ảnh của người khác / mã khác / ngoài Cloudinary (400), thiếu khoá (503), đủ 10 ảnh (409)', async () => {
    const { svc, prisma } = setup();
    await expect(svc.add('staff-1', 'x', urlFor('staff-2', 'TT2612050001'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.add('staff-1', 'x', urlFor('staff-1', 'OTHER'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.add('staff-1', 'x', 'https://evil.com/a.jpg')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.packingPhoto.create).not.toHaveBeenCalled();
    const full = setup({ count: PACKING_MAX_PHOTOS_PER_CODE });
    await expect(full.svc.add('staff-1', 'x', urlFor('staff-1', 'TT2612050001'))).rejects.toBeInstanceOf(ConflictException);
    delete process.env.CLOUDINARY_CLOUD_NAME;
    await expect(setup().svc.add('staff-1', 'x', urlFor('staff-1', 'TT2612050001'))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('gửi lại đúng URL (P2002): trả dòng cũ thay vì lỗi', async () => {
    const url = urlFor('staff-1', 'TT2612050001');
    const { svc } = setup({ dupe: { id: 'OLD', url, createdAt: new Date('2026-12-13T00:30:00Z'), code: 'TT2612050001', staffId: 'staff-1' } });
    expect(await svc.add('staff-1', 'x', url)).toMatchObject({ id: 'OLD', mine: true });
  });

  it('danh sách: không lộ staffId, chỉ cờ mine', async () => {
    const { svc } = setup();
    const r = await svc.list('staff-1', 'x');
    expect(r.map((p) => p.mine)).toEqual([true, false]);
    expect(JSON.stringify(r)).not.toContain('staff-9');
  });
});

describe('PackingLookupController (ảnh): quyền', () => {
  it.each(['listPhotos', 'signPhoto', 'addPhoto'] as const)('%s chỉ ADMIN + nhân viên KHO', (m) => {
    expect(Reflect.getMetadata(ROLES_KEY, PackingLookupController.prototype[m])).toEqual(['ADMIN']);
  });
});
