import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PlacesService } from '../../src/modules/places/places.service';

/** Địa điểm biên tập trên Postgres THẬT: điều kiện lọc của Prisma, thứ tự null, ràng buộc slug và cột của bảng. Dòng tạo ra mang tiền tố `plc-`. */
describe('PlacesService (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: PlacesService;
  const dto = (slug: string) => ({ slug: `plc-${slug}`, name: `Địa điểm ${slug}`, area: 'Đà Lạt', kind: 'Chợ', note: 'Ghi chú giả.' });
  const body = (...slugs: string[]) => ({ bodyHtml: slugs.map((s) => `<p>{{place:plc-${s}}}</p>`).join('') });
  const clean = () => prisma.place.deleteMany({ where: { slug: { startsWith: 'plc-' } } });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    svc = new PlacesService(prisma, { get: async () => true } as never);
  });
  beforeEach(clean);
  afterAll(async () => {
    if (prisma) await clean();
    await moduleRef?.close();
  });

  it('chưa kiểm thì khách không thấy; kiểm xong thì thấy; quá hạn thì stale; xoá thì mất; khôi phục thì thấy lại', async () => {
    const p = await svc.create(dto('a'), 'admin-1');
    const seen = async () => (await svc.applyToArticle(body('a', 'la'), 'cards')).places;
    expect(await seen()).toEqual([]);
    await svc.check(p.id, 30, 'admin-1');
    expect(await seen()).toMatchObject([{ slug: 'plc-a', stale: false }]);
    await prisma.place.update({ where: { id: p.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await seen()).toMatchObject([{ slug: 'plc-a', stale: true }]);
    await svc.remove(p.id, 'admin-1');
    expect(await seen()).toEqual([]);
    await expect(svc.update(p.id, { name: 'X' }, 'admin-1')).rejects.toMatchObject({ status: 404 });
    await svc.restore(p.id, 'admin-1');
    expect(await seen()).toHaveLength(1);
  });

  it('danh sách cần kiểm: chưa kiểm đứng đầu, rồi quá hạn lâu nhất; không có địa điểm còn hạn hay đã xoá', async () => {
    const [old, recent, fresh, none, gone] = await Promise.all(['old', 'recent', 'fresh', 'none', 'gone'].map((s) => svc.create(dto(s), 'admin-1')));
    for (const p of [old, recent, fresh, gone]) await svc.check(p!.id, 30, 'admin-1');
    const ago = (d: number) => new Date(Date.now() - d * 86_400_000);
    await prisma.place.update({ where: { id: old!.id }, data: { expiresAt: ago(20) } });
    await prisma.place.update({ where: { id: recent!.id }, data: { expiresAt: ago(2) } });
    await prisma.place.update({ where: { id: gone!.id }, data: { expiresAt: ago(5) } });
    await svc.remove(gone!.id, 'admin-1');
    const out = await svc.adminList({ page: 1, limit: 100, view: 'due' });
    expect(out.data.map((p) => p.id).filter((id) => [old, recent, fresh, none, gone].some((p) => p!.id === id))).toEqual([none!.id, old!.id, recent!.id]);
  });

  it('hai người cùng tạo một slug: một người thành công, một người nhận 409; slug đã xoá vẫn giữ chỗ', async () => {
    const r = await Promise.allSettled([svc.create(dto('trung'), 'a'), svc.create(dto('trung'), 'b')]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(r.find((x) => x.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    const row = await prisma.place.findUniqueOrThrow({ where: { slug: 'plc-trung' } });
    await svc.remove(row.id, 'a');
    await expect(svc.create(dto('trung'), 'a')).rejects.toMatchObject({ status: 409 });
  });

  it('bảng places không có cột nào cho dữ liệu của Google; cờ do migration tạo đang tắt', async () => {
    const cols = await prisma.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'places'`;
    expect(cols.length).toBeGreaterThan(0);
    expect(cols.map((c) => c.column_name).filter((c) => /rating|review|star|openNow|attribution/i.test(c))).toEqual([]);
    expect((await prisma.systemConfig.findUnique({ where: { key: 'articles.places_enabled' } }))?.value).toBe(false);
  });
});
