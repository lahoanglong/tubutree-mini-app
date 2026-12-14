import { ConflictException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PACKING_MAX_PHOTOS_PER_CODE, PackingPhotosService } from '../../src/modules/staff/packing/packing-photos.service';
import { packingCodeSegment } from '../../src/modules/staff/packing/packing-upload';
import { ownerTag } from '../../src/modules/reviews/review-upload';
import { warmPool, randCode } from './helpers';

const SECRET = 's'.repeat(40);

/**
 * Q-T57 (Postgres thật): khoá tư vấn theo mã đơn giữ trần 10 ảnh khi tải song song, và gửi lại đúng URL đã lưu không bị tính vào trần.
 */
describe('Ảnh đóng gói: trần 10 ảnh/đơn khi tải song song (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const codes: string[] = [];
  const saved = { ...process.env };

  beforeAll(async () => {
    Object.assign(process.env, { CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: 'key123', CLOUDINARY_API_SECRET: 'sekret', REVIEW_UPLOAD_SECRET: SECRET });
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
  });

  afterAll(async () => {
    await prisma.packingPhoto.deleteMany({ where: { code: { in: codes } } });
    await moduleRef?.close();
    for (const k of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'REVIEW_UPLOAD_SECRET']) delete process.env[k];
    Object.assign(process.env, saved);
  });

  const urlFor = (staffId: string, code: string, file: string) => `https://res.cloudinary.com/demo/image/upload/v1700000000/packing/${ownerTag(staffId, SECRET)}/${packingCodeSegment(code)}/${file}`;
  const service = (code: string) => new PackingPhotosService(prisma, { lookup: async () => ({ result: 'MATCHED', kind: 'ORDER', code }) } as never);

  it('18 ảnh tải song song cho một đơn: đúng 10 dòng trong DB, 8 bị 409', async () => {
    const code = `ITPK${randCode(8)}`;
    codes.push(code);
    const svc = service(code);
    const results = await Promise.allSettled(Array.from({ length: 18 }, (_, i) => svc.add('staff-1', 'x', urlFor('staff-1', code, `rand${String(i).padStart(2, '0')}abcdefgh.jpg`))));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(PACKING_MAX_PHOTOS_PER_CODE);
    expect(results.filter((r) => r.status === 'rejected' && r.reason instanceof ConflictException)).toHaveLength(8);
    expect(await prisma.packingPhoto.count({ where: { code } })).toBe(PACKING_MAX_PHOTOS_PER_CODE);
  });

  it('đã đủ 10: gửi lại đúng URL đã lưu trả dòng cũ (không 409), URL mới bị 409; hai mã đơn khác nhau không chặn nhau', async () => {
    const a = `ITPK${randCode(8)}`;
    const b = `ITPK${randCode(8)}`;
    codes.push(a, b);
    const svc = service(a);
    const urls = Array.from({ length: PACKING_MAX_PHOTOS_PER_CODE }, (_, i) => urlFor('staff-1', a, `full${String(i).padStart(2, '0')}abcdefgh.jpg`));
    for (const u of urls) await svc.add('staff-1', 'x', u);
    const again = await svc.add('staff-1', 'x', urls[3]!);
    expect(again.url).toBe(urls[3]);
    await expect(svc.add('staff-1', 'x', urlFor('staff-1', a, 'extraXabcdefgh.jpg'))).rejects.toBeInstanceOf(ConflictException);
    expect(await prisma.packingPhoto.count({ where: { code: a } })).toBe(PACKING_MAX_PHOTOS_PER_CODE);
    const other = await service(b).add('staff-1', 'x', urlFor('staff-1', b, 'other01abcdefgh.jpg'));
    expect(other.mine).toBe(true);
  });
});
