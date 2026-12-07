import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CỔNG: mọi script dưới apps/api/scripts có `new PrismaClient(` phải import `db-target-guard`. Danh sách LEGACY là các script có từ trước cổng, chưa chuyển;
 * nó chỉ được thu nhỏ (script đã chuyển thì xoá khỏi danh sách, spec này bắt nếu để sót), không bao giờ thêm tên mới.
 */
const LEGACY_UNGUARDED = new Set([
  'scripts/audit-price-hygiene.ts',
  'scripts/audit-review-product-match.ts',
  'scripts/backfill-analytics-2026-09.ts',
  'scripts/backfill-expiry-eod.ts',
  'scripts/backfill-first-order-subtotal.ts',
  'scripts/backfill-ns1.ts',
  'scripts/dev-token.ts',
  'scripts/go-live-check.ts',
  'scripts/grant-admin.js',
  'scripts/import-blog-articles.ts',
  'scripts/import-shorts.ts',
  'scripts/loadtest/pool-exhaust.mjs',
  'scripts/loadtest/seed.ts',
  'scripts/pancake-marketplace-probe.ts',
  'scripts/pancake-self-edit-probe.ts',
  'scripts/reconcile-points.ts',
  'scripts/reconcile-wallet.ts',
  'scripts/sample-storefronts.ts',
  'scripts/set-coupon-titles-1212.ts',
  'scripts/setup-campaign-1212-tet.ts',
  'scripts/w248/seed.ts',
  'scripts/w285/two-process.ts',
  'scripts/wp-image-sync.ts',
]);

const LEGACY_MAX = 23;

export interface ScriptFile {
  path: string;
  text: string;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\'"`])\/\/[^\n]*/g, '$1');
}

const escapeRe = (n: string) => n.replace(/[$]/g, '\\$&');

/** Tên cục bộ của PrismaClient / PrismaService: gốc + mọi bí danh qua `import { X as Y }` hoặc `const { X: Y } = require(...)`. */
function clientNames(code: string, exported: string, modulePath: RegExp): string[] {
  const names = new Set([exported]);
  const specifiers = [
    ...[...code.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)].map((m) => [m[1]!, m[2]!, ' as '] as const),
    ...[...code.matchAll(/\{([^}]*)\}\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => [m[1]!, m[2]!, ':'] as const),
  ];
  for (const [list, from, sep] of specifiers) {
    if (!modulePath.test(from)) continue;
    for (const part of list.split(',')) {
      const [orig, alias] = part.split(sep === ' as ' ? /\s+as\s+/ : ':').map((x) => x.trim());
      if (orig === exported && alias) names.add(alias);
    }
  }
  return [...names];
}

interface PrismaUse {
  opens: boolean;
  guarded: boolean;
}

