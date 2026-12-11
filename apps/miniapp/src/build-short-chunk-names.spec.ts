import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KEPT_CHUNK_NAMES, keepsChunkName, shortenChunkNames } from './build-short-chunk-names';

const chunk = (fileName: string, code: string, extra: Partial<{ isEntry: boolean; imports: string[]; dynamicImports: string[] }> = {}) => ({
  type: 'chunk' as const,
  fileName,
  isEntry: false,
  code,
  imports: [] as string[],
  dynamicImports: [] as string[],
  implicitlyLoadedBefore: [] as string[],
  importedBindings: {} as Record<string, string[]>,
  ...extra,
});

describe('build-short-chunk-names', () => {
  it('giữ tên mọi chunk mà mini-lazy-chunks.cjs dò theo tên', () => {
    const src = readFileSync(fileURLToPath(new URL('../../../scripts/ci/mini-lazy-chunks.cjs', import.meta.url)), 'utf8');
    for (const arrayName of ['LAZY_ONLY', 'NOT_EAGER']) {
      const body = new RegExp(`const ${arrayName} = \\[([\\s\\S]*?)\\n\\];`).exec(src)?.[1] ?? '';
      const names = [...body.replace(/\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((m) => m[1]!);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(KEPT_CHUNK_NAMES.has(name), `${arrayName}: ${name}`).toBe(true);
    }
  });

  it('giữ tên chunk game mini (bundle-budget đo theo mini-*) và vendor; chunk thường thì đổi', () => {
    expect(keepsChunkName('mini-round-shell')).toBe(true);
    expect(keepsChunkName('mini-result-cart')).toBe(true);
    expect(keepsChunkName('vendor-react')).toBe(true);
    expect(keepsChunkName('quantity-selector')).toBe(false);
  });

  it('đổi tên chunk dùng chung, viết lại import tĩnh/động, bản đồ preload và index.html; chunk giữ tên và entry không đổi', () => {
    const bundle = {
      'assets/index.AAAAAAA.module.js': chunk(
        'assets/index.AAAAAAA.module.js',
        'import{a}from"./vendor-react.BBBBBBB.module.js";import{q}from"./quantity-selector.CCCCCCC.module.js";import("./shop-copy.DDDDDDD.module.js");',
        { isEntry: true, imports: ['assets/vendor-react.BBBBBBB.module.js', 'assets/quantity-selector.CCCCCCC.module.js'], dynamicImports: ['assets/shop-copy.DDDDDDD.module.js'] },
      ),
      'assets/vendor-react.BBBBBBB.module.js': chunk('assets/vendor-react.BBBBBBB.module.js', 'export{a}'),
      'assets/quantity-selector.CCCCCCC.module.js': chunk('assets/quantity-selector.CCCCCCC.module.js', 'export{q}'),
      'assets/cart.EEEEEEE.module.js': chunk('assets/cart.EEEEEEE.module.js', 'm.f=["assets/quantity-selector.CCCCCCC.module.js","assets/cart-X.css"];import"./quantity-selector.CCCCCCC.module.js"', {
        imports: ['assets/quantity-selector.CCCCCCC.module.js'],
      }),
      'assets/shop-copy.DDDDDDD.module.js': chunk('assets/shop-copy.DDDDDDD.module.js', 'export{s}'),
      'index.html': { type: 'asset' as const, fileName: 'index.html', source: '<script type="module" src="./assets/index.AAAAAAA.module.js"></script>' },
    };
    const renames = shortenChunkNames(bundle);

    expect([...renames.keys()].sort()).toEqual(['assets/cart.EEEEEEE.module.js', 'assets/quantity-selector.CCCCCCC.module.js']);
    const qs = renames.get('assets/quantity-selector.CCCCCCC.module.js')!;
    const cart = renames.get('assets/cart.EEEEEEE.module.js')!;
    expect(qs).toMatch(/^assets\/[0-9a-z]{4}\.module\.js$/);
    expect(Object.keys(bundle).sort()).toEqual(
      ['assets/index.AAAAAAA.module.js', 'assets/shop-copy.DDDDDDD.module.js', 'assets/vendor-react.BBBBBBB.module.js', 'index.html', qs, cart].sort(),
    );
    expect((bundle as Record<string, { fileName: string }>)[qs]!.fileName).toBe(qs);

    const all = bundle as unknown as Record<string, ReturnType<typeof chunk>>;
    const short = qs.slice('assets/'.length);
    const entry = all['assets/index.AAAAAAA.module.js']!;
    expect(entry.code).toBe(`import{a}from"./vendor-react.BBBBBBB.module.js";import{q}from"./${short}";import("./shop-copy.DDDDDDD.module.js");`);
    expect(entry.imports).toEqual(['assets/vendor-react.BBBBBBB.module.js', qs]);
    expect(entry.dynamicImports).toEqual(['assets/shop-copy.DDDDDDD.module.js']);
    expect(all[cart]!.code).toBe(`m.f=["${qs}","assets/cart-X.css"];import"./${short}"`);
    expect(all[cart]!.imports).toEqual([qs]);
    expect((bundle['index.html'] as { source: string }).source).toContain('./assets/index.AAAAAAA.module.js');
  });

  it('tên mới ổn định theo tên cũ và không trùng nhau', () => {
    const make = () => {
      const b: Record<string, ReturnType<typeof chunk>> = {};
      for (let i = 0; i < 400; i++) {
        const f = `assets/mod${i}.${String(i).padStart(7, 'x')}.module.js`;
        b[f] = chunk(f, `x${i}`);
      }
      return b;
    };
    const a = shortenChunkNames(make());
    const b = shortenChunkNames(make());
    expect([...a]).toEqual([...b]);
    expect(new Set(a.values()).size).toBe(400);
  });
});
