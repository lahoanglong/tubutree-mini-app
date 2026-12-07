import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import * as ts from 'typescript';

/**
 * CỔNG: mọi file đích quét (thư mục scripts, các file .cli.ts trong src, các file ts ngay trong prisma của apps/api) mở kết nối Prisma phải import `db-target-guard`. Hai danh sách LEGACY là các file có từ trước cổng,
 * chưa chuyển; chúng chỉ được thu nhỏ (file đã chuyển thì xoá khỏi danh sách, spec này bắt nếu để sót) và kích thước bị ghim, không bao giờ thêm tên mới.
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

/** File CLI trong src/ và file prisma/ có từ trước khi cổng quét tới đó (còn 7: chưa chuyển, mỗi file cần xử lý riêng vì seed chạy qua `prisma db seed` và CLI chạy trong container chỉ có dist/). */
const LEGACY_UNGUARDED_APP = new Set([
  'prisma/check-partial-indexes.ts',
  'prisma/cleanup-demo-data.ts',
  'prisma/seed-game-mini.ts',
  'prisma/seed-reference.ts',
  'prisma/seed.ts',
  'src/modules/catalog/catalog-copy-enrichment.cli.ts',
  'src/modules/catalog/seo-backfill.cli.ts',
]);
const LEGACY_APP_MAX = 7;

/** File mà cổng quét: script vận hành, file .cli.ts trong src, và file ts ngay trong prisma (seed, kiểm tra). KHÔNG gồm spec, service, hay prisma/migrations. */
export function isScanTarget(path: string): boolean {
  return /^scripts\/.+\.(ts|mts|cts|js|mjs|cjs)$/.test(path) || /^src\/.+\.cli\.(ts|mts|cts|js|mjs|cjs)$/.test(path) || /^prisma\/[^/]+\.(ts|mts|cts|js|mjs|cjs)$/.test(path);
}

export interface ScriptFile {
  path: string;
  text: string;
}

const CLIENT_PROPS = new Set(['PrismaClient', 'PrismaService']);
const NEST_STARTERS = new Set(['create', 'createApplicationContext', 'createMicroservice']);
const GUARD_MODULE = /\/db-target-guard$/;

interface PrismaUse {
  opens: boolean;
  guarded: boolean;
}

const calleeName = (e: ts.Expression): string | null => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : null);
const literalArg = (c: ts.CallExpression): string | null => (c.arguments[0] && ts.isStringLiteralLike(c.arguments[0]) ? c.arguments[0].text : null);
const isRequireOrImport = (c: ts.CallExpression) => (ts.isIdentifier(c.expression) && c.expression.text === 'require') || c.expression.kind === ts.SyntaxKind.ImportKeyword;

/**
 * `opens`: file mở kết nối Prisma theo cách nào đó (đọc cây cú pháp TypeScript, nên chuỗi/comment không đánh lừa được: 'image/*', ' // ', chữ trong comment đều vô hại).
 * `guarded`: có import thật `db-target-guard` + lời gọi thật `guardDbTarget(` + MỌI chỗ dùng PrismaClient ở vị trí giá trị đều là `new X(guardedPrismaOptions(...))`;
 * gán lại, Reflect.construct, extends, PrismaService, NestFactory.create, createApplicationContext, dynamic import... đều tính là mở không qua cổng.
 */
