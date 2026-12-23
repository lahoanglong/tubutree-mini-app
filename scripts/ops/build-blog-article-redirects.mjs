#!/usr/bin/env node
// Sinh luật 301 cho các bài blog.tubutree.com đã chuyển sang https://tubutree.com/cam-nang/<slug>.
// Nguồn duy nhất: apps/web/src/lib/blog-migrated-posts.json (middleware của web đọc cùng tệp, nên hai tên miền luôn cùng đích).
// Chỉ ghi tệp trong repo, không gọi mạng, KHÔNG cài lên máy chủ. Hướng dẫn cài và gỡ: ops/blog-wp/README-chuyen-bai.md.
//
//   node scripts/ops/build-blog-article-redirects.mjs                # ghi ops/blog-wp/blog-article-redirects.{htaccess,nginx.conf} (mã 301)
//   node scripts/ops/build-blog-article-redirects.mjs --status 302 [--format nginx]   # in bản thử mã 302 (mặc định htaccess) ra màn hình, KHÔNG ghi tệp
//   node scripts/ops/build-blog-article-redirects.mjs --check        # so từng byte với tệp đã commit; lệch thì mã thoát 1
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APEX = 'https://tubutree.com';
const CACHE_CONTROL = 'public, max-age=3600';
const TABLE_FILE = fileURLToPath(new URL('../../apps/web/src/lib/blog-migrated-posts.json', import.meta.url));
export const OUT_HTACCESS = fileURLToPath(new URL('../../ops/blog-wp/blog-article-redirects.htaccess', import.meta.url));
export const OUT_NGINX = fileURLToPath(new URL('../../ops/blog-wp/blog-article-redirects.nginx.conf', import.meta.url));

/** Khoá và đích đi thẳng vào regex và Location của máy chủ, nên chỉ nhận đúng dạng đường dẫn bài và slug. */
export function buildRules(table) {
  return Object.entries(table)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, target]) => {
      const m = /^\/(\d{4}\/\d{2}\/\d{2})\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path);
      if (!m) throw new Error(`đường dẫn bài blog không hợp lệ: ${path}`);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(target)) throw new Error(`slug Cẩm nang không hợp lệ: ${target}`);
      // WordPress tự đoán /<slug>/ rồi 301 sang địa chỉ có ngày: bắt luôn dạng ngắn để khách đi một chặng.
      return { pattern: `(?:${m[1]}/)?${m[2]}(?:/.*)?$`, to: `${APEX}/cam-nang/${target}` };
    });
}

const header = (kind, status) => `# ${kind}: bài blog.tubutree.com đã chuyển sang ${APEX}/cam-nang/<slug> (mã ${status}).
# TỆP SINH TỰ ĐỘNG bởi scripts/ops/build-blog-article-redirects.mjs từ apps/web/src/lib/blog-migrated-posts.json. KHÔNG sửa tay.
# CHƯA CÀI. Cách cài, kiểm và gỡ từng bước: ops/blog-wp/README-chuyen-bai.md.
# Query (utm, ref) được giữ. Đích cố định, không chép đường dẫn của request. REST /wp-json và ảnh /wp-content không khớp luật nào.
`;

export function renderHtaccess(rules, status = 301) {
  return [
    `${header('Apache/LiteSpeed (.htaccess)', status)}# VỊ TRÍ: đầu tệp .htaccess, TRÊN "# BEGIN LSCACHE" và "# BEGIN WordPress". Dán dưới khối WordPress thì luật không chạy.`,
    '',
    '# BEGIN TUBU CAM NANG',
    '<IfModule mod_rewrite.c>',
    'RewriteEngine On',
    ...rules.map((r) => `RewriteRule ^${r.pattern} ${r.to} [NC,R=${status},L,E=BLOGARTICLE:1]`),
    '</IfModule>',
    '<IfModule mod_headers.c>',
    `Header always set Cache-Control "${CACHE_CONTROL}" env=BLOGARTICLE`,
    '</IfModule>',
    '# END TUBU CAM NANG',
    '',
  ].join('\n');
}

export function renderNginx(rules, status = 301) {
  return [
    `${header('nginx', status)}# VỊ TRÍ: trong khối server { } của blog.tubutree.com, TRÊN mọi "location ~" khác (nginx lấy regex khớp đầu tiên).`,
    '',
    '# BEGIN TUBU CAM NANG',
    ...rules.map((r) => `location ~* "^/${r.pattern}" { add_header Cache-Control "${CACHE_CONTROL}" always; return ${status} ${r.to}$is_args$args; }`),
    '# END TUBU CAM NANG',
    '',
  ].join('\n');
}

export function parseStatus(argv) {
  const i = argv.indexOf('--status');
  if (i === -1) return 301;
  const v = Number(argv[i + 1]);
  if (v !== 301 && v !== 302) throw new Error('--status chỉ nhận 301 hoặc 302');
  return v;
}

function parseFormat(argv) {
  const i = argv.indexOf('--format');
  const v = i === -1 ? 'htaccess' : argv[i + 1];
  if (v !== 'htaccess' && v !== 'nginx') throw new Error('--format chỉ nhận htaccess hoặc nginx');
  return v;
}

function main() {
  const rules = buildRules(JSON.parse(readFileSync(TABLE_FILE, 'utf8')));
  if (parseStatus(process.argv) === 302) {
    process.stdout.write((parseFormat(process.argv) === 'nginx' ? renderNginx : renderHtaccess)(rules, 302));
    return;
  }
  for (const [file, text] of [[OUT_HTACCESS, renderHtaccess(rules)], [OUT_NGINX, renderNginx(rules)]]) {
    if (!process.argv.includes('--check')) {
      writeFileSync(file, text);
      console.log(`đã ghi ${file} (${rules.length} bài)`);
    } else if (readFileSync(file, 'utf8') === text) console.log(`khớp: ${file}`);
    else {
      console.error(`LỆCH: ${file} không trùng byte với bản sinh lại`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 2;
  }
}
