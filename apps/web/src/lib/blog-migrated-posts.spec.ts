// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { checkRuleTableOffline } from '../../../../scripts/ops/check-cutover-redirects.mjs';
import { middleware } from '../middleware';
import * as table from './legacy-wp-redirects';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (file: string) => readFileSync(`${REPO}${file}`, 'utf8');
const APEX = 'https://tubutree.com';
const BLOG = 'https://blog.tubutree.com';
const MOVED = Object.entries(table.BLOG_MIGRATED_POSTS);

type Rule = { re: RegExp; to: string };
/** Đọc luật từ chính tệp cài lên máy chủ, không từ bộ sinh, để test bắt được tệp cũ. */
const htaccessRules: Rule[] = [...read('ops/blog-wp/blog-article-redirects.htaccess').matchAll(/^RewriteRule (\S+) (\S+) \[NC,R=301,L/gm)].map((m) => ({ re: new RegExp(m[1]!, 'i'), to: m[2]! }));
const nginxRules: Rule[] = [...read('ops/blog-wp/blog-article-redirects.nginx.conf').matchAll(/^location ~\* "([^"]+)" \{[^}]*return 301 (https:[^$\s]+)\$is_args\$args;/gm)].map((m) => ({ re: new RegExp(m[1]!, 'i'), to: m[2]! }));
const vhostRules: Rule[] = [...read('ops/vietnix-vhost-apex.conf.cutover').matchAll(/^\s*RewriteRule (\^\/\S*) (https:\/\/blog\.\S+) \[R=301,L\]/gm)].map((m) => ({ re: new RegExp(m[1]!), to: m[2]! }));

type Server = 'htaccess' | 'nginx';
function blogNext(url: URL, server: Server): string | null {
  const path = server === 'htaccess' ? url.pathname.replace(/^\//, '') : url.pathname;
  const hit = (server === 'htaccess' ? htaccessRules : nginxRules).find((r) => r.re.test(path));
  return hit ? `${hit.to}${url.search}` : null;
}
/** Thứ tự thật ở tubutree.com: Apache trước, phần còn lại mới tới middleware của Next. */
function apexNext(url: URL): string | null {
  for (const r of vhostRules) {
    const m = r.re.exec(url.pathname);
    if (m) return `${r.to.replace(/\$(\d)/g, (_, n: string) => m[Number(n)] ?? '')}${url.search}`;
  }
  const res = middleware(new NextRequest(url, { headers: { host: url.host } }));
  const location = res.headers.get('location');
  return location ? new URL(location, url).href : null;
}
function follow(start: string, server: Server): string[] {
  const hops = [start];
  for (let next: string | null = start; next && hops.length < 10; ) {
    const url: URL = new URL(next);
    next = url.host === 'blog.tubutree.com' ? blogNext(url, server) : url.host === 'tubutree.com' ? apexNext(url) : null;
    if (next) hops.push(next);
  }
  return hops;
}

describe('bài blog đã chuyển sang Cẩm nang: chuyển hướng giữa tubutree.com và blog.tubutree.com', () => {
  it('bảng có đủ 5 bài Tết, khoá là đường dẫn ngày tháng, đích là slug hợp lệ', () => {
    // Nguồn: TET_2027_POSTS của lõi nhập bài (đọc chữ, không import chéo app).
    const tet = [...(read('apps/api/src/modules/articles/blog-import.core.ts').split('TET_2027_POSTS')[1] ?? '').split('];')[0]!.matchAll(/slug: '([^']+)'/g)].map((m) => m[1]);
    expect(tet).toHaveLength(5);
    expect(MOVED.map(([, slug]) => slug)).toEqual(expect.arrayContaining(tet));
    for (const [path, slug] of MOVED) {
      expect(path).toMatch(/^\/\d{4}\/\d{2}\/\d{2}\/[a-z0-9-]+$/);
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
  });

  it('tệp luật trên máy chủ blog có đúng một luật cho mỗi bài, ở cả hai dạng', () => {
    const targets = MOVED.map(([, slug]) => `${APEX}/cam-nang/${slug}`).sort();
    expect(htaccessRules.map((r) => r.to).sort()).toEqual(targets);
    expect(nginxRules.map((r) => r.to).sort()).toEqual(targets);
  });

  it.each(['htaccess', 'nginx'] as const)('từ cả hai tên miền, mọi dạng địa chỉ tới Cẩm nang sau đúng MỘT chặng, không vòng (%s)', (server) => {
    for (const [path, slug] of MOVED) {
      const target = `${APEX}/cam-nang/${slug}`;
      for (const start of [`${APEX}${path}/`, `${APEX}${path}`, `${APEX}${path}/feed/`, `${APEX}${path.toUpperCase()}/`, `${BLOG}${path}/`, `${BLOG}${path}`, `${BLOG}${path}/feed/`, `${BLOG}${path.slice(11)}/`]) {
        expect(follow(start, server), start).toEqual([start, target]);
      }
      const tagged = '?utm_source=fb&ref=CTV1';
      for (const origin of [APEX, BLOG]) expect(follow(`${origin}${path}/${tagged}`, server)).toEqual([`${origin}${path}/${tagged}`, `${target}${tagged}`]);
    }
  });

  it.each(['htaccess', 'nginx'] as const)('toàn bộ URL WordPress đang index: không URL nào lặp lại một địa chỉ hay đi quá một chặng giữa hai tên miền (%s)', (server) => {
    const inventory = read('scripts/ops/data/wp-live-urls-20261114.txt').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => new URL(l, APEX));
    expect(inventory.length).toBeGreaterThan(400);
    for (const url of inventory) {
      for (const origin of [APEX, BLOG]) {
        const hops = follow(`${origin}${url.pathname}${url.search}`, server);
        expect(new Set(hops).size, hops.join(' -> ')).toBe(hops.length);
        expect(hops.length, hops.join(' -> ')).toBeLessThanOrEqual(2);
      }
    }
  });

  it('bài chưa chuyển vẫn sang blog; slug chỉ giống phần đầu không bị kéo theo', () => {
    const near = '/2026/11/30/qua-tet-ca-phe-rang-xay/';
    expect(table.resolveLegacyWpPath(near)).toMatchObject({ location: `${BLOG}${near}` });
    for (const server of ['htaccess', 'nginx'] as const) {
      for (const path of [near, '/2025/11/30/qua-tet-ca-phe/', '/cam-nang/qua-tet-ca-phe', '/wp-json/wp/v2/posts/10149', '/']) expect(blogNext(new URL(path, BLOG), server), path).toBeNull();
    }
  });

  it('bộ kiểm chuyển hướng ngoại tuyến coi bài đã chuyển là hợp lệ', () => {
    const rows = checkRuleTableOffline(table, MOVED.map(([path]) => ({ path: `${path}/`, search: '' })), { requireRule: true });
    expect(rows.map((r: { verdict: string }) => r.verdict)).toEqual(MOVED.map(() => 'PASS'));
  });
});
