#!/usr/bin/env node
// Chỉ đọc: kiểm 10 bài nháp Cẩm nang trước khi chủ duyệt đăng. Không ghi DB, không đăng.
//   node scripts/check-cam-nang-drafts.mjs [--api=https://api.tubutree.com/api]
// Kiểm: đủ trường đầu tệp, slug khớp tên tệp, độ dài meta, dòng {{product:}} và `products:` trỏ tới món đang bán công khai,
// link nội bộ /cam-nang/<slug> trỏ tới bài nháp khác hoặc trang có thật, dòng lưu ý cuối.
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', '2026-11-30-cam-nang', 'bai-nhap');
const api = (process.argv.find((a) => a.startsWith('--api=')) ?? '--api=https://api.tubutree.com/api').slice(6);
const STATIC_ROUTES = new Set(['/bo-qua-tang', '/doi-rac', '/san-pham', '/tiet-kiem-refill', '/cam-nang']);

async function liveSlugs() {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const res = await fetch(`${api}/products?limit=100&page=${page}`);
    if (!res.ok) throw new Error(`products ${res.status}`);
    const rows = (await res.json()).data;
    all.push(...rows.map((p) => p.slug));
    if (rows.length < 100) break;
  }
  return new Set(all);
}

function parse(text) {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) return null;
  const head = m[1];
  const scalar = (k) => new RegExp(`^${k}:\\s*"?(.*?)"?\\s*$`, 'm').exec(head)?.[1];
  const products = [...(/^products:\n((?:  - .*\n?)+)/m.exec(head + '\n')?.[1] ?? '').matchAll(/- (\S+)/g)].map((x) => x[1]);
  return { head, body: m[2], scalar, products };
}

const files = readdirSync(DIR).filter((f) => /^\d\d-.*\.md$/.test(f)).sort();
const drafts = files.map((f) => ({ f, ...parse(readFileSync(join(DIR, f), 'utf8')) }));
const slugs = new Set(drafts.map((d) => d.scalar?.('slug')));
const live = await liveSlugs();
let problems = 0;
const report = (f, msg) => { problems++; console.log(`✗ ${f}: ${msg}`); };

for (const d of drafts) {
  if (!d.head) { report(d.f, 'không đọc được phần đầu tệp'); continue; }
  const slug = d.scalar('slug');
  if (!d.f.includes(slug)) report(d.f, `slug "${slug}" không khớp tên tệp`);
  for (const k of ['title', 'excerpt', 'focusKeyword', 'metaTitle', 'metaDesc', 'topic']) if (!d.scalar(k)) report(d.f, `thiếu ${k}`);
  const mt = d.scalar('metaTitle') ?? '';
  const md = d.scalar('metaDesc') ?? '';
  if (mt.length > 65) report(d.f, `metaTitle ${mt.length} > 65`);
  if (md.length < 100 || md.length > 155) report(d.f, `metaDesc ${md.length} ngoài 100–155`);
  const inBody = [...d.body.matchAll(/\{\{product:([^}]+)\}\}/g)].map((m) => m[1]);
  for (const s of new Set([...inBody, ...d.products])) if (!live.has(s)) report(d.f, `món "${s}" không có trên web công khai`);
  for (const s of d.products) if (!inBody.includes(s)) report(d.f, `món "${s}" có ở products: nhưng không có dòng {{product:}} trong bài`);
  for (const m of d.body.matchAll(/https:\/\/tubutree\.com(\/[^\s)"]*)/g)) {
    const path = m[1].replace(/[.,;]+$/, '');
    const art = /^\/cam-nang\/(.+)$/.exec(path)?.[1];
    if (art ? !slugs.has(art) : !STATIC_ROUTES.has(path)) report(d.f, `link nội bộ lạ: ${path}`);
  }
  const last = d.body.trim().split('\n').at(-1) ?? '';
  if (!/^\*?[^\n]*(không thay|tham khảo|thông tin)/i.test(last)) report(d.f, 'dòng cuối không giống dòng lưu ý bắt buộc');
  const words = d.body.trim().split(/\s+/).length;
  console.log(`  ${d.f}: ${words} tiếng, ${new Set(inBody).size} món, meta ${mt.length}/${md.length}`);
}
console.log(problems ? `\n${problems} vấn đề` : '\nCả 10 bài đạt');
process.exit(problems ? 1 : 0);
