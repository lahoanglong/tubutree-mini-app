import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Component server import một giá trị KHÔNG phải component (hằng, hàm, chuỗi lớp) từ mô-đun `'use client'` thì chỉ nhận một tham chiếu client, không
 * phải giá trị thật: `i < PRIORITY_CARDS` luôn sai, `className={pdpBand}` ra chuỗi lạ. Không báo lỗi lúc build hay test đơn vị (vitest không có RSC),
 * chỉ lộ trên HTML thật: /thuc-pham và /mua-le từng tải lười cả 4 ảnh đầu (LCP 7,5 giây ở 4G chậm). Spec này đi đồ thị import phía server từ mọi
 * trang/layout của `app/`, dừng ở ranh giới `'use client'`, và đòi giá trị dùng chung nằm ở mô-đun thường (vd `components/mini/priority-cards.ts`).
 * Giới hạn: phân loại theo tên (PascalCase coi là component), import mặc định coi là component, `export *` trong barrel không lần theo.
 */
const SRC = fileURLToPath(new URL('.', import.meta.url));
const ENTRY_FILE = /^(page|layout|template|not-found|loading|default)\.tsx$/;
const EXTENSIONS = ['.tsx', '.ts', '/index.tsx', '/index.ts'];

function walkDir(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walkDir(p) : [p];
  });
}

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

/** Tên trông như component React (PascalCase, không phải HẰNG_VIẾT_HOA): qua ranh giới client hợp lệ. */
const looksLikeComponent = (name: string) => /^[A-Z][A-Za-z0-9]*$/.test(name) && /[a-z]/.test(name);

interface ValueImport {
  spec: string;
  /** Tên lấy từ mô-đun nguồn (vế trái của `as`); `*` cho import gom cả mô-đun (namespace). */
  names: string[];
  /** `export { a as b } from`: tên xuất lại ở tệp này (vế phải của `as`), cùng thứ tự với `names`. */
  exported?: string[];
}

/** Import và xuất lại tĩnh mang giá trị (bỏ `type`). */
function valueImports(source: string): ValueImport[] {
  const out: ValueImport[] = [];
  for (const m of source.matchAll(/^\s*(import|export)\s+(type\s+)?([^'";]*?)\s*(?:from\s+)?['"]([^'"]+)['"]/gm)) {
    const [, kind, typeOnly, clause = '', spec] = m;
    if (typeOnly || !spec) continue;
    if (kind === 'export' && !clause) continue;
    const names: string[] = [];
    const exported: string[] = [];
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces) {
      for (const part of braces[1]!.split(',')) {
        const item = part.trim();
        if (!item || item.startsWith('type ')) continue;
        const [from, to] = item.split(/\s+as\s+/).map((s) => s.trim());
        names.push(from!);
        exported.push(to ?? from!);
      }
    }
    if (/\*\s+as\s+/.test(clause)) names.push('*');
    out.push(kind === 'export' ? { spec, names, exported } : { spec, names });
  }
  return out;
}

const rel = (p: string) => relative(SRC, p).split(sep).join('/');

function serverClientValueImports(): string[] {
  const hits: string[] = [];
  const seen = new Set<string>();
  const clientCache = new Map<string, boolean>();
  const isClientFile = (file: string) => {
    if (!clientCache.has(file)) clientCache.set(file, isClientModule(readFileSync(file, 'utf8')));
    return clientCache.get(file)!;
  };
  // Tên mà một tệp thường (barrel) xuất lại từ mô-đun client: import tên đó qua barrel cũng chỉ nhận tham chiếu client.
  const clientReexports = (file: string): Set<string> => {
    const out = new Set<string>();
    for (const imp of valueImports(readFileSync(file, 'utf8'))) {
      const target = imp.exported && resolveLocal(file, imp.spec);
      if (target && isClientFile(target)) imp.exported!.forEach((n) => out.add(n));
    }
    return out;
  };
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (isClientFile(file)) return;
    for (const { spec, names, exported } of valueImports(readFileSync(file, 'utf8'))) {
      const next = resolveLocal(file, spec);
      if (!next) continue;
      if (isClientFile(next)) {
        // Xuất lại không dùng giá trị; người import qua barrel bị bắt ở nhánh dưới.
        const bad = exported ? [] : names.filter((n) => n === '*' || !looksLikeComponent(n));
        if (bad.length) hits.push(`${rel(file)}: ${bad.join(', ')} từ ${spec}`);
        continue;
      }
      if (!exported) {
        const viaBarrel = clientReexports(next);
        const bad = names.filter((n) => viaBarrel.has(n) && !looksLikeComponent(n));
        if (bad.length) hits.push(`${rel(file)}: ${bad.join(', ')} từ ${spec} (xuất lại từ mô-đun client)`);
      }
      walk(next);
    }
  };
  const entries = walkDir(join(SRC, 'app')).filter((p) => ENTRY_FILE.test(p.split(sep).pop()!));
  for (const entry of entries) walk(entry);
  return hits.sort();
}

describe('component server không import giá trị (không phải component) từ mô-đun use client', () => {
  it('mọi trang/layout của app/', () => {
    expect(serverClientValueImports(), 'chuyển giá trị dùng chung sang mô-đun không có use client rồi import từ đó').toEqual([]);
  });

  it('bộ dò phân biệt component, hằng, hàm và import type', () => {
    expect(valueImports(`import { PRIORITY_CARDS, ProductCard } from './card';`)).toEqual([{ spec: './card', names: ['PRIORITY_CARDS', 'ProductCard'] }]);
    expect(valueImports(`import type { X } from './x';`)).toEqual([]);
    expect(valueImports(`import { type X, y as z } from './x';`)).toEqual([{ spec: './x', names: ['y'] }]);
    expect(valueImports(`import * as M from './m';`)).toEqual([{ spec: './m', names: ['*'] }]);
    expect(valueImports(`import './side-effect.css';`)).toEqual([{ spec: './side-effect.css', names: [] }]);
    expect(valueImports(`export { default as BackButton, SIZE } from './back';`)).toEqual([{ spec: './back', names: ['default', 'SIZE'], exported: ['BackButton', 'SIZE'] }]);
    expect(looksLikeComponent('ProductCard')).toBe(true);
    expect(looksLikeComponent('PRIORITY_CARDS')).toBe(false);
    expect(looksLikeComponent('pdpBand')).toBe(false);
    expect(isClientModule(`// ghi chú\n'use client';\nimport x from 'y';`)).toBe(true);
  });
});
