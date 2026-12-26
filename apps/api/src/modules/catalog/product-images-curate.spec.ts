import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { publicImages } from '../../common/public-image';
import { mergePancakeImages } from '../integrations/pancake/pancake-media';
import { parseCuratePlan, runCuration, type CuratePlan, type CurateStore } from './product-images-curate';
import { openBackup, restoreFromBackup } from './product-images-import.core';
import { PRODUCT_IMAGES_LIMIT, type WpHttp } from './wp-image-sync.core';

const png = (r: number) => sharp({ create: { width: 40, height: 30, channels: 3, background: { r, g: 9, b: 9 } } }).png().toBuffer();
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const NEW = 'https://blog.tubutree.com/wp-content/uploads/a.png';
const [P1, P2, P3] = [1, 2, 3].map((n) => `https://content.pancake.vn/${n}.jpg`) as [string, string, string];

interface Row { id: string; slug: string; name: string; isActive: boolean; storefrontId: string | null; images: string[]; thumbnail: string | null; pancakeId: string | null; pancakeImages: string[]; mssEnrichment: { state: string; imagesOverride: boolean } | null }
const row = (over: Partial<Row> = {}): Row => ({ id: 'p1', slug: 'mon-1', name: 'Món 1', isActive: true, storefrontId: null, images: [P1, P2, P3], thumbnail: P1, pancakeId: 'x1', pancakeImages: [P1, P2, P3], mssEnrichment: null, ...over });

function memoryStore(rows: Row[]) {
  const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  const updateMany = jest.fn(async ({ where, data }: { where: { id: string; images: { equals: string[] } }; data: Partial<Row> }) => {
    const hit = rows.find((r) => r.id === where.id && r.storefrontId === null && same(r.images, where.images.equals));
    if (hit) Object.assign(hit, data);
    return { count: hit ? 1 : 0 };
  });
  const findUnique = async ({ where }: { where: Partial<Row> }) => {
    const hit = rows.find((r) => r.id === where.id || r.slug === where.slug);
    return hit ? { ...hit, images: [...hit.images] } : null;
  };
  return { store: { product: { updateMany, findUnique } } as unknown as CurateStore, updateMany };
}

let dir: string;
let body: Buffer;
let http: jest.MockedFunction<WpHttp>;
let plan: CuratePlan;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tubu-curate-'));
  body = await png(10);
  http = jest.fn<ReturnType<WpHttp>, Parameters<WpHttp>>(async () => ({ status: 200, contentType: 'image/png', body }));
  plan = { version: 1, items: [{ slug: 'mon-1', name: 'Món 1', batch: 1, current: [P1, P2, P3], final: [{ url: NEW, sha256: sha(body) }, { keep: 3 }] }] };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

let nth = 0;
const run = (store: CurateStore, apply: boolean) => {
  const backup = apply ? openBackup(join(dir, `b${(nth += 1)}.jsonl`)) : null;
  return runCuration(store, plan.items, { http, apply, backup, log: () => undefined });
};

describe('parseCuratePlan', () => {
  const bad = (patch: (item: Record<string, unknown>, p: { version: number; items: unknown[] }) => void) => {
    const copy = JSON.parse(JSON.stringify(plan));
    patch(copy.items[0], copy);
    return () => parseCuratePlan(copy);
  };

  it('nhận tệp đúng khuôn', () => expect(parseCuratePlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan));

  it('không cho món nào về 0 ảnh', () => expect(bad((i) => { i.final = []; })).toThrow(/mất hết ảnh/));

  it.each([
    'http://blog.tubutree.com/a.png',
    'https://blog.tubutree.com.la.vn/a.png',
    'https://u:p@blog.tubutree.com/a.png',
    'https://blog.tubutree.com:8443/a.png',
    'https://shopee.vn/a.png',
  ])('từ chối ảnh ngoài nguồn: %s', (url) => expect(bad((i) => { i.final = [{ url, sha256: 'a'.repeat(64) }]; })).toThrow(/nguồn/));

  it('từ chối tệp hỏng', () => {
    expect(bad((_i, p) => { p.version = 2; })).toThrow(/phiên bản/);
    expect(bad((_i, p) => { p.items = []; })).toThrow(/không có món/);
    expect(bad((i, p) => { p.items.push(i); })).toThrow(/hai lần/);
    expect(bad((i) => { i.batch = 0; })).toThrow(/batch/);
    expect(bad((i) => { delete i.current; })).toThrow(/lúc duyệt/);
    expect(bad((i) => { i.final = [{ keep: 4 }]; })).toThrow(/keep/);
    expect(bad((i) => { i.final = [{ keep: 1 }, { keep: 1 }]; })).toThrow(/lặp/);
    expect(bad((i) => { i.final = [{ keep: 1 }, { keep: 2 }, { keep: 3 }]; })).toThrow(/không có gì/);
    expect(bad((i) => { i.final = [{ url: NEW }]; })).toThrow(/sha256/);
    expect(bad((i) => { i.final = Array.from({ length: PRODUCT_IMAGES_LIMIT + 1 }, (_, n) => ({ url: NEW, sha256: String(n).repeat(64) })); })).toThrow(/tối đa/);
  });
});

