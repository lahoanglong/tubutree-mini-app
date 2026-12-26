import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { ADDITION_HOSTS, imagesKey, parseAdditionPlan, runAdditions, type AdditionPlan } from './product-image-additions';
import { openBackup, restoreFromBackup, type ImportStore } from './product-images-import.core';
import { PRODUCT_IMAGES_LIMIT, type WpHttp } from './wp-image-sync.core';

const png = (r: number) => sharp({ create: { width: 40, height: 30, channels: 3, background: { r, g: 9, b: 9 } } }).png().toBuffer();
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const URL_A = 'https://blog.tubutree.com/wp-content/uploads/a.png';
const URL_B = 'https://fuwa3e.com/wp-content/uploads/b.png';
const OLD = 'https://content.pancake.vn/cu.jpg';

interface Row { id: string; slug: string; name: string; isActive: boolean; storefrontId: string | null; images: string[]; thumbnail: string | null }

function memoryStore(rows: Row[]) {
  const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  const updateMany = jest.fn(async ({ where, data }: { where: { id: string; storefrontId: null; images: { equals: string[] } }; data: Partial<Row> }) => {
    const row = rows.find((r) => r.id === where.id && r.storefrontId === null && same(r.images, where.images.equals));
    if (row) Object.assign(row, data);
    return { count: row ? 1 : 0 };
  });
  const store = {
    variation: {
      findUnique: async ({ where }: { where: { sku: string } }) => {
        const row = rows.find((r) => `sku-${r.id}` === where.sku);
        return row ? { isActive: true, product: { ...row, images: [...row.images] } } : null;
      },
    },
    product: { updateMany, findUnique: async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null },
  };
  return { store: store as unknown as ImportStore, updateMany };
}

const row = (over: Partial<Row> = {}): Row => ({ id: 'p1', slug: 'mon-1', name: 'Món 1', isActive: true, storefrontId: null, images: [OLD], thumbnail: OLD, ...over });

let dir: string;
let backups: string;
let a: Buffer;
let b: Buffer;
let http: jest.MockedFunction<WpHttp>;
let plan: AdditionPlan;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tubu-add-'));
  backups = mkdtempSync(join(tmpdir(), 'tubu-add-bk-'));
  [a, b] = [await png(10), await png(200)];
  http = jest.fn<ReturnType<WpHttp>, Parameters<WpHttp>>(async (url) => ({ status: 200, contentType: 'image/png', body: url.toString() === URL_A ? a : b }));
  plan = { version: 1, items: [{ slug: 'mon-1', sku: 'sku-p1', name: 'Món 1', before: 1, beforeKey: imagesKey([OLD]), images: [{ url: URL_A, sha256: sha(a) }, { url: URL_B, sha256: sha(b) }] }] };
});
afterEach(() => {
  for (const d of [dir, backups]) rmSync(d, { recursive: true, force: true });
});

let nth = 0;
const run = (store: ImportStore, apply: boolean, p = plan) =>
  runAdditions(store, p, { http, apply, workDir: dir, backup: apply ? openBackup(join(backups, `b${(nth += 1)}.jsonl`)) : null, log: () => undefined });

