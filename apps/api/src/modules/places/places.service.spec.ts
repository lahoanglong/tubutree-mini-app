import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { getMetadataStorage } from 'class-validator';
import { PLACE_EDITORIAL_FIELDS, PLACE_FIELD_SOURCE } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { CreatePlaceDto, UpdatePlaceDto } from './dto/place.dto';
import { EmptyPlaceLiveProvider, PLACE_LIVE_PROVIDER, type PlaceLiveProvider } from './place-live.provider';
import { PlacesService } from './places.service';

const DAY = 86_400_000;
const LEAK = 'RO_RI_TU_GOOGLE';
const row = (over: Record<string, unknown> = {}) => ({
  id: 'pl1',
  slug: 'cho-a',
  name: 'Chợ A',
  area: 'Đà Lạt',
  kind: 'Chợ',
  googlePlaceId: null as string | null,
  note: 'Mua buổi sáng.',
  photoUrl: null as string | null,
  openingHours: '5:00 đến 17:00' as string | null,
  checkedById: 'u1' as string | null,
  checkedAt: new Date(Date.now() - DAY) as Date | null,
  expiresAt: new Date(Date.now() + DAY) as Date | null,
  deletedAt: null as Date | null,
  createdById: 'u1',
  updatedById: 'u1',
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});
const dbError = (code: string) => Object.assign(new Error(code), { code });

async function setup(opts: { on?: unknown; rows?: unknown[] } = {}) {
  const rows = opts.rows ?? [row()];
  const prisma = {
    place: {
      findMany: jest.fn().mockResolvedValue(rows),
      count: jest.fn().mockResolvedValue(1),
      create: jest.fn(async (args: { data: object }) => row(args.data as Record<string, unknown>)),
      update: jest.fn(async (args: { where: object; data: object }) => row(args.data as Record<string, unknown>)),
    },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', fullName: 'Chị Lan' }]) },
  };
  const config = { get: jest.fn().mockResolvedValue(opts.on ?? true) };
  const live: PlaceLiveProvider = {
    name: LEAK,
    fetchLive: jest.fn().mockResolvedValue({ rating: 4.9, ratingCount: 999, openNow: true, reviews: [{ author: LEAK, text: LEAK }], attribution: LEAK }),
  };
  const mod = await Test.createTestingModule({
    providers: [PlacesService, { provide: PrismaService, useValue: prisma }, { provide: SystemConfigService, useValue: config }, { provide: PLACE_LIVE_PROVIDER, useValue: live }],
  }).compile();
  return { svc: mod.get(PlacesService), prisma, config, live };
}
const art = (bodyHtml: string) => ({ slug: 'bai', bodyHtml });
const CREATE = { slug: 'cho-a', name: 'Chợ A', area: 'Đà Lạt', kind: 'Chợ', note: 'Mua buổi sáng.' };

describe('PlacesService: thẻ địa điểm trong bài', () => {
  it('còn hạn: trả địa điểm, không báo cũ, không lộ trường nội bộ', async () => {
    const { svc } = await setup();
    const out = await svc.applyToArticle(art('<p>{{place:cho-a}}</p>'), 'cards');
    expect(out.places).toEqual([expect.objectContaining({ slug: 'cho-a', stale: false, openingHours: '5:00 đến 17:00' })]);
    expect(out.places![0]!.mapsUrl).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Chợ A, Đà Lạt')}`);
    for (const k of ['id', 'checkedById', 'googlePlaceId', 'expiresAt']) expect(out.places![0]).not.toHaveProperty(k);
  });

  it('có mã địa điểm Google thì nút mở đúng địa điểm đó', async () => {
    const { svc } = await setup({ rows: [row({ googlePlaceId: 'ChIJabcdefghij123' })] });
    const out = await svc.applyToArticle(art('<p>{{place:cho-a}}</p>'), 'cards');
    expect(out.places![0]!.mapsUrl).toContain('&query_place_id=ChIJabcdefghij123');
  });

  it('quá hạn: vẫn hiện, báo cũ kèm ngày kiểm gần nhất', async () => {
    const checkedAt = new Date(Date.now() - 100 * DAY);
    const { svc } = await setup({ rows: [row({ checkedAt, expiresAt: new Date(Date.now() - 1000) })] });
    const out = await svc.applyToArticle(art('<p>{{place:cho-a}}</p>'), 'cards');
    expect(out.places![0]).toMatchObject({ stale: true, checkedAt: checkedAt.toISOString() });
  });

  it('bị xoá hoặc chưa kiểm lần nào: truy vấn loại ra, thẻ biến mất', async () => {
    const { svc, prisma } = await setup({ rows: [] });
    const out = await svc.applyToArticle(art('<p>Trước</p><p>{{place:cho-a}}</p>'), 'cards');
    expect(prisma.place.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: { in: ['cho-a'] }, deletedAt: null, checkedAt: { not: null } } }));
    expect(out.bodyHtml).not.toContain('{{');
    expect(out.bodyHtml).toContain('Trước');
    expect(out.places).toEqual([]);
  });

  it('bài không có thẻ: trả đúng đối tượng cũ, không đọc cờ hay DB', async () => {
    const { svc, prisma, config } = await setup();
    const a = art('<p>Thường {{product:x}}</p>');
    expect(await svc.applyToArticle(a, 'cards')).toBe(a);
    expect(prisma.place.findMany).not.toHaveBeenCalled();
    expect(config.get).not.toHaveBeenCalled();
  });

  it.each([false, 'true', 1])('cờ không phải đúng true (%p): không đọc bảng, không có khoá places, khách không thấy ngoặc nhọn', async (on) => {
    const { svc, prisma } = await setup({ on });
    const out = await svc.applyToArticle(art('<p>A</p><p>{{place:cho-a}}</p>'), 'cards');
    expect(prisma.place.findMany).not.toHaveBeenCalled();
    expect(out).not.toHaveProperty('places');
    expect(out.bodyHtml).not.toContain('{{place');
  });

  it('chế độ chữ không trả khoá places', async () => {
    const { svc } = await setup();
    const out = await svc.applyToArticle(art('<p>{{place:cho-a}}</p>'), 'text');
    expect(out).not.toHaveProperty('places');
    expect(out.bodyHtml).toContain('<h3>Chợ A</h3>');
  });
});