/** `opens`: file mở kết nối Prisma theo cách nào đó. `guarded`: import cổng thật + MỌI `new PrismaClient(` nhận `guardedPrismaOptions(` và không có đường mở nào đọc env. */
export function analyzePrismaUse(raw: string): PrismaUse {
  const code = stripComments(raw);
  const clients = clientNames(code, 'PrismaClient', /^@prisma\/client$/);
  const services = clientNames(code, 'PrismaService', /prisma\.service$/);
  const newOf = (names: string[]) => new RegExp(`new\\s*\\(?\\s*(?:[\\w$]+\\.)*(?:${names.map(escapeRe).join('|')})\\b\\s*\\)?\\s*\\(`, 'g');
  const clientNews = [...code.matchAll(newOf(clients))];
  const serviceNews = [...code.matchAll(newOf(services))];
  const inlineRequire = /require\(\s*['"]@prisma\/client['"]\s*\)\s*\.\s*PrismaClient/.test(code);
  const extendsPrisma = new RegExp(`extends\\s+(?:[\\w$]+\\.)*(?:${[...clients, ...services].map(escapeRe).join('|')})\\b`).test(code);
  const appContext = /createApplicationContext\s*\(/.test(code);

  const opens = clientNews.length > 0 || serviceNews.length > 0 || inlineRequire || extendsPrisma || appContext;
  const hasImport = /(?:from\s*|require\(\s*|import\(\s*)['"][^'"]*\/db-target-guard['"]/.test(code);
  const everyClientGuarded = clientNews.every((m) => /^\s*guardedPrismaOptions\s*\(/.test(code.slice(m.index! + m[0].length)));
  const guarded = hasImport && everyClientGuarded && serviceNews.length === 0 && !inlineRequire && !extendsPrisma && !appContext;
  return { opens, guarded };
}

export function findUnguardedPrismaScripts(files: readonly ScriptFile[], legacy: ReadonlySet<string> = LEGACY_UNGUARDED): string[] {
  return files
    .filter((f) => {
      const u = analyzePrismaUse(f.text);
      return u.opens && !u.guarded && !legacy.has(f.path);
    })
    .map((f) => f.path);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|mts|js|mjs|cjs)$/.test(n) ? [p] : [];
  });
}

const API_ROOT = join(__dirname, '../..');
const files: ScriptFile[] = walk(join(API_ROOT, 'scripts')).map((p) => ({ path: relative(API_ROOT, p), text: readFileSync(p, 'utf8') }));

const IMPORT_GUARD = "import { guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\n";
const fakeFile = (text: string): ScriptFile => ({ path: 'scripts/fake-new-script.ts', text });
const flagged = (text: string) => findUnguardedPrismaScripts([fakeFile(text)]);

describe('cổng db-target-guard cho scripts/', () => {
  it('không script mới nào mở PrismaClient mà không qua cổng', () => {
    expect(findUnguardedPrismaScripts(files)).toEqual([]);
  });

  it('cổng bắn: script giả mở DB bằng mọi cách phải bị bắt', () => {
    const fake = fakeFile("import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient();");
    expect(findUnguardedPrismaScripts([fake])).toEqual(['scripts/fake-new-script.ts']);
    const cases: [string, string][] = [
      ['khoảng trắng lạ', 'const p = new   PrismaClient ({});'],
      ['new PrismaService()', "import { PrismaService } from '../src/prisma/prisma.service';\nconst p = new PrismaService();"],
      ['new ns.PrismaClient', "import * as P from '@prisma/client';\nconst p = new P.PrismaClient();"],
      ['extends PrismaClient', "import { PrismaClient } from '@prisma/client';\nclass Db extends PrismaClient {}"],
      ['extends PrismaService', "import { PrismaService } from '../src/prisma/prisma.service';\nclass Db extends PrismaService {}"],
      ['createApplicationContext', "import { NestFactory } from '@nestjs/core';\nconst app = await NestFactory.createApplicationContext(AppModule);"],
      ['bí danh import PrismaClient', "import { PrismaClient as Db } from '@prisma/client';\nconst p = new Db();"],
      ['bí danh import nhiều tên', "import { Prisma, PrismaClient as Db, Role } from '@prisma/client';\nconst p = new Db({});"],
      ['bí danh PrismaService', "import { PrismaService as Svc } from '../src/prisma/prisma.service';\nconst p = new Svc();"],
      ['bí danh require', "const { PrismaClient: C } = require('@prisma/client');\nconst p = new C();"],
      ['require trực tiếp', "const p = new (require('@prisma/client').PrismaClient)();"],
      ['chữ guard chỉ nằm trong comment', "// see ../src/common/db-target-guard guardedPrismaOptions(\nimport { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient();"],
      ['chữ guard trong comment khối', "/* db-target-guard guardedPrismaOptions( */\nimport { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient();"],
      ['import guard nhưng client không dùng guardedPrismaOptions', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient();"],
      ['hai client, một cái qua cổng', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst a = new PrismaClient(guardedPrismaOptions(t));\nconst b = new PrismaClient();"],
      ['client thứ hai có tham số khác', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst a = new PrismaClient(guardedPrismaOptions(t));\nconst b = new PrismaClient({ log: [] });"],
      ['bí danh qua cổng nhưng PrismaService thêm', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nimport { PrismaService } from '../src/prisma/prisma.service';\nconst a = new PrismaClient(guardedPrismaOptions(t));\nconst b = new PrismaService();"],
    ];
    for (const [name, text] of cases) expect([name, flagged(text)]).toEqual([name, ['scripts/fake-new-script.ts']]);
  });

  it('cổng không bắn nhầm: dùng đúng cổng, không mở DB, hoặc chữ chỉ nằm trong comment/chuỗi', () => {
    const ok: [string, string][] = [
      ['qua cổng', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient(guardedPrismaOptions(target));"],
      ['qua cổng, bí danh', IMPORT_GUARD + "import { PrismaClient as Db } from '@prisma/client';\nconst p = new Db(guardedPrismaOptions(target));"],
      ['qua cổng, xuống dòng', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient(\n  guardedPrismaOptions(target),\n);"],
      ['qua cổng, require', "const { guardDbTarget, guardedPrismaOptions } = require('../src/common/db-target-guard');\nconst { PrismaClient } = require('@prisma/client');\nconst p = new PrismaClient(guardedPrismaOptions(t));"],
      ['không mở DB', "import { parseVnd } from '../src/modules/catalog/price-sheet-diff';\nconsole.log(parseVnd('1'));"],
      ['chỉ nhắc trong comment', "// không dùng new PrismaClient( ở đây\n/* new PrismaService() */\nconsole.log('x');"],
      ['chỉ import kiểu', "import type { PrismaClient } from '@prisma/client';\nexport type Db = PrismaClient;"],
    ];
    for (const [name, text] of ok) expect([name, flagged(text)]).toEqual([name, []]);
  });

  it('script thuộc danh sách legacy được miễn, nhưng danh sách không có tên thừa và không phình thêm', () => {
    expect(LEGACY_UNGUARDED.size).toBeLessThanOrEqual(LEGACY_MAX);
    const present = new Set(files.map((f) => f.path));
    for (const l of LEGACY_UNGUARDED) {
      expect([l, present.has(l)]).toEqual([l, true]);
      const f = files.find((x) => x.path === l)!;
      expect([l, findUnguardedPrismaScripts([f], new Set())]).toEqual([l, [l]]);
    }
  });
});