describe('parseAdditionPlan', () => {
  const bad = (patch: (p: { version: number; items: Array<Record<string, unknown>> }) => void) => {
    const copy = JSON.parse(JSON.stringify(plan));
    patch(copy);
    return () => parseAdditionPlan(copy);
  };

  it('nhận tệp đúng khuôn', () => expect(parseAdditionPlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan));

  it.each([
    'http://blog.tubutree.com/a.png',
    'https://blog.tubutree.com.la.vn/a.png',
    'https://u:p@blog.tubutree.com/a.png',
    'https://blog.tubutree.com:8443/a.png',
    'https://shopee.vn/a.png',
  ])('từ chối ảnh ngoài nguồn của mình: %s', (url) => expect(bad((p) => { p.items[0]!.images = [{ url, sha256: 'a'.repeat(64) }]; })).toThrow(/nguồn/));

  it('từ chối thiếu mã băm, món trùng, danh sách rỗng, sai phiên bản, quá trần ảnh', () => {
    expect(bad((p) => { p.items[0]!.images = [{ url: URL_A }]; })).toThrow(/sha256/);
    expect(bad((p) => { p.items.push(p.items[0]!); })).toThrow(/hai lần/);
    expect(bad((p) => { p.items = []; })).toThrow(/không có món/);
    expect(bad((p) => { p.items[0]!.images = []; })).toThrow(/không có ảnh/);
    expect(bad((p) => { p.version = 2; })).toThrow(/phiên bản/);
    expect(bad((p) => { p.items[0]!.before = -1; })).toThrow(/before/);
    expect(bad((p) => { p.items[0]!.before = PRODUCT_IMAGES_LIMIT; })).toThrow(/tối đa/);
    expect(bad((p) => { delete p.items[0]!.beforeKey; })).toThrow(/beforeKey/);
  });

  it('máy chủ ảnh Pancake dùng chung nhiều tiệm: không nhận ảnh lạ', () => {
    expect(bad((p) => { p.items[0]!.images = [{ url: 'https://content.pancake.vn/2-25/2025/5/30/tiemkhac.jpg', sha256: 'a'.repeat(64) }]; })).toThrow(/nguồn/);
  });

  it('CDN Shopee: chỉ nhận đúng ảnh của mình đã liệt kê, không nhận ảnh khác cùng máy chủ', () => {
    const cdn = (id: string) => bad((p) => { p.items[0]!.images = [{ url: `https://down-vn.img.susercontent.com/file/${id}`, sha256: 'a'.repeat(64) }]; });
    expect(cdn('vn-11134207-81ztc-moi52b772pe38e')).not.toThrow();
    expect(cdn('vn-11134207-81ztc-nguoikhac')).toThrow(/nguồn/);
    expect(ADDITION_HOSTS.some((h) => /shopee|lazada|susercontent|google/.test(h))).toBe(false);
  });
});

