import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const REPO = join(__dirname, '..', '..', '..', '..');
const API = join(REPO, 'apps/api');

/** Tệp mà script của API nạp (cả gián tiếp) nằm ngoài apps/api và packages, tính từ gốc repo. */
function outsideImports(): string[] {
  const queue = readdirSync(join(API, 'scripts'), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ts|js|mjs)$/.test(f))
    .map((f) => join(API, 'scripts', f));
  const seen = new Set(queue);
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (!/\.(ts|js|mjs)$/.test(file)) continue;
    for (const m of readFileSync(file, 'utf8').matchAll(/(?:from|import|require)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const base = join(dirname(file), m[1]!);
      const hit = [base, `${base}.ts`, `${base}.js`, `${base}.mjs`, join(base, 'index.ts')].find((p) => existsSync(p) && /\.\w+$/.test(p));
      if (hit && !seen.has(hit)) {
        seen.add(hit);
        queue.push(hit);
      }
    }
  }
  return [...seen].map((f) => relative(REPO, f)).filter((f) => !/^(apps\/api|packages)\//.test(f)).sort();
}

describe('image API: script chạy bằng docker exec có đủ tệp nó nạp', () => {
  it('mọi tệp ngoài apps/api và packages đều được COPY trong apps/api/Dockerfile', () => {
    const outside = outsideImports();
    // Đối chứng: bộ quét phải thấy bảng chuyển hướng mà script chuyển bài blog dùng.
    expect(outside).toContain('apps/web/src/lib/legacy-wp-redirects.ts');
    const copied = [...readFileSync(join(API, 'Dockerfile'), 'utf8').replace(/\\\n/g, ' ').matchAll(/^COPY (?!--from)(.+)$/gm)].flatMap((m) => m[1]!.trim().split(/\s+/).slice(0, -1));
    expect(outside.filter((f) => !copied.includes(f))).toEqual([]);
  });
});
