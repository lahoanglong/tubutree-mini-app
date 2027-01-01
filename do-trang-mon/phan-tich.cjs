const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const dir = 'apps/web/.next';
const out = JSON.parse(fs.readFileSync('do-trang-mon/lab.json', 'utf8'));
const scripts = [...new Set(Object.values(out.lab).flatMap((l) => l.runs.flatMap((r) => r.scripts)))];
const pages = JSON.parse(fs.readFileSync(path.join(dir, 'app-build-manifest.json'), 'utf8')).pages;
const pdpKey = /^\/(layout|global-error|error|not-found|loading|san-pham\/(\[slug\]\/)?(page|layout|error|not-found|loading))$/;
const first = new Set(Object.entries(pages).filter(([k]) => pdpKey.test(k)).flatMap(([, v]) => v));
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesBySource(code, map) {
  const res = {};
  const lines = code.split('\n');
  let src = 0;
  map.mappings.split(';').forEach((line, ln) => {
    let col = 0;
    const segs = [];
    for (const seg of line.split(',')) {
      if (!seg) continue;
      const v = [];
      let shift = 0;
      let n = 0;
      for (const ch of seg) {
        const d = B64.indexOf(ch);
        n += (d & 31) * 2 ** shift;
        if (d & 32) { shift += 5; continue; }
        v.push(n % 2 ? -Math.floor(n / 2) : n / 2);
        n = 0;
        shift = 0;
      }
      col += v[0];
      if (v.length > 1) src += v[1];
      segs.push([col, v.length > 1 ? map.sources[src] : '?']);
    }
    segs.forEach(([c, s], i) => {
      const end = i + 1 < segs.length ? segs[i + 1][0] : (lines[ln] ?? '').length;
      res[s] = (res[s] ?? 0) + end - c;
    });
  });
  return res;
}

const group = (s) => {
  const nm = s.split('node_modules/');
  if (nm.length > 1) {
    const p = nm.at(-1).split('/');
    return 'npm ' + (p[0].startsWith('@') ? `${p[0]}/${p[1]}` : p[0]);
  }
  return s.replace(/^webpack:\/\/_N_E\//, '').replace(/^(\.\.?\/)+/, '');
};

const total = { dau: {}, sau: {} };
const chunks = [];
for (const url of scripts) {
  const rel = decodeURIComponent(url.replace(/^\/_next\//, ''));
  const file = path.join(dir, rel);
  if (!fs.existsSync(file)) continue;
  const code = fs.readFileSync(file, 'utf8');
  const gz = zlib.gzipSync(code, { level: 9 }).length;
  const when = first.has(rel) ? 'dau' : 'sau';
  const parts = fs.existsSync(`${file}.map`) ? bytesBySource(code, JSON.parse(fs.readFileSync(`${file}.map`, 'utf8'))) : { [`(không có map) ${rel}`]: code.length };
  const sum = Object.values(parts).reduce((a, b) => a + b, 0) || 1;
  const grouped = {};
  for (const [s, b] of Object.entries(parts)) grouped[group(s)] = (grouped[group(s)] ?? 0) + (b / sum) * gz;
  for (const [g, b] of Object.entries(grouped)) total[when][g] = (total[when][g] ?? 0) + b;
  chunks.push({ when, rel, kb: +(gz / 1024).toFixed(1), top: Object.entries(grouped).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([g, b]) => `${g} ${(b / 1024).toFixed(1)}`) });
}
for (const [when, t] of Object.entries(total)) {
  console.log(`== ${when === 'dau' ? 'JS lần đầu (theo manifest)' : 'JS tải thêm sau đó'}: ${(Object.values(t).reduce((a, b) => a + b, 0) / 1024).toFixed(1)} KB gzip`);
  for (const [g, b] of Object.entries(t).sort((a, b) => b[1] - a[1])) if (b > 500) console.log(`${(b / 1024).toFixed(1).padStart(6)}  ${g}`);
}
console.log('== dòng thời gian lượt đầu (bắt đầu, xong, byte, tệp)');
for (const l of Object.values(out.lab)) for (const [p, s, e, n] of [...l.runs[0].resources].sort((a, b) => a[1] - b[1])) console.log(`T ${s} ${e} ${n} ${p.slice(-70)}`);
console.log('== chunk');
for (const c of chunks.sort((a, b) => b.kb - a.kb)) if (c.kb > 2) console.log(`${c.when} ${c.kb} ${c.rel}: ${c.top.join(' | ')}`);
