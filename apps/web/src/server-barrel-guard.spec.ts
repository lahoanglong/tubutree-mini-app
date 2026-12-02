import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Component server (tệp không có `'use client'`) import từ barrel `@/components/mini` thì Next coi MỌI mô-đun `'use client'` mà barrel xuất lại là
 * điểm vào phía khách của route: trình duyệt tải cả bộ (BannerCarousel, VoucherPicker, ShopHeader…) dù trang chỉ vẽ một tiêu đề. Ở trang sản phẩm,
 * một dòng `import { SectionHeader } from '@/components/mini'` trong khối "Cẩm nang liên quan" từng làm JS tải lần đầu vượt trần web-budget hơn 15 KB gzip.
 * Trong tệp `'use client'` barrel được lắc cây bình thường nên không cấm. Spec này đi đồ thị import phía server từ trang và layout của các route có
 * ngân sách (scripts/ci/web-budget.json), dừng ở ranh giới `'use client'`; import động `import()` không tính vì không vào gói tải lần đầu.
 */
const SRC = fileURLToPath(new URL('.', import.meta.url));
const BARREL = '@/components/mini';

const ENTRIES = [
  'app/layout.tsx',
  'app/page.tsx',
  'app/san-pham/page.tsx',
  'app/san-pham/[slug]/page.tsx',
  'app/gio-hang/[[...variant]]/page.tsx',
  'app/thanh-toan/page.tsx',
  'app/vuon-xanh/[[...variant]]/page.tsx',
];

const EXTENSIONS = ['.tsx', '.ts', '/index.tsx', '/index.ts'];

function resolveLocal(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ext of EXTENSIONS) if (existsSync(base + ext)) return base + ext;
  return null;
}

/** Chỉ thị `'use client'` phải đứng trước mọi câu lệnh; chú thích đầu tệp được phép. */
function isClientModule(source: string): boolean {
  const head = source.replace(/^(\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, '');
  return /^['"]use client['"]/.test(head);
}

/** Import tĩnh có mang giá trị (bỏ `import type` / `export type`). */
function valueImports(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/^\s*(import|export)\s+(type\s+)?([^'";]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
    const spec = m[4];
    if (m[2] || !spec) continue;
    if (m[1] === 'export' && !m[3]) continue;
    out.push(spec);
  }
  return out;
}

const rel = (p: string) => relative(SRC, p).split(sep).join('/');

/** Các tệp server đang import barrel, kèm đường đi từ entry. */
function serverBarrelImports(entry: string): Array<{ file: string; path: string[] }> {
  const hits: Array<{ file: string; path: string[] }> = [];
  const seen = new Set<string>();
  const walk = (file: string, trail: string[]) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    if (isClientModule(source)) return;
    for (const spec of valueImports(source)) {
      if (spec === BARREL) {
        hits.push({ file: rel(file), path: [...trail, rel(file)] });
        continue;
      }
      const next = resolveLocal(file, spec);
      if (next) walk(next, [...trail, rel(file)]);
    }
  };
  walk(join(SRC, entry), []);
  return hits;
}

describe('component server của route có ngân sách không import barrel @/components/mini', () => {
  it.each(ENTRIES)('%s', (entry) => {
    expect(existsSync(join(SRC, entry)), `thiếu entry ${entry}`).toBe(true);
    const hits = serverBarrelImports(entry).map((h) => `${h.file}  (từ ${h.path.join(' → ')})`);
    expect(hits, `import thẳng tệp con, ví dụ '@/components/mini/section-header', thay cho '${BARREL}'`).toEqual([]);
  });

  it('bộ dò bắt được import barrel trong tệp server và bỏ qua tệp client, import type và import động', () => {
    expect(valueImports(`import { SectionHeader } from '@/components/mini';`)).toEqual([BARREL]);
    expect(valueImports(`import type { X } from '@/components/mini';`)).toEqual([]);
    expect(valueImports(`export type { X } from '@/components/mini';`)).toEqual([]);
    expect(valueImports(`export { Y } from './y';`)).toEqual(['./y']);
    expect(valueImports(`const L = dynamic(() => import('@/components/mini'));`)).toEqual([]);
    expect(isClientModule(`// ghi chú\n'use client';\nimport x from 'y';`)).toBe(true);
    expect(isClientModule(`import x from 'y';\n'use client';`)).toBe(false);
  });
});
