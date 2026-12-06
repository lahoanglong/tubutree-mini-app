#!/usr/bin/env node
/**
 * Chốt an toàn migration (P-T-290, theo tubu-migration-safety-audit): chỉ quét migration MỚI so với nhánh gốc, báo đỏ khi:
 *  - ADD_CONSTRAINT_NOT_VALID: ADD CONSTRAINT CHECK/FOREIGN KEY trên bảng có sẵn mà thiếu NOT VALID (quét cả bảng dưới khoá ghi);
 *  - UPDATE_BATCH: UPDATE bảng có sẵn không có LIMIT (ghi lại cả bảng trong một giao dịch);
 *  - INDEX_CONCURRENTLY: CREATE [UNIQUE] INDEX không CONCURRENTLY trên bảng lớn (BIG_TABLES);
 *  - DROP_DESTRUCTIVE: DROP TABLE / DROP COLUMN.
 * Bảng tạo trong chính migration đó (rỗng) được miễn. Ngoại lệ có chủ đích: dòng ngay trước câu lệnh
 *   -- migration-guard: allow <RULE> <lý do bắt buộc>
 * Chạy: node scripts/ci/check-migrations.mjs [--base origin/main] | [--files a.sql b.sql]. Không cần DB, chỉ đọc.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const BIG_TABLES = new Set(['orders', 'users', 'reviews', 'points_transactions', 'notifications']);
const ALLOW_RE = /^--\s*migration-guard:\s*allow\s+([A-Z_]+)\s+(\S.*)$/;

/** Tách câu lệnh theo `;` ngoài chuỗi, chú thích, và khối $tag$...$tag$; giữ các dòng allow đứng ngay trước câu lệnh. */
function splitStatements(sql) {
  const out = [];
  let cur = '';
  let allows = [];
  let i = 0;
  const flush = () => {
    if (cur.trim()) out.push({ text: cur.replace(/\s+/g, ' ').trim(), allows });
    cur = '';
    allows = [];
  };
  while (i < sql.length) {
    const c = sql[i];
    const two = sql.slice(i, i + 2);
    if (two === '--') {
      const end = sql.indexOf('\n', i);
      const line = sql.slice(i, end === -1 ? sql.length : end).trim();
      const m = ALLOW_RE.exec(line);
      if (m) allows.push(m[1]);
      i = end === -1 ? sql.length : end;
    } else if (two === '/*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      cur += ' ';
    } else if (c === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") break;
        else j += 1;
      }
      cur += "''";
      i = j + 1;
    } else if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        const body = sql.slice(i + tag.length, end === -1 ? sql.length : end);
        cur += ` ${body} `;
        i = end === -1 ? sql.length : end + tag.length;
      } else {
        cur += c;
        i += 1;
      }
    } else if (c === ';') {
      flush();
      i += 1;
    } else {
      cur += c;
      i += 1;
    }
  }
  flush();
  return out;
}

const ident = String.raw`"?(\w+)"?`;

export function scanMigrationSql(sql) {
  const statements = splitStatements(sql);
  const created = new Set();
  for (const s of statements) for (const m of s.text.matchAll(new RegExp(String.raw`CREATE TABLE\s+(?:IF NOT EXISTS\s+)?${ident}`, 'gi'))) created.add(m[1].toLowerCase());
  const isNew = (t) => created.has(t.toLowerCase());
  const violations = [];
  const add = (s, rule, message) => {
    if (!s.allows.includes(rule)) violations.push({ rule, message, statement: s.text.slice(0, 220) });
  };
  for (const s of statements) {
    for (const m of s.text.matchAll(new RegExp(String.raw`ALTER TABLE\s+(?:ONLY\s+)?(?:IF EXISTS\s+)?${ident}[^;]*?ADD CONSTRAINT[^;]*?\b(CHECK|FOREIGN KEY)\b[^;]*`, 'gi'))) {
      if (!isNew(m[1]) && !/NOT VALID/i.test(m[0])) add(s, 'ADD_CONSTRAINT_NOT_VALID', `${m[2].toUpperCase()} trên bảng có sẵn "${m[1]}" thiếu NOT VALID (sau đó VALIDATE CONSTRAINT).`);
    }
    for (const m of s.text.matchAll(new RegExp(String.raw`(?<!DO )\bUPDATE\s+${ident}\s+SET\b[^;]*`, 'gi'))) {
      if (!isNew(m[1]) && !/\bLIMIT\b/i.test(m[0])) add(s, 'UPDATE_BATCH', `UPDATE cả bảng có sẵn "${m[1]}" không chia lô (thêm LIMIT, chạy từng lô).`);
    }
    for (const m of s.text.matchAll(new RegExp(String.raw`CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY\b)(?:IF NOT EXISTS\s+)?"?\w+"?\s+ON\s+(?:ONLY\s+)?${ident}`, 'gi'))) {
      if (BIG_TABLES.has(m[1].toLowerCase()) && !isNew(m[1])) add(s, 'INDEX_CONCURRENTLY', `CREATE INDEX trên bảng lớn "${m[1]}" không CONCURRENTLY (khoá ghi cả bảng).`);
    }
    for (const m of s.text.matchAll(/\bDROP\s+TABLE\b/gi)) add(s, 'DROP_DESTRUCTIVE', `DROP TABLE không đảo ngược được (${m[0]}).`);
    for (const m of s.text.matchAll(/\bDROP\s+COLUMN\b/gi)) add(s, 'DROP_DESTRUCTIVE', `DROP COLUMN không đảo ngược được (${m[0]}).`);
  }
  return violations;
}

function newMigrationFiles(base) {
  const out = execFileSync('git', ['diff', '--name-only', '--diff-filter=A', `${base}...HEAD`, '--', 'apps/api/prisma/migrations'], { encoding: 'utf8' });
  return out.split('\n').filter((f) => f.endsWith('/migration.sql'));
}

function main(argv) {
  const filesAt = argv.indexOf('--files');
  const baseAt = argv.indexOf('--base');
  const base = baseAt >= 0 ? argv[baseAt + 1] : 'origin/main';
  let files;
  if (filesAt >= 0) files = argv.slice(filesAt + 1).filter((a) => !a.startsWith('--'));
  else {
    try {
      files = newMigrationFiles(base);
    } catch (e) {
      console.error(`check-migrations: không so được với ${base} (${String(e.message).split('\n')[0]}); bỏ qua. Cần fetch-depth 0 hoặc --base.`);
      return 0;
    }
  }
  let bad = 0;
  for (const f of files) {
    for (const v of scanMigrationSql(readFileSync(f, 'utf8'))) {
      bad += 1;
      console.error(`${f}: [${v.rule}] ${v.message}\n    ${v.statement}`);
    }
  }
  if (bad > 0) {
    console.error(`\ncheck-migrations: ${bad} vi phạm. Sửa, hoặc ghi ngoại lệ có lý do: "-- migration-guard: allow <RULE> <lý do>" ngay trước câu lệnh.`);
    return 1;
  }
  console.log(`check-migrations: ${files.length} migration mới, không vi phạm.`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
