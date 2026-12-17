import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * `data-testid` chỉ để kiểm thử và không hiện cho khách, nhưng mỗi cái nằm nguyên văn trong gói Zalo (~660 cái, ~21 KB). Bản build bỏ mọi `data-testid` tĩnh
 * mà không nơi nào ngoài chính thuộc tính đó nhắc tới giá trị. Chỉ các spec chạy trên bản build mới tính là nơi nhắc (`pre-submit-*.miniapp.spec.ts`,
 * `pre-submit-mini-www.smoke.spec.ts`, `support/` của e2e), cùng `scripts/` và mã đọc thuộc tính bằng chuỗi; các spec pw-mini còn lại chạy trên Vite dev,
 * nơi mọi `data-testid` còn nguyên. Giá trị nào có nơi nhắc, hoặc bắt đầu bằng tiền tố mà spec ghép giá trị sau nó, vẫn giữ nguyên. Giá trị động (`data-testid={...}`) không đụng tới. Dev và vitest không chạy bước này (`apply: 'build'`).
 */
const ATTR = /[ \t\r\n]data-testid=(?:"([^"\n]+)"|\{'([^'\n]+)'\})(?=[ \t\r\n/>])/g;
const BUILT_APP_SPEC = /[\\/](?:pre-submit-[^\\/]*\.miniapp\.spec\.ts|pre-submit-mini-www\.smoke\.spec\.ts|support[\\/][^\\/]+)$/;
const SKIP_DIR = new Set(['node_modules', 'dist', '.next', '.turbo', 'test-results', 'playwright-report', '.git', '.worktrees']);

function walk(dir: string, out: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts|cjs|mjs|js|sh|json)$/.test(e.name)) out.push(p);
  }
}

export function collectReferenceText(repoRoot: string): string {
  const files: string[] = [];
  for (const d of ['apps/e2e', 'scripts', 'apps/miniapp/src', 'packages/app-core/src']) {
    const full = path.join(repoRoot, d);
    if (fs.existsSync(full)) walk(full, files);
  }
  const parts: string[] = [];
  for (const f of files) {
    if (/build-strip-testids\.ts$/.test(f)) continue;
    if (/[\\/]apps[\\/]e2e[\\/]/.test(f) && !BUILT_APP_SPEC.test(f)) continue;
    if (/[\\/](?:apps[\\/]miniapp|packages[\\/]app-core)[\\/]src[\\/].*\.(?:spec|test)\.tsx?$/.test(f)) continue;
    // Trong mã nguồn Mini, chính thuộc tính tĩnh không tính là "có nơi nhắc"; chỉ các cách dùng khác (selector, so sánh chuỗi) mới tính.
    const text = fs.readFileSync(f, 'utf8');
    parts.push(/[\\/](?:apps[\\/]miniapp|packages[\\/]app-core)[\\/]src[\\/]/.test(f) && /\.tsx$/.test(f) ? text.replace(ATTR, ' ') : text);
  }
  return parts.join('\n');
}

/** Tiền tố mà spec ghép giá trị sau nó (`row-${id}`, `[data-testid^="row-"]`): mọi id bắt đầu bằng tiền tố đó phải giữ. */
function referencedPrefixes(referenceText: string): string[] {
  const out = new Set<string>();
  for (const m of referenceText.matchAll(/([A-Za-z0-9_.:-]+)\$\{/g)) out.add(m[1] as string);
  for (const m of referenceText.matchAll(/data-testid[\^*]=["']?([A-Za-z0-9_.:-]+)/g)) out.add(m[1] as string);
  return [...out];
}

const prefixKey = new Map<string, string[]>();

export function stripUnreferencedTestIds(code: string, referenceText: string): string {
  let prefixes = prefixKey.get(referenceText);
  if (!prefixes) {
    prefixes = referencedPrefixes(referenceText);
    prefixKey.set(referenceText, prefixes);
  }
  const keep = (id: string) => referenceText.includes(id) || prefixes.some((p) => id.startsWith(p));
  return code.replace(ATTR, (all, a: string | undefined, b: string | undefined) => (keep((a ?? b) as string) ? all : ''));
}

export function stripTestIdsPlugin(repoRoot: string): Plugin {
  let reference = '';
  return {
    name: 'tubu:strip-unreferenced-testids',
    apply: 'build',
    enforce: 'pre',
    buildStart() {
      reference = collectReferenceText(repoRoot);
    },
    transform(code, id) {
      const file = id.split('?')[0] ?? id;
      if (!/\.tsx$/.test(file) || file.includes('node_modules') || !code.includes('data-testid=')) return null;
      const next = stripUnreferencedTestIds(code, reference);
      return next === code ? null : { code: next, map: null };
    },
  };
}