describe('PlacesService: quản trị', () => {
  it('cờ tắt: mọi việc 404, không đọc ghi DB', async () => {
    const { svc, prisma } = await setup({ on: false });
    const jobs = [
      svc.adminList({ page: 1, limit: 20, view: 'all' }),
      svc.create(CREATE, 'u1'),
      svc.update('pl1', {}, 'u1'),
      svc.check('pl1', 90, 'u1'),
      svc.remove('pl1', 'u1'),
      svc.restore('pl1', 'u1'),
    ];
    for (const r of await Promise.allSettled(jobs)) expect((r as PromiseRejectedResult).reason).toBeInstanceOf(NotFoundException);
    for (const fn of Object.values(prisma.place)) expect(fn).not.toHaveBeenCalled();
  });

  it('danh sách cần kiểm lại: quá hạn và chưa kiểm, cũ nhất trước; tên người kiểm lấy một lượt', async () => {
    const { svc, prisma } = await setup({ rows: [row({ expiresAt: new Date(0) }), row({ id: 'pl2', slug: 'b', checkedAt: null, expiresAt: null, checkedById: null })] });
    const out = await svc.adminList({ page: 1, limit: 20, view: 'due' });
    const arg = prisma.place.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ deletedAt: null, OR: [{ expiresAt: null }, { expiresAt: { lte: expect.any(Date) } }] });
    expect(arg.orderBy[0]).toEqual({ expiresAt: { sort: 'asc', nulls: 'first' } });
    expect(out.data.map((r) => [r.status, r.checkedByName])).toEqual([
      ['due', 'Chị Lan'],
      ['unchecked', null],
    ]);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
  });

  it('kiểm: đặt ngày kiểm, hạn và người kiểm', async () => {
    const { svc, prisma } = await setup();
    await svc.check('pl1', 30, 'u9');
    const { where, data } = prisma.place.update.mock.calls[0]![0] as { where: object; data: { checkedAt: Date; expiresAt: Date; checkedById: string } };
    expect(where).toEqual({ id: 'pl1', deletedAt: null });
    expect(data.checkedById).toBe('u9');
    expect(data.expiresAt.getTime() - data.checkedAt.getTime()).toBe(30 * DAY);
  });

  it('tạo mới chưa tính là đã kiểm', async () => {
    const { svc, prisma } = await setup();
    await svc.create(CREATE, 'u1');
    const { data } = prisma.place.create.mock.calls[0]![0];
    expect(data).not.toHaveProperty('checkedAt');
    expect(data).toMatchObject({ slug: 'cho-a', createdById: 'u1', updatedById: 'u1' });
  });

  it('chữ hứa chữa bệnh bị chặn; slug sai khuôn bị chặn', async () => {
    const { svc } = await setup();
    await expect(svc.create({ ...CREATE, note: 'Rau ở đây chữa ung thư.' }, 'u1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create({ ...CREATE, slug: 'Sai Khuôn' }, 'u1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    { area: 'Số 12 Phan Đình Phùng, Phường 2, Đà Lạt' },
    { area: 'Số 1 Trần Phú, Đà Lạt' },
    { area: 'Đông Hà, Quảng Trị' },
    { name: 'Cửa hàng dâu tây Đà Lạt' },
    { note: 'Đi cổng số 1, gửi xe bên trái.' },
    { note: 'Hẻm số 15, cạnh tiệm sửa chữa xe.' },
  ])('địa chỉ và tên thật không bị chặn nhầm: %j', async (over) => {
    const { svc } = await setup();
    await expect(svc.create({ ...CREATE, ...over }, 'u1')).resolves.toMatchObject(over);
  });

  it('tên có chữ nhạy cảm: phải xác nhận đúng câu mới lưu được; ghi chú thì không xác nhận để qua được', async () => {
    const { svc } = await setup();
    const name = 'Nhà vườn Số Một';
    await expect(svc.create({ ...CREATE, name }, 'u1')).rejects.toThrow(/Còn chữ cần xác nhận/);
    await expect(svc.create({ ...CREATE, name, warnAck: [name.toLowerCase()] }, 'u1')).resolves.toMatchObject({ name });
    const note = 'Vườn dâu số 1 Đà Lạt.';
    await expect(svc.create({ ...CREATE, note, warnAck: [note.toLowerCase()] }, 'u1')).rejects.toThrow(/Ghi chú có chữ không được dùng/);
  });

  it.each([
    'https://lh3.googleusercontent.com/p/x',
    'https://streetviewpixels-pa.googleapis.com/v1/x',
    'https://maps.google.com/x.jpg',
    'https://www.google.com.vn/x.jpg',
    'https://lh5.ggpht.com/x',
    'http://img.test/a.jpg',
    '/a.jpg',
  ])('ảnh %s bị từ chối (chỉ ảnh Tubu tự chụp, https)', async (photoUrl) => {
    const { svc } = await setup();
    await expect(svc.create({ ...CREATE, photoUrl }, 'u1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('trùng slug 409; sửa hoặc xoá địa điểm không còn thì 404', async () => {
    const { svc, prisma } = await setup();
    prisma.place.create.mockRejectedValueOnce(dbError('P2002'));
    await expect(svc.create(CREATE, 'u1')).rejects.toBeInstanceOf(ConflictException);
    prisma.place.update.mockRejectedValueOnce(dbError('P2025')).mockRejectedValueOnce(dbError('P2025'));
    await expect(svc.update('x', { name: 'B' }, 'u1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.remove('x', 'u1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('không trường nào nhận nội dung từ nhà cung cấp', () => {
  const liveKeys = Object.entries(PLACE_FIELD_SOURCE)
    .filter(([, source]) => source === 'live')
    .map(([key]) => key);
  const SYSTEM = ['id', 'slug', 'checkedById', 'checkedAt', 'expiresAt', 'deletedAt', 'createdById', 'updatedById', 'createdAt', 'updatedAt'];

  it('mọi cột của bảng places là cột kỹ thuật hoặc khai nguồn biên tập; không cột nào là trường hiển thị trực tiếp', () => {
    const cols = Prisma.dmmf.datamodel.models.find((m) => m.name === 'Place')!.fields.map((f) => f.name);
    expect([...cols].sort()).toEqual([...SYSTEM, ...PLACE_EDITORIAL_FIELDS].sort());
    expect(liveKeys.length).toBeGreaterThan(0);
    for (const k of liveKeys) expect(cols).not.toContain(k);
  });

  it('DTO tạo và sửa không có ô nào cho trường hiển thị trực tiếp', () => {
    for (const cls of [CreatePlaceDto, UpdatePlaceDto]) {
      const props = getMetadataStorage()
        .getTargetValidationMetadatas(cls, '', true, false)
        .map((m) => m.propertyName);
      expect(props).toContain('note');
      for (const k of liveKeys) expect(props).not.toContain(k);
    }
  });

  it('nhà cung cấp có trả điểm sao và đánh giá thì API công khai, quản trị và lệnh ghi vẫn không có', async () => {
    const { svc, prisma, live } = await setup();
    const outs = [
      await svc.applyToArticle(art('<p>{{place:cho-a}}</p>'), 'cards'),
      await svc.applyToArticle(art('<p>{{place:cho-a}}</p>'), 'text'),
      await svc.adminList({ page: 1, limit: 20, view: 'all' }),
      await svc.create(CREATE, 'u1'),
      await svc.update('pl1', { note: 'Mới.' }, 'u1'),
      await svc.check('pl1', 90, 'u1'),
    ];
    const seen = JSON.stringify([outs, prisma.place.create.mock.calls, prisma.place.update.mock.calls]);
    expect(seen).not.toContain(LEAK);
    for (const k of liveKeys) expect(seen).not.toContain(`"${k}"`);
    expect(live.fetchLive).not.toHaveBeenCalled();
  });

  it('bản rỗng luôn trả không có dữ liệu', async () => {
    expect(await new EmptyPlaceLiveProvider().fetchLive()).toBeNull();
  });

  it('ngoài module places, không mã API nào chạm nhà cung cấp (bài viết, AI, SEO)', () => {
    const root = join(__dirname, '..', '..');
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
    const users = walk(root)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .filter((f) => /PLACE_LIVE_PROVIDER|PlaceLiveProvider|place-live\.provider/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1))
      .sort();
    expect(users).toEqual(['modules/places/place-live.provider.ts', 'modules/places/places.module.ts']);
  });
});
