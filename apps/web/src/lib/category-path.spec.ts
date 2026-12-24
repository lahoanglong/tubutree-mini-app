import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { categoryPath, categorySlugOf } from './category-path';
import { EMPTY_SEARCH_STATE, browseUrl, categoryOnlyId, serializeSearchState } from './search-state';
import { pagedHref } from '@/components/catalog/browse-pager';
import { entryHref } from './browse-categories';
import { shellPath } from './shell-pathname';
import { miniappPathFor } from './route-map';

const slugOf = (id: string) => ({ c1: 'tay-rua', la: 'slug có dấu' })[id];
const only = (qs: string) => categoryOnlyId(new URLSearchParams(qs));

describe('categoryPath', () => {
  it('danh mục có slug: /danh-muc/<slug>; slug thiếu hoặc middleware sẽ chặn thì giữ địa chỉ theo id, không dẫn tới trang 404', () => {
    expect(categoryPath({ id: 'c1', slug: 'tay-rua' })).toBe('/danh-muc/tay-rua');
    for (const slug of [undefined, null, '', 'có dấu', 'a/b', 'a'.repeat(121)]) expect(categoryPath({ id: 'c 1', slug })).toBe('/san-pham?category=c%201');
  });

  it('đọc ngược slug từ đường dẫn, chỉ với đúng một đoạn', () => {
    expect(categorySlugOf('/danh-muc/tay-rua')).toBe('tay-rua');
    for (const p of ['/danh-muc', '/danh-muc/', '/danh-muc/a/b', '/san-pham/tay-rua', null]) expect(categorySlugOf(p)).toBeNull();
  });
});

describe('categoryOnlyId: URL chỉ có danh mục', () => {
  it('tham số theo dõi, page=1 và giá trị lọc không hợp lệ không làm nó thành trang lọc', () => {
    for (const qs of ['category=c1', 'category=c1&utm_source=zalo&ref=AN1&src=qr', 'page=1&category=c1', 'category=c1&sort=bay-ba', 'category=c1&all=1']) expect(only(qs), qs).toBe('c1');
  });

  it('kèm bộ lọc, từ khoá, sắp xếp, trang 2, focus, hay không có danh mục thì không', () => {
    for (const qs of ['', 'category=', 'category=c1&sort=newest', 'category=c1&q=x', 'category=c1&brand=Tubu', 'category=c1&inStock=1', 'category=c1&page=2', 'category=c1&focus=search', 'segment=eco']) {
      expect(only(qs), qs).toBeNull();
    }
  });
});

describe('địa chỉ danh sách', () => {
  it('chỉ danh mục: địa chỉ mới, giữ tham số lạ theo thứ tự; có gì khác hoặc không biết slug thì /san-pham', () => {
    const url = (qs: string) => browseUrl(new URLSearchParams(qs), slugOf);
    expect(url('category=c1&utm_source=zalo&ref=AN1&src=qr')).toBe('/danh-muc/tay-rua?utm_source=zalo&ref=AN1&src=qr');
    expect(url('category=c1&sort=newest&ref=AN1')).toBe('/san-pham?category=c1&sort=newest&ref=AN1');
    for (const id of ['khong-biet', 'la']) expect(url(`category=${id}`)).toBe(`/san-pham?category=${id}`);
    expect(url('')).toBe('/san-pham');
    expect(browseUrl(serializeSearchState({ ...EMPTY_SEARCH_STATE, category: 'c1' }), slugOf)).toBe('/danh-muc/tay-rua');
  });

  it('phân trang: trang 1 của danh mục về địa chỉ mới, trang 2 ở /san-pham', () => {
    const s = { ...EMPTY_SEARCH_STATE, category: 'c1' };
    expect(pagedHref(s, 1, undefined, slugOf)).toBe('/danh-muc/tay-rua');
    expect(pagedHref(s, 2, undefined, slugOf)).toBe('/san-pham?category=c1&page=2');
  });

  it('ô danh mục và phân khúc', () => {
    const base = { label: 'x', icon: (() => null) as never };
    expect(entryHref({ ...base, kind: 'category', key: 'c1', slug: 'tay-rua' })).toBe('/danh-muc/tay-rua');
    expect(entryHref({ ...base, kind: 'segment', key: 'eco' })).toBe('/san-pham?segment=eco');
  });
});

describe('vỏ trang và Mini App', () => {
  it('trang danh mục dùng vỏ của Danh mục (thanh đáy, mục đang chọn) và mở Mini App ở Danh mục', () => {
    expect(shellPath('/danh-muc/tay-rua')).toBe('/san-pham');
    expect(miniappPathFor('/danh-muc/tay-rua')).toBe('/browse');
  });
});

describe('không còn liên kết nội bộ trỏ ?category= đơn lẻ', () => {
  const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const CORE = path.resolve(SRC, '../../../packages/app-core/src');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return files(full);
      return /\.(tsx?|mjs)$/.test(name) && !/\.spec\./.test(name) ? [full] : [];
    });
  // Bỏ chú thích để câu giải thích địa chỉ cũ không bị tính là liên kết.
  const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('mã web và app-core không tự ghép địa chỉ danh mục theo id ngoài đường dự phòng của category-path.ts', () => {
    const hits = [...files(SRC), ...files(CORE)].filter((f) => /(?:san-pham|BROWSE_PATH\}|'\/san-pham'\})\?category=/.test(code(f))).map((f) => path.basename(f));
    expect(hits).toEqual(['category-path.ts']);
  });
});