describe('runAdditions', () => {
  it('chạy khô: báo sẽ thêm, không ghi, không để lại tệp tạm', async () => {
    const { store, updateMany } = memoryStore([row()]);
    expect(await run(store, false)).toEqual([{ slug: 'mon-1', status: 'WOULD_ADD', added: 2 }]);
    expect(updateMany).not.toHaveBeenCalled();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('ghi: nối sau ảnh cũ, giữ ảnh đại diện; chạy lại không thêm lần hai', async () => {
    const rows = [row()];
    const { store, updateMany } = memoryStore(rows);
    expect(await run(store, true)).toEqual([{ slug: 'mon-1', status: 'ADDED', added: 2 }]);
    expect(rows[0]!.images).toHaveLength(3);
    expect(rows[0]!.images[0]).toBe(OLD);
    expect(rows[0]!.images[1]).toMatch(/^data:image\/webp;base64,/);
    expect(rows[0]!.thumbnail).toBe(OLD);
    expect(await run(store, true)).toEqual([{ slug: 'mon-1', status: 'SKIPPED', reason: 'IMAGES_CHANGED' }]);
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('ảnh hiện tại bị thay bằng ảnh khác sau lúc duyệt (vẫn 1 ảnh): bỏ qua, không tải', async () => {
    expect(await run(memoryStore([row({ images: ['https://content.pancake.vn/moi.jpg'] })]).store, true)).toEqual([{ slug: 'mon-1', status: 'SKIPPED', reason: 'IMAGES_CHANGED' }]);
    expect(http).not.toHaveBeenCalled();
  });

  it('admin thêm ảnh đúng lúc đang tải: bỏ qua, giữ nguyên bản của admin', async () => {
    const rows = [row()];
    http.mockImplementation(async (url) => {
      rows[0]!.images = [OLD, 'https://x/admin.jpg'];
      return { status: 200, contentType: 'image/png', body: url.toString() === URL_A ? a : b };
    });
    expect(await run(memoryStore(rows).store, true)).toEqual([{ slug: 'mon-1', status: 'SKIPPED', reason: 'IMAGES_CHANGED' }]);
    expect(rows[0]!.images).toEqual([OLD, 'https://x/admin.jpg']);
  });

  it('món chưa có ảnh nào: đặt luôn ảnh đại diện', async () => {
    const rows = [row({ images: [], thumbnail: null })];
    Object.assign(plan.items[0]!, { before: 0, beforeKey: imagesKey([]) });
    expect(await run(memoryStore(rows).store, true)).toMatchObject([{ status: 'ADDED' }]);
    expect(rows[0]!.thumbnail).toMatch(/^\/public-image\/product\/p1\/0/);
  });

  it('hoàn tác bằng tệp sao lưu trả đúng ảnh cũ', async () => {
    const rows = [row()];
    const { store } = memoryStore(rows);
    const backup = openBackup(join(backups, 'undo.jsonl'));
    await runAdditions(store, plan, { http, apply: true, workDir: dir, backup, log: () => undefined });
    expect(readFileSync(backup.path, 'utf8')).toContain(OLD);
    expect(await restoreFromBackup(store, backup.path, { apply: true, force: false })).toMatchObject([{ status: 'RESTORED' }]);
    expect(rows[0]!.images).toEqual([OLD]);
  });

  it('một ảnh khác bản đã duyệt hoặc tải hỏng: bỏ cả món, món khác vẫn chạy', async () => {
    const rows = [row(), row({ id: 'p2', slug: 'mon-2' })];
    plan.items.push({ slug: 'mon-2', sku: 'sku-p2', name: 'Món 2', before: 1, beforeKey: imagesKey([OLD]), images: [{ url: URL_A, sha256: sha(a) }] });
    plan.items[0]!.images[1]!.sha256 = 'f'.repeat(64);
    const { store } = memoryStore(rows);
    expect(await run(store, true)).toEqual([
      { slug: 'mon-1', status: 'FAILED', reason: expect.stringContaining('khác bản đã duyệt') },
      { slug: 'mon-2', status: 'ADDED', added: 1 },
    ]);
    expect(rows[0]!.images).toHaveLength(1);
    expect(readdirSync(dir)).toEqual([]);
    http.mockResolvedValueOnce({ status: 404, contentType: 'text/html', body: Buffer.alloc(0) });
    rows[1]!.images = [OLD];
    expect((await run(store, true, { version: 1, items: [plan.items[1]!] }))[0]).toMatchObject({ status: 'FAILED', reason: expect.stringContaining('404') });
  });

  it.each([
    ['SKU lạ', {}, 'sku-khac', 'SKU_NOT_FOUND'],
    ['SKU trỏ sang món khác', { slug: 'mon-khac' }, 'sku-p1', 'SLUG_MISMATCH'],
    ['món đã tắt', { isActive: false }, 'sku-p1', 'PRODUCT_INACTIVE'],
    ['hàng đối tác', { storefrontId: 's1' }, 'sku-p1', 'PARTNER_OWNED'],
  ])('%s: bỏ qua, không tải ảnh', async (_n, over, sku, reason) => {
    plan.items[0]!.sku = sku;
    expect(await run(memoryStore([row(over)]).store, true)).toEqual([{ slug: 'mon-1', status: 'SKIPPED', reason }]);
    expect(http).not.toHaveBeenCalled();
  });

  it('ghi mà không có tệp sao lưu thì từ chối', async () => {
    await expect(runAdditions(memoryStore([row()]).store, plan, { http, apply: true, workDir: dir, backup: null, log: () => undefined })).rejects.toThrow(/sao lưu/);
  });
});
