import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from './manifest';
import { viewport } from './layout';

describe('manifest.webmanifest của web (W347)', () => {
  const m = manifest();

  it('có name, short_name, start_url "/", scope "/" và lang "vi"', () => {
    expect(m.name).toBe('Tubu Tree — Sống xanh An Lành');
    expect(m.short_name).toBe('Tubu Tree');
    expect(m.start_url).toBe('/');
    expect(m.scope).toBe('/');
    expect(m.lang).toBe('vi');
    expect(m.description).toBeTruthy();
  });

  it('theme_color của manifest trùng themeColor của viewport (một màu thương hiệu, forest-600 của design tokens)', () => {
    expect(m.theme_color).toBe(viewport.themeColor);
    const tokens = readFileSync(resolve(__dirname, '../../../../packages/design-tokens/src/tokens.css'), 'utf8');
    expect(tokens).toMatch(new RegExp(`--forest-600:\\s*${String(m.theme_color)}`, 'i'));
    expect(m.background_color).toBe('#FFFFFF');
  });

  it('không khai icons khi chưa đủ 192×192 và 512×512; không có service worker', () => {
    expect(m.icons).toBeUndefined();
    // Điều kiện để khai icons: có đủ hai cỡ. Hôm nay icon.png là 512 và apple-icon.png là 180 (đọc kích thước từ đầu tệp PNG).
    const size = (file: string) => {
      const buf = readFileSync(resolve(__dirname, file));
      return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
    };
    expect(size('icon.png')).toEqual([512, 512]);
    expect(size('apple-icon.png')).toEqual([180, 180]);
    for (const sw of ['../../public/sw.js', '../../public/service-worker.js', 'sw.ts']) expect(existsSync(resolve(__dirname, sw)), sw).toBe(false);
    expect(JSON.stringify(m)).not.toMatch(/serviceworker|service_worker/i);
  });

  it('display giữ cách mở như trang web thường (browser), không đổi sang khung ứng dụng', () => {
    expect(m.display).toBe('browser');
  });
});