export function analyzePrismaUse(raw: string, fileName = 'file.ts'): PrismaUse {
  const sf = ts.createSourceFile(fileName, raw, ts.ScriptTarget.Latest, true, /\.(m?js|cjs)$/.test(fileName) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const names = new Set(CLIENT_PROPS);
  const services = new Set(['PrismaService']);
  const nestNames = new Set(['NestFactory']);
  const testNames = new Set<string>();
  let hasGuardImport = false;
  let hasGuardCall = false;
  let opens = false;
  let unguardedUse = false;

  const addAlias = (orig: string, local: string) => {
    if (!CLIENT_PROPS.has(orig)) return;
    names.add(local);
    if (orig === 'PrismaService') services.add(local);
  };
  // Lượt 1: bí danh và dấu hiệu của cổng.
  const collect = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const clause = n.importClause;
      if (GUARD_MODULE.test(n.moduleSpecifier.text) && !clause?.isTypeOnly) hasGuardImport = true;
      if (clause && !clause.isTypeOnly && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          if (el.isTypeOnly) continue;
          const orig = (el.propertyName ?? el.name).text;
          addAlias(orig, el.name.text);
          // Bí danh của khởi động cả ứng dụng Nest: NestFactory (từ @nestjs/core) và Test (từ @nestjs/testing) tự dựng PrismaService đọc env.
          if (orig === 'NestFactory') nestNames.add(el.name.text);
          if (orig === 'Test' && n.moduleSpecifier.text === '@nestjs/testing') testNames.add(el.name.text);
        }
      }
    }
    if (ts.isBindingElement(n) && ts.isIdentifier(n.name)) {
      const orig = n.propertyName && ts.isIdentifier(n.propertyName) ? n.propertyName.text : n.name.text;
      if (n.propertyName && CLIENT_PROPS.has(orig)) opens = true;
      addAlias(orig, n.name.text);
    }
    if (ts.isCallExpression(n)) {
      if (isRequireOrImport(n) && GUARD_MODULE.test(literalArg(n) ?? '')) hasGuardImport = true;
      // Lời gọi cổng chỉ tính khi đối số thứ hai là object literal có khoá `apply` (script phải nói rõ có ghi DB hay không).
      if (calleeName(n.expression) === 'guardDbTarget' && n.arguments[1] && ts.isObjectLiteralExpression(n.arguments[1]) && n.arguments[1].properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText(sf) === 'apply')) hasGuardCall = true;
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);

  // Tái xuất PrismaClient/PrismaService (kể cả `export *`) từ file helper trong vùng quét cũng là mở Prisma không qua cổng.
  const reExportsPrisma = (n: ts.Node): boolean => {
    if (!ts.isExportDeclaration(n) || n.isTypeOnly || !n.moduleSpecifier || !ts.isStringLiteral(n.moduleSpecifier)) return false;
    const spec = n.moduleSpecifier.text;
    if (spec !== '@prisma/client' && !/\/prisma\.service$/.test(spec)) return false;
    if (!n.exportClause || ts.isNamespaceExport(n.exportClause)) return true;
    return n.exportClause.elements.some((e) => !e.isTypeOnly && CLIENT_PROPS.has((e.propertyName ?? e.name).text));
  };

  const guardedNew = (parent0: ts.Node, node0: ts.Node, serviceName: boolean): boolean => {
    // `new (PrismaClient)(guardedPrismaOptions(t))`: bỏ dấu ngoặc bọc.
    let parent = parent0;
    let node = node0;
    while (ts.isParenthesizedExpression(parent)) {
      node = parent;
      parent = parent.parent;
    }
    return (
    !serviceName &&
    ts.isNewExpression(parent) &&
    parent.expression === node &&
    !!parent.arguments?.[0] &&
    ts.isCallExpression(parent.arguments[0]) &&
    calleeName(parent.arguments[0].expression) === 'guardedPrismaOptions'
    );
  };
  const valueUse = (parent: ts.Node, node: ts.Node, serviceName: boolean) => {
    opens = true;
    if (!guardedNew(parent, node, serviceName)) unguardedUse = true;
  };
  const inTypePosition = (n: ts.Identifier): boolean => {
    const p = n.parent;
    if (ts.isExpressionWithTypeArguments(p)) return !(ts.isHeritageClause(p.parent) && p.parent.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(p.parent.parent));
    return ts.isTypeNode(p) || ts.isQualifiedName(p) || ts.isTypeQueryNode(p);
  };
  // Lượt 2: mọi chỗ dùng giá trị.
  const visit = (n: ts.Node): void => {
    if (reExportsPrisma(n)) {
      opens = true;
      unguardedUse = true;
    } else if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && testNames.has(n.expression.text) && n.name.text === 'createTestingModule') {
      opens = true;
      unguardedUse = true;
    } else if (ts.isPropertyAccessExpression(n) && CLIENT_PROPS.has(n.name.text)) valueUse(n.parent, n, n.name.text === 'PrismaService');
    else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && CLIENT_PROPS.has(n.argumentExpression.text)) valueUse(n.parent, n, n.argumentExpression.text === 'PrismaService');
    else if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && nestNames.has(n.expression.text) && NEST_STARTERS.has(n.name.text)) {
      opens = true;
      unguardedUse = true;
    } else if (ts.isIdentifier(n) && n.text === 'createApplicationContext' && ts.isCallExpression(n.parent) && n.parent.expression === n) {
      opens = true;
      unguardedUse = true;
    } else if (ts.isIdentifier(n) && names.has(n.text)) {
      const p = n.parent;
      const declaration =
        ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isExportSpecifier(p) || ts.isBindingElement(p) || ts.isVariableDeclaration(p) && p.name === n ||
        (ts.isPropertyAccessExpression(p) && p.name === n) || ts.isPropertyAssignment(p) && p.name === n ||
        // `x instanceof PrismaClient` chỉ kiểm kiểu, không mở kết nối.
        (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && p.right === n);
      if (!declaration && !inTypePosition(n)) valueUse(p, n, services.has(n.text));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);

  return { opens, guarded: opens ? hasGuardImport && hasGuardCall && !unguardedUse : true };
}

