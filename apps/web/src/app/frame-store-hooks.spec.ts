import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Khung trang (layout gốc và các layout con) bao ngoài nội dung trang. Hook nghe CẢ kho dữ liệu ở đó vẽ lại khung ở mức đồng bộ mỗi khi có bất kỳ yêu cầu nào đi hay về:
 * React bỏ lượt vẽ trang đang dở và làm lại từ đầu, Trang chủ từng đứng 4 đến 58 giây (25/12/2026). Cần theo dõi kho thì nghe ngoài React trong `useEffect` và chỉ
 * đổi state khi thứ khách thấy thật sự đổi, như `useDataSlow` ở components/nav-progress.tsx.
 */
const SRC = join(__dirname, '..');
const CORE = join(SRC, '../../../packages/app-core/src');

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '');

/** Tên hook nghe cả kho mà mã nguồn dùng; rỗng là đạt. */
function storeHooks(source: string): string[] {
  const code = stripComments(source);
  const found = ['useIsFetching', 'useIsMutating', 'useMutationState'].filter((name) => new RegExp(`\\b${name}\\b`).test(code));
  if (/\buseSyncExternalStore\b/.test(code) && /\b(?:get)?(?:Query|Mutation)Cache\b/.test(code)) found.push('useSyncExternalStore trên kho dữ liệu');
  return found;
}

function resolveImport(from: string, id: string): string | undefined {
  const base = id.startsWith('@/') ? join(SRC, id.slice(2)) : id.startsWith('@tubutree/app-core/') ? join(CORE, id.slice(19)) : id.startsWith('.') ? join(from, '..', id) : null;
  return base ? ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((ext) => base + ext).find((f) => existsSync(f)) : undefined;
}

/** Mọi tệp mà các `entries` nhập, kể cả nhập động `import()`; bỏ `import type`. */
function reached(entries: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const re of [/^(?:import|export)\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm, /^import\s+['"]([^'"]+)['"]/gm, /\bimport\(\s*['"]([^'"]+)['"]/g]) {
      for (const m of code.matchAll(re)) {
        const next = resolveImport(file, m[1]!);
        if (next) queue.push(next);
      }
    }
  }
  return [...seen];
}

const layouts = readdirSync(join(SRC, 'app'), { recursive: true, encoding: 'utf8' })
  .filter((f) => /(^|[\\/])(layout|template)\.tsx$/.test(f))
  .map((f) => join(SRC, 'app', f));

describe('khung trang không dùng hook nghe cả kho dữ liệu', () => {
  it('đi hết được khung: có thanh đầu, thanh đáy, dải báo tải và phần tải lười', () => {
    const files = reached(layouts).map((f) => relative(SRC, f));
    expect(files).toEqual(
      expect.arrayContaining(['app/layout-shell.tsx', 'components/site-header.tsx', 'components/bottom-nav.tsx', 'components/nav-progress.tsx', 'components/layout/mini-app-auto-open.tsx']),
    );
  });

  it('layout gốc, mọi layout con và mọi thứ chúng nhập đều đạt', () => {
    const bad = reached(layouts).flatMap((f) => storeHooks(readFileSync(f, 'utf8')).map((hook) => `${relative(SRC, f)}: ${hook}`));
    expect(bad).toEqual([]);
  });

  it('bắt được từng cách viết, không bắt nhầm chú thích và kho khác', () => {
    expect(storeHooks("const n = useIsFetching({ predicate: (q) => q.state.status === 'pending' }) > 0;")).toEqual(['useIsFetching']);
    expect(storeHooks("import { useIsFetching as busy } from '@tanstack/react-query';")).toEqual(['useIsFetching']);
    expect(storeHooks('useIsMutating(); useMutationState({});')).toEqual(['useIsMutating', 'useMutationState']);
    expect(storeHooks('useSyncExternalStore(qc.getQueryCache().subscribe, read);')).toHaveLength(1);
    expect(storeHooks('/** Không dùng `useIsFetching`. */\n// useMutationState\nuseSyncExternalStore(subscribeStorage, read);')).toEqual([]);
    expect(storeHooks('useEffect(() => client.getQueryCache().subscribe(check), []);')).toEqual([]);
  });
});