describe('runCuration', () => {
  it('chạy khô: báo gỡ, thêm và ảnh Pancake còn giữ; không ghi', async () => {
    const { store, updateMany } = memoryStore([row()]);
    expect(await run(store, false)).toEqual([{ slug: 'mon-1', status: 'WOULD_CHANGE', removed: 2, added: 1, after: 2, notes: ['2 ảnh gỡ vẫn còn bên Pancake'] }]);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('ghi đúng thứ tự cuối, đổi ảnh đại diện, chạy lại thì bỏ qua, hoàn tác trả đủ', async () => {
    const rows = [row()];
    const { store } = memoryStore(rows);
    expect(await run(store, true)).toMatchObject([{ status: 'CHANGED', after: 2 }]);
    const file = join(dir, `b${nth}.jsonl`);
    expect(rows[0]!.images).toEqual([expect.stringMatching(/^data:image\/webp;base64,/), P3]);
    expect(rows[0]!.thumbnail).toMatch(/^\/public-image\/product\/p1\/0\?v=/);
    expect(await run(store, true)).toEqual([{ slug: 'mon-1', status: 'SKIPPED', reason: 'IMAGES_CHANGED' }]);
    expect(await restoreFromBackup(store, file, { apply: true, force: false })).toMatchObject([{ status: 'RESTORED' }]);
    expect(rows[0]).toEqual(row());
  });

  it('ảnh sau khi ghi đứng yên qua đồng bộ Pancake', async () => {
    const rows = [row()];
    await run(memoryStore(rows).store, true);
    const { images, pancakeImages } = rows[0]!;
    expect(images).toHaveLength(2);
    expect(mergePancakeImages(pancakeImages, pancakeImages, images).images).toEqual(images);
  });

  it('chỉ xếp lại thứ tự cũng ghi', async () => {
    plan.items[0]!.final = [{ keep: 2 }, { keep: 1 }, { keep: 3 }];
    const rows = [row()];
    expect(await run(memoryStore(rows).store, true)).toMatchObject([{ status: 'CHANGED', removed: 0, added: 0 }]);
    expect(rows[0]).toMatchObject({ images: [P2, P1, P3], thumbnail: P2 });
    expect(http).not.toHaveBeenCalled();
  });

  it('ảnh base64 đang lưu so theo đường dẫn công khai có mã nội dung', async () => {
    const data = `data:image/png;base64,${(await png(50)).toString('base64')}`;
    plan.items[0]!.current = publicImages('product', 'p1', [data]);
    plan.items[0]!.final = [{ url: NEW, sha256: sha(body) }, { keep: 1 }];
    const rows = [row({ images: [data], thumbnail: null })];
    expect(await run(memoryStore(rows).store, true)).toMatchObject([{ status: 'CHANGED' }]);
    expect(rows[0]!.images[1]).toBe(data);
    const other = `data:image/png;base64,${(await png(99)).toString('base64')}`;
    expect(await run(memoryStore([row({ images: [other] })]).store, true)).toMatchObject([{ reason: 'IMAGES_CHANGED' }]);
  });

  it('admin sửa ảnh đúng lúc đang tải: không ghi đè', async () => {
    const rows = [row()];
    http.mockImplementation(async () => {
      rows[0]!.images = [P1];
      return { status: 200, contentType: 'image/png', body };
    });
    expect(await run(memoryStore(rows).store, true)).toEqual([{ slug: 'mon-1', status: 'FAILED', reason: 'PRODUCT_CHANGED' }]);
    expect(rows[0]!.images).toEqual([P1]);
  });

  it('ảnh tải về khác bản đã duyệt hoặc mã lỗi: bỏ cả món, món khác vẫn chạy', async () => {
    plan.items.push({ ...plan.items[0]!, slug: 'mon-2', final: [{ keep: 1 }] });
    plan.items[0]!.final = [{ url: NEW, sha256: 'f'.repeat(64) }];
    const rows = [row(), row({ id: 'p2', slug: 'mon-2' })];
    expect(await run(memoryStore(rows).store, true)).toMatchObject([{ status: 'FAILED', reason: expect.stringContaining('khác bản đã duyệt') }, { status: 'CHANGED' }]);
    expect(rows[0]!.images).toEqual([P1, P2, P3]);
    http.mockResolvedValueOnce({ status: 404, contentType: 'text/html', body: Buffer.alloc(0) });
    expect((await run(memoryStore([row()]).store, true))[0]).toMatchObject({ status: 'FAILED', reason: expect.stringContaining('404') });
  });

  it.each([
    ['không có món', { slug: 'khac' }, 'PRODUCT_NOT_FOUND'],
    ['món đã tắt', { isActive: false }, 'PRODUCT_INACTIVE'],
    ['hàng đối tác', { storefrontId: 's1' }, 'PARTNER_OWNED'],
    ['ảnh đổi thứ tự sau lúc duyệt', { images: [P2, P1, P3] }, 'IMAGES_CHANGED'],
  ])('%s: bỏ qua, không tải ảnh', async (_n, over, reason) => {
    expect(await run(memoryStore([row(over)]).store, true)).toEqual([{ slug: 'mon-1', status: 'SKIPPED', reason }]);
    expect(http).not.toHaveBeenCalled();
  });

  it('nhắc khi Pancake chưa có danh sách lần trước, hoặc MSS có ảnh riêng', async () => {
    const [r] = await run(memoryStore([row({ pancakeImages: [], mssEnrichment: { state: 'published', imagesOverride: true } })]).store, false);
    expect(r).toMatchObject({ notes: [expect.stringContaining('trả ảnh đã gỡ về'), expect.stringContaining('MSS')] });
  });

  it('ghi mà không có tệp sao lưu thì từ chối', async () => {
    await expect(runCuration(memoryStore([row()]).store, plan.items, { http, apply: true, backup: null, log: () => undefined })).rejects.toThrow(/sao lưu/);
  });
});
