import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * API ẩn Mỹ phẩm và thực phẩm bảo vệ sức khỏe với request mang `X-Client-Platform: miniapp` (apps/api/src/common/client-channel.ts),
 * để Mini App qua duyệt Zalo mà web vẫn bán đủ. Web chỉ được gửi `web` (hoặc không gửi): một chỗ gửi nhầm `miniapp` hay gửi giá trị
 * tính lúc chạy là web mất hàng mà không test nào khác bắt được.
 */
const SRC = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(full);
    return /\.(ts|tsx|js|mjs)$/.test(name) && !/\.(spec|test)\.[a-z]+$/.test(name) ? [full] : [];
  });
}

describe('web không bao giờ tự nhận là Mini App', () => {
  it('mọi chỗ gắn X-Client-Platform đều là chữ "web" viết cứng', () => {
    const found: { file: string; value: string | null }[] = [];
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, 'utf8');
      const rel = relative(SRC, file).split(sep).join('/');
      for (const m of text.matchAll(/X-Client-Platform['"`]\s*(\]\s*=|:|,)?\s*(['"`]([^'"`]*)['"`])?/gi)) {
        found.push({ file: rel, value: m[3] ?? null });
      }
    }
    expect(found.length).toBeGreaterThanOrEqual(5);
    expect(found.filter((f) => f.value !== 'web')).toEqual([]);
  });
});
