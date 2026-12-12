import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/**
 * Tên chunk `assets/<tên>.<băm 7>.module.js` (~35 B) lặp ở mọi lệnh import và trong bản đồ preload của Vite (~1 900 lần); Zalo cân tổng byte thô.
 * Sau khi mọi bước khác xong, chunk dùng chung đổi sang `assets/<4 ký tự>.module.js` và mọi chỗ nhắc tới tên cũ (mã mọi chunk, index.html) viết lại theo.
 * Mã 4 ký tự lấy từ băm của TÊN CŨ, mà tên cũ chứa băm nội dung và băm phụ thuộc của Rollup: đổi nội dung thì tên mới đổi theo, nên chống đệm cũ như trước.
 * Chữ thường vì bản build có thể chạy trên ổ không phân biệt hoa thường.
 *
 * KHÔNG đổi tên các chunk mà CI dò theo tên (`scripts/ci/mini-lazy-chunks.cjs`: LAZY_ONLY, NOT_EAGER; `scripts/ci/bundle-budget.cjs`: `mini-*`),
 * entry và vendor: `build-short-chunk-names.spec.ts` đối chiếu danh sách giữ tên với hai mảng trong `mini-lazy-chunks.cjs`.
 * Đặt `TUBU_KEEP_CHUNK_NAMES=1` để build giữ nguyên tên (gỡ lỗi).
 */

export const KEPT_CHUNK_NAMES: ReadonlySet<string> = new Set([
  'share-poster-png',
  'arcade-canvas',
  'arcade-game-overlay',
  'mini-round-shell',
  'game-matcher',
  'home-below',
  'home-quiz-sheet',
  'product-story-showcase',
  'ai-advisor',
  'support-chat',
  'repurchase-due-card',
  'christmas-home',
  'christmas-garden',
  'tet-home',
  'post-scan-offer',
  'shop-copy',
  'snowfall',
]);

const KEPT_CHUNK_PREFIX = /^(?:mini-|vendor-)/;
const CHUNK_FILE = /^assets\/(.+)\.[A-Za-z0-9_-]{7}\.module\.js$/;
const SHORT_ID_LEN = 4;

export function keepsChunkName(name: string): boolean {
  return KEPT_CHUNK_NAMES.has(name) || KEPT_CHUNK_PREFIX.test(name);
}

type ChunkLike = {
  type: 'chunk';
  fileName: string;
  isEntry: boolean;
  code: string;
  imports: string[];
  dynamicImports: string[];
  implicitlyLoadedBefore: string[];
  importedBindings: Record<string, string[]>;
};
type AssetLike = { type: 'asset'; fileName: string; source: string | Uint8Array };
type BundleLike = Record<string, ChunkLike | AssetLike>;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function shortId(oldFile: string, taken: ReadonlySet<string>): string {
  const digest = BigInt(`0x${createHash('sha256').update(oldFile).digest('hex')}`);
  for (let len = SHORT_ID_LEN; len <= 12; len++) {
    let n = digest;
    let id = '';
    for (let i = 0; i < len; i++) {
      id += (n % 36n).toString(36);
      n /= 36n;
    }
    if (!taken.has(`assets/${id}.module.js`)) return id;
  }
  throw new Error(`không đặt được tên ngắn cho ${oldFile}`);
}

/** Đổi tên chunk trong `bundle` tại chỗ; trả bảng tên cũ → tên mới (đường dẫn đầy đủ `assets/…`). */
export function shortenChunkNames(bundle: BundleLike): Map<string, string> {
  const taken = new Set(Object.keys(bundle));
  const renames = new Map<string, string>();
  for (const key of Object.keys(bundle).sort()) {
    const item = bundle[key]!;
    if (item.type !== 'chunk' || item.isEntry) continue;
    const m = CHUNK_FILE.exec(item.fileName);
    if (!m || keepsChunkName(m[1]!)) continue;
    const next = `assets/${shortId(item.fileName, taken)}.module.js`;
    taken.add(next);
    renames.set(item.fileName, next);
  }
  if (renames.size === 0) return renames;

  const base = (file: string): string => file.slice(file.lastIndexOf('/') + 1);
  const byBase = new Map([...renames].map(([from, to]) => [base(from), base(to)]));
  const pattern = new RegExp(`(?<![\\w.$-])(?:${[...byBase.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![\\w$-])`, 'g');
  const rewrite = (text: string): string => text.replace(pattern, (hit) => byBase.get(hit) ?? hit);
  const rename = (file: string): string => renames.get(file) ?? file;

  for (const item of Object.values(bundle)) {
    if (item.type === 'chunk') {
      item.code = rewrite(item.code);
      item.imports = item.imports.map(rename);
      item.dynamicImports = item.dynamicImports.map(rename);
      item.implicitlyLoadedBefore = item.implicitlyLoadedBefore.map(rename);
      item.importedBindings = Object.fromEntries(Object.entries(item.importedBindings).map(([file, names]) => [rename(file), names]));
    } else if (item.fileName.endsWith('.html') && typeof item.source === 'string') {
      item.source = rewrite(item.source);
    }
  }
  for (const [from, to] of renames) {
    const item = bundle[from]!;
    delete bundle[from];
    item.fileName = to;
    bundle[to] = item;
  }
  return renames;
}

/** Chạy sau mọi `generateBundle` khác (`order: 'post'`) và trước `writeBundle` của zmp-vite-plugin, plugin này đọc tên chunk để ghi app-config.json. */
export function shortChunkNamesPlugin(): Plugin {
  return {
    name: 'tubu:short-chunk-names',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        if (process.env.TUBU_KEEP_CHUNK_NAMES === '1') return;
        const renames = shortenChunkNames(bundle as unknown as BundleLike);
        this.info(`đổi ${renames.size} chunk sang tên ngắn`);
      },
    },
  };
}
