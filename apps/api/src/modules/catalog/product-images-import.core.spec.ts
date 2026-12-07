import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { storedThumbnailFor } from '../../common/public-image';
import { DbGuardError, EXIT_USAGE, assertApplyAllowed, resolveDbTarget } from '../../common/db-target-guard';
import { applyPlan, buildPlan, parseImportArgs, planTable, scanImageDir, type ImportStore } from './product-images-import.core';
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
    expect(parseImportArgs(['/x'])).toEqual({ dir: '/x', apply: false, replace: false, confirmDb: null });
    expect(parseImportArgs(['--dir=/y', '--apply', '--replace', '--confirm-db=u@h:5432/db'])).toEqual({ dir: '/y', apply: true, replace: true, confirmDb: 'u@h:5432/db' });
  });
});

describe('chốt DB đích', () => {
  it('thiếu hoặc hỏng DATABASE_URL: lỗi mã 2', () => {
    for (const bad of [undefined, '', 'không phải url']) {
      const err = (() => { try { resolveDbTarget(bad); } catch (e) { return e; } })();
      expect(err).toBeInstanceOf(DbGuardError);
      expect((err as DbGuardError).exitCode).toBe(EXIT_USAGE);
    }
  });

  it('từ chối ?host= (không phải socket) và ?hostaddr= (đè máy chủ thật)', () => {
    expect(() => resolveDbTarget('postgresql://u:p@localhost:5432/tubu?host=10.0.0.5')).toThrow(/host không phải đường dẫn socket/);
    expect(() => resolveDbTarget('postgresql://u:p@localhost:5432/tubu?hostaddr=10.0.0.5')).toThrow(/hostaddr/);
  });

  it('từ chối khoá query lặp (không biết giá trị nào được dùng)', () => {
    expect(() => resolveDbTarget('postgresql://u:p@db.local/tubu?schema=a&schema=b')).toThrow(/lặp khoá "schema"/);
  });

  it('host là đường dẫn socket được nhận, nhãn dùng socket (giá trị Prisma thật sự dùng)', () => {
    expect(resolveDbTarget('postgresql://u:p@localhost/tubu?host=/var/run/postgresql').label).toBe('u@/var/run/postgresql:5432/tubu');
  });

  it('nhãn user@host:port/db, cổng mặc định 5432, KHÔNG có mật khẩu', () => {
    const t = resolveDbTarget('postgresql://tubu:bi-mat@db.local:6543/tubutree');
    expect(t.label).toBe('tubu@db.local:6543/tubutree');
    expect(t.label).not.toContain('bi-mat');
    expect(resolveDbTarget('postgresql://tubu@db.local/tubutree').label).toBe('tubu@db.local:5432/tubutree');
    expect(t.url).toBe('postgresql://tubu:bi-mat@db.local:6543/tubutree');
  });

  it('--apply cần --confirm-db đúng nhãn; dry-run không cần', () => {
    const t = resolveDbTarget('postgresql://tubu:p@db.local/tubutree');
    expect(() => assertApplyAllowed({ apply: false, confirmDb: null }, t)).not.toThrow();
    expect(() => assertApplyAllowed({ apply: true, confirmDb: null }, t)).toThrow(/--confirm-db=tubu@db.local:5432\/tubutree/);
    expect(() => assertApplyAllowed({ apply: true, confirmDb: 'tubu@db.local:5432/khac' }, t)).toThrow(DbGuardError);
    expect(() => assertApplyAllowed({ apply: true, confirmDb: 'tubu@db.local:5432/tubutree' }, t)).not.toThrow();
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
    expect(writes[0]!.where).toEqual({ id: 'p1', storefrontId: null });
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
