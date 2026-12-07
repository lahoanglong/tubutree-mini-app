import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { storedThumbnailFor } from '../../common/public-image';
import { DbTargetError, exitCodeFor, guardDbTarget, guardedPrismaOptions } from '../../common/db-target-guard';
import { applyPlan, buildPlan, openBackup, parseImportArgs, planTable, restoreFromBackup, runImport, scanImageDir, scanImageDirReport, type ImportStore } from './product-images-import.core';
import { encodeWpImage, PRODUCT_IMAGES_LIMIT } from './wp-image-sync.core';

const png = (r: number, g: number, b: number, w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } }).png().toBuffer();
const jpg = (r: number, g: number, b: number) => sharp({ create: { width: 40, height: 30, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();
const webp = (r: number, g: number, b: number) => sharp({ create: { width: 40, height: 30, channels: 3, background: { r, g, b } } }).webp().toBuffer();

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tubu-img-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (sku: string, name: string, data: Buffer | string) => {
  mkdirSync(join(root, sku), { recursive: true });
  writeFileSync(join(root, sku, name), data);
};

interface FakeProduct { id: string; name: string; isActive: boolean; storefrontId: string | null; images: string[]; thumbnail: string | null }
interface FakeVariation { sku: string; isActive: boolean; product: FakeProduct }
const product = (id: string, over: Partial<FakeProduct> = {}): FakeProduct => ({ id, name: `Sản phẩm ${id}`, isActive: true, storefrontId: null, images: [], thumbnail: null, ...over });

function fakeStore(vars: FakeVariation[]) {
  const writes: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
  const store = {
    variation: { findUnique: jest.fn(async ({ where }: { where: { sku: string } }) => vars.find((v) => v.sku === where.sku) ?? null) },
    product: {
      updateMany: jest.fn(async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        writes.push(args);
        return { count: 1 };
      }),
    },
  };
  return { store: store as unknown as ImportStore, writes, raw: store };
}
const variation = (sku: string, p: FakeProduct, over: Partial<FakeVariation> = {}): FakeVariation => ({ sku, isActive: true, product: p, ...over });

describe('parseImportArgs', () => {
  it('thư mục theo vị trí hoặc --dir=, cờ apply/replace/confirm-db', () => {
    expect(parseImportArgs(['/x'])).toMatchObject({ dir: '/x', apply: false, replace: false, confirmDb: null });
    expect(parseImportArgs(['--dir=/y', '--apply', '--replace', '--confirm-db=u@h:5432/db'])).toMatchObject({ dir: '/y', apply: true, replace: true, confirmDb: 'u@h:5432/db' });
  });
});

describe('script dùng cổng DB chung (chi tiết cổng ở db-target-guard.spec.ts)', () => {
  it('--apply cần --confirm-db đúng nhãn của cổng, thoát mã 2; dry-run qua; Prisma nhận đúng URL đã kiểm', () => {
    const url = 'postgresql://tubu:p@localhost:5432/tubutree';
    const bad = (() => { try { guardDbTarget(url, { apply: true, confirmDb: undefined }); } catch (e) { return e; } })();
    expect(bad).toBeInstanceOf(DbTargetError);
    expect(exitCodeFor(bad)).toBe(2);
    expect(String((bad as Error).message)).toContain('--confirm-db=tubu@localhost:5432/tubutree');
    const t = guardDbTarget(url, { apply: true, confirmDb: 'tubu@localhost:5432/tubutree' });
    expect(guardedPrismaOptions(t)).toEqual({ datasources: { db: { url } } });
    expect(() => guardDbTarget(url, { apply: false })).not.toThrow();
  });
});

describe('scanImageDir', () => {
  it('sắp ảnh theo SỐ (10 sau 9), nhận jpg/jpeg/png/webp, bỏ tệp sai tên', async () => {
    put('SKU-A', '10.png', await png(1, 2, 3));
    put('SKU-A', '2.jpg', await jpg(1, 2, 3));
    put('SKU-A', '9.webp', await webp(1, 2, 3));
    put('SKU-A', '1.JPEG', await jpg(4, 5, 6));
    put('SKU-A', 'anh-bia.png', 'x');
    put('SKU-A', '3.gif', 'x');
    const [folder] = scanImageDir(root);
    expect(folder!.sku).toBe('SKU-A');
    expect(folder!.images.map((i) => i.n)).toEqual([1, 2, 9, 10]);
    expect(folder!.ignored).toEqual(['3.gif', 'anh-bia.png']);
  });
});

describe('buildPlan: kiểm SKU và tệp', () => {
  it('SKU lạ, biến thể tắt, sản phẩm tắt, sản phẩm đối tác: BỎ QUA đúng lý do', async () => {
    for (const s of ['LA', 'VOFF', 'POFF', 'PARTNER']) put(s, '1.png', await png(9, 9, 9));
    const { store, writes } = fakeStore([
      variation('VOFF', product('p1'), { isActive: false }),
      variation('POFF', product('p2', { isActive: false })),
      variation('PARTNER', product('p3', { storefrontId: 'sf1' })),
    ]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(Object.fromEntries(rows.map((r) => [r.sku, r.skipped]))).toEqual({ LA: 'SKU_NOT_FOUND', VOFF: 'VARIATION_INACTIVE', POFF: 'PRODUCT_INACTIVE', PARTNER: 'PARTNER_OWNED' });
    expect((await applyPlan(store, rows)).every((r) => r.status === 'SKIPPED')).toBe(true);
    expect(writes).toHaveLength(0);
  });

  it('tệp không phải ảnh (đuôi giả), tệp quá nặng, ảnh quá nhiều điểm ảnh: ghi vào problems, ảnh tốt vẫn vào', async () => {
    put('S1', '1.png', await png(10, 20, 30));
    put('S1', '2.jpg', 'đây là chữ, không phải ảnh');
    put('S1', '3.png', Buffer.alloc(8 * 1024 * 1024 + 1, 1));
    put('S1', '4.png', await sharp({ create: { width: 5000, height: 4000, channels: 3, background: { r: 1, g: 1, b: 1 } } }).png().toBuffer());
    const { store } = fakeStore([variation('S1', product('p1'))]);
    const [row] = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(row!.added).toBe(1);
    expect(row!.problems.some((p) => p.startsWith('2:') && /không phải ảnh/.test(p))).toBe(true);
    expect(row!.problems.some((p) => p.startsWith('3:') && /vượt/.test(p))).toBe(true);
    expect(row!.problems.some((p) => p.startsWith('4:'))).toBe(true);
  });

  it('thư mục SKU toàn tệp hỏng: ALL_FILES_BAD; thư mục rỗng: NO_IMAGES', async () => {
    put('BAD', '1.png', 'không phải ảnh');
    mkdirSync(join(root, 'EMPTY'));
    const { store } = fakeStore([variation('BAD', product('p1')), variation('EMPTY', product('p2'))]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(Object.fromEntries(rows.map((r) => [r.sku, r.skipped]))).toEqual({ BAD: 'ALL_FILES_BAD', EMPTY: 'NO_IMAGES' });
  });

  it('hai SKU cùng một sản phẩm: chỉ SKU đầu (theo tên) được xét, SKU sau DUPLICATE_PRODUCT', async () => {
    put('A1', '1.png', await png(1, 1, 1));
    put('A2', '1.png', await png(2, 2, 2));
    const p = product('p1');
    const { store } = fakeStore([variation('A1', p), variation('A2', p)]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(rows.map((r) => r.skipped)).toEqual([null, 'DUPLICATE_PRODUCT']);
  });
});

describe('buildPlan + applyPlan: thêm / thay / trần / trùng', () => {
  it('mặc định NỐI THÊM, không xoá ảnh cũ, ảnh đại diện giữ nguyên khi ảnh đầu không đổi', async () => {
    const old = (await encodeWpImage(await png(200, 0, 0))).dataUrl;
    const p = product('p1', { images: [old], thumbnail: 'giữ-nguyên' });
    put('S1', '1.png', await png(0, 200, 0));
    put('S1', '2.png', await png(0, 0, 200));
    const { store, writes } = fakeStore([variation('S1', p)]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(rows[0]).toMatchObject({ added: 2, replaced: 0, before: 1, after: 3, thumbnailChanges: false });
    expect(rows[0]!.finalImages[0]).toBe(old);
    expect((await applyPlan(store, rows))[0]).toEqual({ sku: 'S1', status: 'APPLIED' });
    expect(writes).toHaveLength(1);
    expect(writes[0]!.where).toEqual({ id: 'p1', storefrontId: null, images: { equals: [old] } });
    expect(Object.keys(writes[0]!.data)).toEqual(['images']);
    expect((writes[0]!.data.images as string[]).length).toBe(3);
  });

  it('sản phẩm chưa có ảnh: ảnh đầu thành ảnh đại diện', async () => {
    put('S1', '1.png', await png(0, 200, 0));
    const { store, writes } = fakeStore([variation('S1', product('p1'))]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(rows[0]!.thumbnailChanges).toBe(true);
    await applyPlan(store, rows);
    expect(writes[0]!.data.thumbnail).toBe(storedThumbnailFor('p1', rows[0]!.finalImages[0]));
  });

  it('--replace thay hết ảnh cũ và đổi ảnh đại diện', async () => {
    const old = (await encodeWpImage(await png(200, 0, 0))).dataUrl;
    put('S1', '1.png', await png(0, 200, 0));
    const { store, writes } = fakeStore([variation('S1', product('p1', { images: [old, old + 'x'], thumbnail: 't' }))]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: true });
    expect(rows[0]).toMatchObject({ added: 1, replaced: 2, before: 2, after: 1, thumbnailChanges: true });
    await applyPlan(store, rows);
    expect((writes[0]!.data.images as string[]).length).toBe(1);
    expect(writes[0]!.data.images).not.toContain(old);
  });

  it('ảnh trùng ảnh đã có và trùng nhau trong thư mục bị bỏ (không ghi thừa, không ghi gì nếu không còn ảnh mới)', async () => {
    const same = await png(5, 6, 7);
    const old = (await encodeWpImage(same)).dataUrl;
    put('S1', '1.png', same);
    put('S1', '2.png', same);
    const { store, writes } = fakeStore([variation('S1', product('p1', { images: [old], thumbnail: 't' }))]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(rows[0]).toMatchObject({ added: 0, dropped: 2, after: 1 });
    expect((await applyPlan(store, rows))[0]).toMatchObject({ status: 'SKIPPED', reason: 'NOTHING_TO_CHANGE' });
    expect(writes).toHaveLength(0);
  });

  it('trần 8 ảnh mỗi sản phẩm: thừa bị bỏ và báo', async () => {
    for (let i = 1; i <= 10; i += 1) put('S1', `${i}.png`, await png(i * 20, 0, 0));
    const { store } = fakeStore([variation('S1', product('p1'))]);
    const [row] = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(row!.after).toBe(PRODUCT_IMAGES_LIMIT);
    expect(row!.added).toBe(PRODUCT_IMAGES_LIMIT);
    expect(row!.problems.some((p) => /vượt trần 8/.test(p))).toBe(true);
  });

  it('alt từ tên sản phẩm: một ảnh = "Tên", nhiều ảnh = "Tên — ảnh i"', async () => {
    put('ONE', '1.png', await png(1, 2, 3));
    put('TWO', '1.png', await png(4, 5, 6));
    put('TWO', '2.png', await png(7, 8, 9));
    const { store } = fakeStore([variation('ONE', product('p1', { name: 'Gel rửa chén' })), variation('TWO', product('p2', { name: 'Nước lau sàn' }))]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(rows[0]!.alts).toEqual(['Gel rửa chén']);
    expect(rows[1]!.alts).toEqual(['Nước lau sàn — ảnh 1', 'Nước lau sàn — ảnh 2']);
  });

  it('bảng kế hoạch: một dòng mỗi SKU, có THÊM/THAY/BỎ QUA', async () => {
    put('A', '1.png', await png(1, 2, 3));
    put('B', '1.png', await png(4, 5, 6));
    const { store } = fakeStore([variation('A', product('p1', { name: 'Sp A' }))]);
    const table = planTable(await buildPlan(store, scanImageDir(root), { replace: false }));
    expect(table.split('\n')).toHaveLength(3);
    expect(table).toContain('A | Sp A | 0 | 1 | 0 | 1 | THÊM');
    expect(table).toContain('B | - | 0 | 0 | 0 | 0 | BỎ QUA (SKU_NOT_FOUND)');
  });

  it('apply: updateMany không khớp (sản phẩm đổi sang đối tác giữa chừng) → FAILED, không ném', async () => {
    put('S1', '1.png', await png(1, 2, 3));
    const { store, raw } = fakeStore([variation('S1', product('p1'))]);
    raw.product.updateMany.mockResolvedValueOnce({ count: 0 });
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    expect((await applyPlan(store, rows))[0]).toMatchObject({ status: 'FAILED', reason: 'PRODUCT_CHANGED' });
  });

  it('dry-run (chỉ buildPlan) không bao giờ gọi updateMany', async () => {
    put('S1', '1.png', await png(1, 2, 3));
    const { store, raw } = fakeStore([variation('S1', product('p1'))]);
    await buildPlan(store, scanImageDir(root), { replace: true });
    expect(raw.product.updateMany).not.toHaveBeenCalled();
  });
});

/** Kho giả CÓ trạng thái: updateMany đánh giá `where` (id, storefrontId, images.equals, thumbnail) như Postgres, nên chặn ghi đè được thử thật. */
function statefulStore(vars: FakeVariation[]) {
  const calls: string[] = [];
  const writes: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
  const byId = new Map(vars.map((v) => [v.product.id, v.product]));
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const store = {
    variation: {
      findUnique: jest.fn(async ({ where }: { where: { sku: string } }) => {
        calls.push(`find:${where.sku}`);
        const v = vars.find((x) => x.sku === where.sku);
        return v ? { ...v, product: { ...v.product, images: [...v.product.images] } } : null;
      }),
    },
    product: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const pr = byId.get(where.id);
        return pr ? { id: pr.id, images: [...pr.images], thumbnail: pr.thumbnail } : null;
      }),
      updateMany: jest.fn(async (args: { where: { id: string; storefrontId: null; images?: { equals: string[] }; thumbnail?: string | null }; data: { images?: string[]; thumbnail?: string | null } }) => {
        const pr = byId.get(args.where.id);
        const ok = pr && pr.storefrontId === args.where.storefrontId
          && (args.where.images === undefined || same(pr.images, args.where.images.equals))
          && (!('thumbnail' in args.where) || pr.thumbnail === args.where.thumbnail);
        if (!ok) return { count: 0 };
        calls.push(`write:${pr.id}`);
        writes.push(args);
        if (args.data.images) pr.images = [...args.data.images];
        if ('thumbnail' in args.data) pr.thumbnail = args.data.thumbnail ?? null;
        return { count: 1 };
      }),
    },
  };
  return { store: store as unknown as ImportStore, calls, writes, byId };
}

describe('ảnh đại diện: không ghi đè khi thiếu --replace', () => {
  it('sản phẩm chưa có ảnh nhưng đã có thumbnail (nguồn khác): thumbnail GIỮ NGUYÊN, dry-run nói rõ', async () => {
    put('S1', '1.png', await png(0, 200, 0));
    const { store, writes } = statefulStore([variation('S1', product('p1', { images: [], thumbnail: 'https://nguon-khac/anh.jpg' }))]);
    const [row] = await buildPlan(store, scanImageDir(root), { replace: false });
    expect(row).toMatchObject({ added: 1, thumbnailChanges: false, thumbnailKept: true });
    expect(planTable([row!])).toContain('đại diện: giữ');
    await applyPlan(store, [row!]);
    expect(Object.keys(writes[0]!.data)).toEqual(['images']);
  });

  it('có --replace thì đổi thumbnail, bảng nói "đại diện: đổi"; chưa có thumbnail thì cũng đặt theo ảnh đầu', async () => {
    put('S1', '1.png', await png(0, 200, 0));
    put('S2', '1.png', await png(0, 0, 200));
    const { store } = statefulStore([variation('S1', product('p1', { images: ['a'], thumbnail: 't' })), variation('S2', product('p2', { images: [], thumbnail: null }))]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: true });
    expect(rows[0]).toMatchObject({ thumbnailChanges: true, thumbnailKept: false });
    expect(planTable(rows)).toContain('đại diện: đổi');
    const [noReplace] = await buildPlan(store, scanImageDir(root).slice(1), { replace: false });
    expect(noReplace).toMatchObject({ thumbnailChanges: true });
  });
});

describe('khoá chống ghi đè: ảnh phải chưa đổi kể từ lúc lập kế hoạch', () => {
  it('updateMany mang images.equals = ảnh cũ lúc lập kế hoạch (và thumbnail cũ khi cũng ghi thumbnail)', async () => {
    put('S1', '1.png', await png(0, 200, 0));
    const { store, writes } = statefulStore([variation('S1', product('p1', { images: [], thumbnail: null }))]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: false });
    await applyPlan(store, rows);
    expect(writes[0]!.where).toEqual({ id: 'p1', storefrontId: null, images: { equals: [] }, thumbnail: null });
  });

  it('admin sửa ảnh giữa lúc lập kế hoạch và lúc ghi → PRODUCT_CHANGED, ảnh của admin còn nguyên', async () => {
    put('S1', '1.png', await png(0, 200, 0));
    const p = product('p1', { images: ['cũ'], thumbnail: 'cũ' });
    const { store, byId } = statefulStore([variation('S1', p)]);
    const rows = await buildPlan(store, scanImageDir(root), { replace: true });
    byId.get('p1')!.images = ['admin-vừa-sửa'];
    expect((await applyPlan(store, rows))[0]).toMatchObject({ status: 'FAILED', reason: 'PRODUCT_CHANGED' });
    expect(byId.get('p1')!.images).toEqual(['admin-vừa-sửa']);
  });
});

describe('đường lùi: sao lưu ảnh cũ trước khi ghi, khôi phục bằng tệp', () => {
  it('tệp sao lưu có đủ productId, sku, ảnh cũ, thumbnail cũ, dấu ảnh mới và được ghi TRƯỚC updateMany', async () => {
    put('S1', '1.png', await png(0, 200, 0));
    const p = product('p1', { images: ['cũ1', 'cũ2'], thumbnail: 'tcũ' });
    const { store, byId } = statefulStore([variation('S1', p)]);
    const file = join(root, '..', `bak-${Date.now()}.jsonl`);
    const backup = openBackup(file);
    const rows = await buildPlan(store, scanImageDir(root), { replace: true });
    const order: string[] = [];
    const orig = (store as unknown as { product: { updateMany: jest.Mock } }).product.updateMany;
    orig.mockImplementationOnce(async () => { order.push(existsSync(file) && readFileSync(file, 'utf8').includes('"p1"') ? 'backup-first' : 'no-backup'); return { count: 1 }; });
    await applyPlan(store, rows, { backup });
    expect(order).toEqual(['backup-first']);
    const line = JSON.parse(readFileSync(file, 'utf8').trim().split('\n')[0]!);
    expect(line).toMatchObject({ productId: 'p1', sku: 'S1', images: ['cũ1', 'cũ2'], thumbnail: 'tcũ' });
    expect(typeof line.afterSha).toBe('string');
    rmSync(file);
    expect(byId.get('p1')).toBeDefined();
  });

  it('openBackup không ghi đè tệp có sẵn', () => {
    const file = join(root, 'có-sẵn.jsonl');
    writeFileSync(file, 'x');
    expect(() => openBackup(file)).toThrow(/đã có/);
    expect(readFileSync(file, 'utf8')).toBe('x');
  });

  it('khôi phục: trả lại ảnh + thumbnail cũ; dry-run không ghi; ảnh đã bị sửa sau lần nạp thì BỎ QUA trừ khi --force', async () => {
    put('S1', '1.png', await png(0, 200, 0));
    put('S2', '1.png', await png(0, 0, 200));
    const { store, byId } = statefulStore([variation('S1', product('p1', { images: ['cũ1'], thumbnail: 'tcũ' })), variation('S2', product('p2', { images: ['cũ2'], thumbnail: 'tcũ2' }))]);
    const file = join(root, '..', `bak2-${Date.now()}.jsonl`);
    const backup = openBackup(file);
    await applyPlan(store, await buildPlan(store, scanImageDir(root), { replace: true }), { backup });
    expect(byId.get('p1')!.images).not.toEqual(['cũ1']);
    byId.get('p2')!.images = ['admin-sửa-sau'];

    const dry = await restoreFromBackup(store, file, { apply: false, force: false });
    expect(dry.map((r) => r.status)).toEqual(['WOULD_RESTORE', 'CHANGED_SINCE']);
    expect(byId.get('p1')!.images).not.toEqual(['cũ1']);

    const done = await restoreFromBackup(store, file, { apply: true, force: false });
    expect(done.map((r) => r.status)).toEqual(['RESTORED', 'CHANGED_SINCE']);
    expect(byId.get('p1')).toMatchObject({ images: ['cũ1'], thumbnail: 'tcũ' });
    expect(byId.get('p2')!.images).toEqual(['admin-sửa-sau']);

    const again = await restoreFromBackup(store, file, { apply: true, force: false });
    expect(again[0]).toMatchObject({ status: 'ALREADY_ORIGINAL' });
    const forced = await restoreFromBackup(store, file, { apply: true, force: true });
    expect(forced[1]).toMatchObject({ status: 'RESTORED' });
    expect(byId.get('p2')).toMatchObject({ images: ['cũ2'], thumbnail: 'tcũ2' });
    rmSync(file);
  });
});

describe('báo tệp bị bỏ qua', () => {
  it('tệp lẻ và thư mục liên kết ở gốc được liệt kê; hai tệp cùng số vẫn sắp ổn định và có cảnh báo', async () => {
    put('S1', '1.jpg', await jpg(1, 2, 3));
    put('S1', '01.png', await png(1, 2, 3));
    writeFileSync(join(root, 'ghi-chu.txt'), 'x');
    mkdirSync(join(root, '_real'));
    symlinkSync(join(root, '_real'), join(root, 'S-LINK'));
    const report = scanImageDirReport(root);
    expect(report.ignoredTop.sort()).toEqual(['S-LINK', 'ghi-chu.txt']);
    const s1 = report.folders.find((f) => f.sku === 'S1')!;
    expect(s1.images.map((i) => i.file.split('/').pop())).toEqual(['01.png', '1.jpg']);
    expect(s1.duplicateNumbers).toEqual([1]);
    const { store } = statefulStore([variation('S1', product('p1'))]);
    const [row] = await buildPlan(store, [s1], { replace: false });
    expect(row!.problems.some((x) => /cùng số 1/.test(x))).toBe(true);
  });
});

describe('xử lý theo lô: ghi lô trước rồi mới đọc lô sau, không giữ ảnh cả lượt', () => {
  it('lô 2 SKU: ghi S1,S2 trước khi tra S3; dùng chung bộ nhớ "đã thấy sản phẩm" giữa các lô', async () => {
    for (const k of ['S1', 'S2', 'S3', 'S4']) put(k, '1.png', await png(k.charCodeAt(1) * 3, 10, 10));
    const shared = product('pX');
    const { store, calls } = statefulStore([
      variation('S1', product('p1')), variation('S2', shared), variation('S3', product('p3')), variation('S4', shared),
    ]);
    const lines: string[] = [];
    const out = await runImport(store, scanImageDir(root), { replace: false, apply: true, batchSize: 2, backup: openBackup(join(root, '..', `bak3-${Date.now()}.jsonl`)), log: (l) => lines.push(l) });
    expect(calls.indexOf('write:pX')).toBeLessThan(calls.indexOf('find:S3'));
    expect(out.results.map((r) => `${r.sku}:${r.status}`)).toEqual(['S1:APPLIED', 'S2:APPLIED', 'S3:APPLIED', 'S4:SKIPPED']);
    expect(out.skipped.find((x) => x.sku === 'S4')).toMatchObject({ reason: 'DUPLICATE_PRODUCT' });
    expect(lines.filter((l) => l.startsWith('SKU | ')).length).toBe(2);
  });

  it('dry-run chạy theo lô cũng không gọi updateMany và không cần tệp sao lưu', async () => {
    put('S1', '1.png', await png(1, 2, 3));
    const { store } = statefulStore([variation('S1', product('p1'))]);
    const out = await runImport(store, scanImageDir(root), { replace: false, apply: false, batchSize: 1, backup: null, log: () => undefined });
    expect(out.results).toEqual([]);
    expect((store as unknown as { product: { updateMany: jest.Mock } }).product.updateMany).not.toHaveBeenCalled();
  });

  it('--apply mà không có tệp sao lưu: từ chối trước khi ghi', async () => {
    put('S1', '1.png', await png(1, 2, 3));
    const { store } = statefulStore([variation('S1', product('p1'))]);
    await expect(runImport(store, scanImageDir(root), { replace: false, apply: true, batchSize: 5, backup: null, log: () => undefined })).rejects.toThrow(/sao lưu/);
    expect((store as unknown as { product: { updateMany: jest.Mock } }).product.updateMany).not.toHaveBeenCalled();
  });
});

describe('parseImportArgs: cờ mới', () => {
  it('--backup=, --restore=, --batch=, --force', () => {
    expect(parseImportArgs(['/x', '--backup=/b.jsonl', '--batch=7'])).toMatchObject({ dir: '/x', backup: '/b.jsonl', batch: 7, restore: null, force: false });
    expect(parseImportArgs(['--restore=/b.jsonl', '--apply', '--force'])).toMatchObject({ restore: '/b.jsonl', force: true, apply: true, dir: null });
    expect(parseImportArgs(['/x']).batch).toBe(20);
    expect(parseImportArgs(['/x', '--batch=0']).batch).toBe(20);
  });
});
