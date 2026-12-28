import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(web, p), 'utf8');
/** Khối khai báo của một selector trong tệp CSS. */
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('trang /tiet-kiem-refill (trang máy chủ)', () => {
  // `next build` lỗi khi trang máy chủ GỌI hàm lấy từ tệp 'use client'; test jsdom không thấy được.
  it('không import hàm (tên chữ thường) từ module lib nào mở đầu bằng use client', () => {
    const src = read('app/tiet-kiem-refill/page.tsx');
    const bad: string[] = [];
    for (const m of src.matchAll(/import \{([^}]*)\} from '@\/(lib\/[^']+)';/g)) {
      const file = [`${m[2]}.ts`, `${m[2]}.tsx`].find((f) => existsSync(resolve(web, f)));
      if (!file || !/^\s*'use client'/.test(read(file))) continue;
      for (const name of m[1]!.split(',').map((n) => n.trim())) if (/^[a-z]/.test(name)) bad.push(`${name} từ ${file}`);
    }
    expect(bad).toEqual([]);
  });
});

describe.each([
  ['web', 'components/mini/mini.css'],
  ['Mini App', '../../miniapp/src/css/refill-offer.css'],
])('hàng gọn %s: tên chai đủ 2 dòng, không cắt giá', (_app, file) => {
  const css = read(file);
  it('tên chai tối đa 2 dòng, không ép một dòng', () => {
    const r = rule(css, '.tubu-refill-offer-title');
    expect(r).toContain('-webkit-line-clamp: 2');
    expect(r).not.toContain('nowrap');
  });
  it('giá là dòng riêng, không co, không cắt', () => {
    const r = rule(css, '.tubu-refill-offer-price');
    expect(r).toContain('white-space: nowrap');
    expect(r).not.toMatch(/overflow|ellipsis|line-clamp/);
  });
});

describe('số đo đọc từ mã', () => {
  it('Mini: chú thích "Thay cho" ở thẻ đầy đủ cũng 2 dòng, không cắt một dòng', () => {
    const src = read('../../miniapp/src/pages/refill-deals.tsx');
    const caption = src.slice(src.indexOf('!compact && ('), src.indexOf('<PdpRefillOffer'));
    expect(caption).toContain('WebkitLineClamp: 2');
    expect(caption).not.toContain('nowrap');
  });

  it.each([
    ['web', 'app/gio-vang/flash-slots-view.tsx'],
    ['Mini App', '../../miniapp/src/pages/flash-sale.tsx'],
  ])('%s: câu giới hạn Giờ vàng thụt đúng lề trang như danh sách', (_app, file) => {
    const src = read(file);
    const at = src.indexOf('data-testid="flash-limit"');
    expect(src.slice(at, src.indexOf('>', at))).toContain('var(--space-gutter)');
  });
});