const ALL_LEGACY: ReadonlySet<string> = new Set([...LEGACY_UNGUARDED, ...LEGACY_UNGUARDED_APP]);

export function findUnguardedPrismaScripts(files: readonly ScriptFile[], legacy: ReadonlySet<string> = ALL_LEGACY): string[] {
  return files
    .filter((f) => {
      const u = analyzePrismaUse(f.text, f.path);
      return u.opens && !u.guarded && !legacy.has(f.path);
    })
    .map((f) => f.path);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|mts|cts|js|mjs|cjs)$/.test(n) ? [p] : [];
  });
}

const API_ROOT = join(__dirname, '../..');
const files: ScriptFile[] = [
  ...walk(join(API_ROOT, 'scripts')),
  ...walk(join(API_ROOT, 'src')),
  ...readdirSync(join(API_ROOT, 'prisma')).map((n) => join(API_ROOT, 'prisma', n)).filter((p) => statSync(p).isFile()),
]
  .map((p) => ({ path: relative(API_ROOT, p).split(sep).join('/'), full: p }))
  .filter((f) => isScanTarget(f.path))
  .map((f) => ({ path: f.path, text: readFileSync(f.full, 'utf8') }));

const IMPORT_GUARD = "import { guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\nconst t = guardDbTarget(process.env.DATABASE_URL, { apply: false });\n";
const IMPORT_GUARD_NO_CALL = "import { guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\n";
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
      ['chuỗi "image/*" làm hỏng bộ bỏ comment cũ', "import { PrismaClient } from '@prisma/client';\nconst accept = 'image/*';\nconst p = new PrismaClient();\n/** helper */\nfunction f() {}"],
      ['chuỗi có // cùng dòng', "import { PrismaClient } from '@prisma/client';\nconst u = ' // '; const p = new PrismaClient();"],
      ['gán lại const C = PrismaClient', "import { PrismaClient } from '@prisma/client';\nconst C = PrismaClient;\nconst p = new C();"],
      ['bí danh qua dynamic import', "const { PrismaClient: C } = await import('@prisma/client');\nconst p = new C();"],
      ['new (await import()).PrismaClient', "const p = new (await import('@prisma/client')).PrismaClient();"],
      ['default import rồi destructure', "import pc from '@prisma/client';\nconst { PrismaClient: C } = pc;\nconst p = new C();"],
      ['Reflect.construct', "import { PrismaClient } from '@prisma/client';\nconst p = Reflect.construct(PrismaClient, []);"],
      ['NestFactory.create', "import { NestFactory } from '@nestjs/core';\nconst app = await NestFactory.create(AppModule);"],
      ['chỉ parseDbTarget, không guardDbTarget', "import { parseDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\nimport { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient(guardedPrismaOptions(parseDbTarget(process.env.DATABASE_URL)));"],
      ['object giả đưa vào guardedPrismaOptions', IMPORT_GUARD_NO_CALL + "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient(guardedPrismaOptions({ url: process.env.DATABASE_URL } as any));"],
      ['import guard mà không gọi guardDbTarget', IMPORT_GUARD_NO_CALL + "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient(guardedPrismaOptions(target));"],
      ['đã có cổng nhưng bí danh qua destructure không dùng guardedPrismaOptions', IMPORT_GUARD + "import pc from '@prisma/client';\nconst { PrismaClient: C } = pc;\nconst p = new C();"],
      ['đã có cổng nhưng tham số là hàm khác', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient(otherOptions(t));"],
      ['guardDbTarget thiếu tuỳ chọn (không nói có ghi hay không)', "import { guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\nimport { PrismaClient } from '@prisma/client';\nconst t = guardDbTarget(process.env.DATABASE_URL);\nconst p = new PrismaClient(guardedPrismaOptions(t));"],
      ['guardDbTarget với object literal không có khoá apply', "import { guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\nimport { PrismaClient } from '@prisma/client';\nconst t = guardDbTarget(process.env.DATABASE_URL, { allowRemote: false });\nconst p = new PrismaClient(guardedPrismaOptions(t));"],
      ['guardDbTarget với biến làm tuỳ chọn (không thấy được apply)', "import { guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\nimport { PrismaClient } from '@prisma/client';\nconst t = guardDbTarget(process.env.DATABASE_URL, opts);\nconst p = new PrismaClient(guardedPrismaOptions(t));"],
      ['bí danh NestFactory', "import { NestFactory as NF } from '@nestjs/core';\nconst app = await NF.create(AppModule);"],
      ['bí danh NestFactory.createApplicationContext', "import { NestFactory as NF } from '@nestjs/core';\nconst app = await NF.createApplicationContext(AppModule);"],
      ['Test.createTestingModule dựng cả AppModule', "import { Test } from '@nestjs/testing';\nconst m = await Test.createTestingModule({ imports: [AppModule] }).compile();"],
      ['bí danh Test', "import { Test as T } from '@nestjs/testing';\nconst m = await T.createTestingModule({ imports: [AppModule] }).compile();"],
      ['tái xuất có bí danh từ @prisma/client', "export { PrismaClient as Db } from '@prisma/client';"],
      ['export * từ @prisma/client', "export * from '@prisma/client';"],
      ['export * as từ @prisma/client', "export * as P from '@prisma/client';"],
      ['tái xuất PrismaService', "export { PrismaService } from '../src/prisma/prisma.service';"],
      ['export * từ prisma.service', "export * from '../src/prisma/prisma.service';"],
      ['bí danh qua cổng nhưng PrismaService thêm', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nimport { PrismaService } from '../src/prisma/prisma.service';\nconst a = new PrismaClient(guardedPrismaOptions(t));\nconst b = new PrismaService();"],
    ];
    for (const [name, text] of cases) expect([name, flagged(text)]).toEqual([name, ['scripts/fake-new-script.ts']]);
  });

  it('cổng không bắn nhầm: dùng đúng cổng, không mở DB, hoặc chữ chỉ nằm trong comment/chuỗi', () => {
    const ok: [string, string][] = [
      ['qua cổng', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient(guardedPrismaOptions(target));"],
      ['qua cổng, bí danh', IMPORT_GUARD + "import { PrismaClient as Db } from '@prisma/client';\nconst p = new Db(guardedPrismaOptions(target));"],
      ['qua cổng, xuống dòng', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient(\n  guardedPrismaOptions(target),\n);"],
      ['qua cổng, require', "const { guardDbTarget, guardedPrismaOptions } = require('../src/common/db-target-guard');\nconst t = guardDbTarget(process.env.DATABASE_URL, { apply: false });\nconst { PrismaClient } = require('@prisma/client');\nconst p = new PrismaClient(guardedPrismaOptions(t));"],
      ['không mở DB', "import { parseVnd } from '../src/modules/catalog/price-sheet-diff';\nconsole.log(parseVnd('1'));"],
      ['chỉ nhắc trong comment', "// không dùng new PrismaClient( ở đây\n/* new PrismaService() */\nconsole.log('x');"],
      ['namespace Prisma chỉ dùng cho kiểu/hằng, không phải client', "import { Prisma } from '@prisma/client';\nconst d = new Prisma.Decimal(1);"],
      ['PrismaClient chỉ ở vị trí kiểu', "import { PrismaClient } from '@prisma/client';\nexport function f(p: PrismaClient): void { void p; }"],
      ['chuỗi image/* nhưng đã qua cổng', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst accept = 'image/*';\nconst p = new PrismaClient(guardedPrismaOptions(t));\n/** helper */"],
      ['apply viết tắt (shorthand)', "import { guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\nimport { PrismaClient } from '@prisma/client';\nconst apply = process.argv.includes('--apply');\nconst t = guardDbTarget(process.env.DATABASE_URL, { apply });\nconst p = new PrismaClient(guardedPrismaOptions(t));"],
      ['apply lấy từ đối số dòng lệnh', "import { guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';\nimport { PrismaClient } from '@prisma/client';\nconst t = guardDbTarget(process.env.DATABASE_URL, { apply: args.apply, allowRemote: args.allowRemote, confirmDb: args.confirmDb });\nconst p = new PrismaClient(guardedPrismaOptions(t));"],
      ['new (PrismaClient)(...) có ngoặc bọc, qua cổng', IMPORT_GUARD + "import { PrismaClient } from '@prisma/client';\nconst p = new (PrismaClient)(guardedPrismaOptions(t));"],
      ['x instanceof PrismaClient chỉ kiểm kiểu', "import { PrismaClient } from '@prisma/client';\nexport const isDb = (x: unknown) => x instanceof PrismaClient;"],
      ['tái xuất chỉ kiểu / không phải client', "export type { PrismaClient } from '@prisma/client';\nexport { Prisma } from '@prisma/client';"],
      ['NestFactory không import từ Nest (tên trùng) không bị gọi nhầm', "const Fake = { create: () => 1 };\nFake.create();"],
      ['chỉ import kiểu', "import type { PrismaClient } from '@prisma/client';\nexport type Db = PrismaClient;"],
    ];
    for (const [name, text] of ok) expect([name, flagged(text)]).toEqual([name, []]);
  });

  it('cổng quét tới src/**/*.cli.ts và prisma/*.ts, không quét spec/service/migrations', () => {
    const yes = ['scripts/a.cts', 'src/x/y.cli.cts', 'prisma/seed.cts', 'scripts/a.ts', 'scripts/w285/two-process.ts', 'scripts/x.mjs', 'src/modules/catalog/seo-backfill.cli.ts', 'src/a/b/c.cli.ts', 'prisma/seed.ts', 'prisma/new-seed.ts'];
    const no = ['src/modules/catalog/catalog.service.ts', 'src/common/db-target-guard.spec.ts', 'src/db.cli.spec.ts', 'src/main.ts', 'prisma/migrations/20260101/x.ts', 'prisma/schema.prisma', 'test/a.ts', 'src/x.cli.json'];
    for (const p of yes) expect([p, isScanTarget(p)]).toEqual([p, true]);
    for (const p of no) expect([p, isScanTarget(p)]).toEqual([p, false]);
    expect(files.some((f) => f.path.endsWith('.cli.ts'))).toBe(true);
    expect(files.some((f) => f.path === 'prisma/seed.ts')).toBe(true);
    expect(files.some((f) => /\.spec\.ts$/.test(f.path))).toBe(false);
  });

  it('cổng bắn trên file CLI/prisma mới: mở Prisma không qua cổng thì bị bắt', () => {
    for (const path of ['src/modules/x/new-fix.cli.ts', 'prisma/new-seed.ts']) {
      expect(isScanTarget(path)).toBe(true);
      expect(findUnguardedPrismaScripts([{ path, text: "import { PrismaClient } from '@prisma/client';\nconst p = new PrismaClient();" }])).toEqual([path]);
      expect(findUnguardedPrismaScripts([{ path, text: "import { PrismaClient } from '@prisma/client';\nimport { guardDbTarget, guardedPrismaOptions } from '../../common/db-target-guard';\nconst p = new PrismaClient(guardedPrismaOptions(guardDbTarget(process.env.DATABASE_URL, { apply: false })));" }])).toEqual([]);
    }
  });

  it('file thuộc danh sách legacy được miễn, nhưng danh sách không có tên thừa và không phình thêm', () => {
    expect(LEGACY_UNGUARDED.size).toBeLessThanOrEqual(LEGACY_MAX);
    expect(LEGACY_UNGUARDED_APP.size).toBeLessThanOrEqual(LEGACY_APP_MAX);
    const present = new Set(files.map((f) => f.path));
    for (const l of ALL_LEGACY) {
      expect([l, present.has(l)]).toEqual([l, true]);
      const f = files.find((x) => x.path === l)!;
      expect([l, findUnguardedPrismaScripts([f], new Set())]).toEqual([l, [l]]);
    }
  });
});
