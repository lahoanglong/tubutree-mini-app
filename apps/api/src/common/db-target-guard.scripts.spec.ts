import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CỔNG: mọi script dưới apps/api/scripts có `new PrismaClient(` phải import `db-target-guard`. Danh sách LEGACY là các script có từ trước cổng, chưa chuyển;
 * nó chỉ được thu nhỏ (script đã chuyển thì xoá khỏi danh sách, spec này bắt nếu để sót), không bao giờ thêm tên mới.
 */
const LEGACY_UNGUARDED = new Set([
  'scripts/audit-price-hygiene.ts',
  'scripts/audit-review-product-match.ts',
  'scripts/backfill-analytics-2026-09.ts',
  'scripts/backfill-expiry-eod.ts',
  'scripts/backfill-first-order-subtotal.ts',
  'scripts/backfill-ns1.ts',
  'scripts/dev-token.ts',
  'scripts/go-live-check.ts',
  'scripts/grant-admin.js',
  'scripts/import-blog-articles.ts',
  'scripts/import-shorts.ts',
  'scripts/loadtest/pool-exhaust.mjs',
  'scripts/loadtest/seed.ts',
  'scripts/pancake-marketplace-probe.ts',
  'scripts/pancake-self-edit-probe.ts',
  'scripts/reconcile-points.ts',
  'scripts/reconcile-wallet.ts',
  'scripts/sample-storefronts.ts',
  'scripts/set-coupon-titles-1212.ts',
  'scripts/setup-campaign-1212-tet.ts',
  'scripts/w248/seed.ts',
  'scripts/wp-image-sync.ts',
]);

export interface ScriptFile {
  path: string;
  text: string;
}

const OPENS_PRISMA = /new\s+PrismaClient\s*\(/;

export function findUnguardedPrismaScripts(files: readonly ScriptFile[], legacy: ReadonlySet<string> = LEGACY_UNGUARDED): string[] {
  return files.filter((f) => OPENS_PRISMA.test(f.text) && !/db-target-guard/.test(f.text) && !legacy.has(f.path)).map((f) => f.path);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|mts|js|mjs|cjs)$/.test(n) ? [p] : [];
  });
}

const API_ROOT = join(__dirname, '../..');
const files: ScriptFile[] = walk(join(API_ROOT, 'scripts')).map((p) => ({ path: relative(API_ROOT, p), text: readFileSync(p, 'utf8') }));

describe('cổng db-target-guard cho scripts/', () => {
  it('không script mới nào mở PrismaClient mà không qua cổng', () => {
    expect(findUnguardedPrismaScripts(files)).toEqual([]);
  });
  it('cổng bắn: một script giả có new PrismaClient( mà không import guard bị bắt', () => {
    const fake = { path: 'scripts/fake-new-script.ts', text: "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient();" };
    expect(findUnguardedPrismaScripts([fake])).toEqual(['scripts/fake-new-script.ts']);
    expect(findUnguardedPrismaScripts([{ ...fake, text: "import { guardDbTarget } from '../src/common/db-target-guard';\n" + fake.text }])).toEqual([]);
    expect(findUnguardedPrismaScripts([{ ...fake, text: 'const p = new   PrismaClient ({});' }])).toEqual(['scripts/fake-new-script.ts']);
  });
  it('script thuộc danh sách legacy được miễn, nhưng danh sách không có tên thừa', () => {
    const present = new Set(files.map((f) => f.path));
    for (const l of LEGACY_UNGUARDED) {
      expect([l, present.has(l)]).toEqual([l, true]);
      const f = files.find((x) => x.path === l)!;
      expect([l, OPENS_PRISMA.test(f.text) && !/db-target-guard/.test(f.text)]).toEqual([l, true]);
    }
  });
  it('script đã chuyển sang cổng dùng đúng URL đã kiểm, không để Prisma tự đọc .env', () => {
    for (const f of files.filter((x) => OPENS_PRISMA.test(x.text) && /db-target-guard/.test(x.text))) {
      expect([f.path, /guardedPrismaOptions\(/.test(f.text)]).toEqual([f.path, true]);
    }
  });
});
