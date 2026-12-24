import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import * as ts from 'typescript';
import { AppModule } from '../app.module';
import { createValidationPipe } from './validation-pipe';
import { collectControllers, type Ctor } from './route-graph';

jest.mock('../config/env.validation', () => ({ validateEnv: (config: Record<string, unknown>) => config }));

const SRC = join(__dirname, '..');

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

interface ClassInfo { file: string; bare: string[]; extendsBase: boolean }
/** Mọi `class X` trong src (không spec) kèm các thuộc tính khai báo mà KHÔNG có decorator nào. */
const CLASSES = new Map<string, ClassInfo[]>();
for (const file of sourceFiles(SRC)) {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  sf.forEachChild(function visit(node) {
    if (ts.isClassDeclaration(node) && node.name) {
      const bare: string[] = [];
      for (const m of node.members) {
        if (!ts.isPropertyDeclaration(m) || m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)) continue;
        if (!(ts.canHaveDecorators(m) && (ts.getDecorators(m)?.length ?? 0) > 0)) bare.push(m.name.getText(sf));
      }
      const list = CLASSES.get(node.name.text) ?? [];
      list.push({ file: relative(SRC, file), bare, extendsBase: !!node.heritageClauses?.some((h) => h.token === ts.SyntaxKind.ExtendsKeyword) });
      CLASSES.set(node.name.text, list);
    }
    ts.forEachChild(node, visit);
  });
}

interface BodyParam { route: string; controller: string; handler: string; type: unknown }
function bodyParams(): BodyParam[] {
  const out: BodyParam[] = [];
  for (const controller of collectControllers(AppModule as unknown as Ctor)) {
    const prefix = (Reflect.getMetadata(PATH_METADATA, controller) as string | string[] | undefined) ?? '';
    const proto = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined || ![RequestMethod.POST, RequestMethod.PATCH, RequestMethod.PUT, RequestMethod.DELETE].includes(method)) continue;
      const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, name) ?? {}) as Record<string, { index: number; data?: unknown }>;
      const types = (Reflect.getMetadata('design:paramtypes', proto, name) ?? []) as unknown[];
      for (const [key, meta] of Object.entries(args)) {
        if (Number(key.split(':')[0]) !== RouteParamtypes.BODY || meta.data !== undefined) continue;
        const path = (Reflect.getMetadata(PATH_METADATA, handler) as string) ?? '';
        out.push({ route: `${RequestMethod[method]} /${[Array.isArray(prefix) ? prefix[0] : prefix, path].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1'), controller: controller.name, handler: name, type: types[meta.index] });
      }
    }
  }
  return out;
}

const PRIMITIVES: unknown[] = [Object, Array, String, Number, Boolean, undefined];

describe('Quét DTO body (P-T-257)', () => {
  const params = bodyParams();

  it('ValidationPipe toàn cục bật whitelist + forbidNonWhitelisted + transform và được gắn ở bootstrap', () => {
    const opts = (createValidationPipe() as unknown as { validatorOptions: { whitelist?: boolean; forbidNonWhitelisted?: boolean } }).validatorOptions;
    expect(opts.whitelist).toBe(true);
    expect(opts.forbidNonWhitelisted).toBe(true);
    expect(readFileSync(join(SRC, 'bootstrap.ts'), 'utf8')).toContain('app.useGlobalPipes(createValidationPipe())');
  });

  it('quét được đủ route ghi', () => {
    expect(params.length).toBeGreaterThan(100);
  });

  // Body KHÔNG là lớp DTO nên ValidationPipe (whitelist) không áp dụng. Mỗi dòng phải có lý do; thêm route mới vào đây là một quyết định cần người duyệt.
  const UNTYPED_BODY_ALLOWED: Record<string, string> = {
    'POST /webhooks/accesstrade': 'webhook đối tác, tự xác thực chữ ký/khoá trong handler',
    'POST /webhooks/cashback/:provider': 'webhook đối tác, tự xác thực chữ ký/khoá trong handler',
    'POST /webhooks/zalopay': 'webhook cổng thanh toán, kiểm MAC trong handler',
    'POST /webhooks/zalo-checkout': 'callback Checkout SDK của Zalo, kiểm mac + overallMac trong handler',
    'POST /webhooks/zalo-checkout/notify': 'notify COD của Checkout SDK, kiểm mac trong handler',
    'POST /webhooks/gomdon/:token': 'webhook đối tác, khoá trên đường dẫn',
    'POST /webhooks/gomdon': 'webhook đối tác, tự xác thực',
    'POST /webhooks/pancake': 'webhook Pancake, tự xác thực',
    'POST /webhooks/zalo-miniapp': 'webhook Zalo, kiểm x-zevent-signature',
    'POST /webhooks/zalo-oa': 'webhook Zalo OA, kiểm chữ ký',
    'POST /csp-report': 'trình duyệt gửi báo cáo CSP, định dạng do trình duyệt quyết định',
    'POST /integrations/mss/admin-command/order.confirm_payment': 'MSS gọi vào, HMAC v1 trên thân thô + issued_at khớp X-Mss-Timestamp; thân đọc tay (parseMssAdminCommand) để trả mã lỗi hợp đồng',
    'POST /integrations/mss/admin-command/order.staff_note': 'MSS gọi vào, HMAC v1 trên thân thô + issued_at khớp X-Mss-Timestamp; thân đọc tay (parseMssAdminCommand) để trả mã lỗi hợp đồng',
    'POST /integrations/mss/admin-command/order.status': 'MSS gọi vào, HMAC v1 trên thân thô + issued_at khớp X-Mss-Timestamp; thân đọc tay (parseMssAdminCommand) để trả mã lỗi hợp đồng',
    'POST /integrations/mss/catalog-changed': 'MSS gọi vào, HMAC + timestamp',
    'POST /integrations/mss/catalog-sync': 'MSS gọi vào, HMAC + timestamp',
    'POST /integrations/mss/order-event-results': 'MSS gọi vào, HMAC',
    'POST /integrations/mss/order-status': 'MSS gọi vào, HMAC',
    'POST /internal/zalo-bridge/events': 'cầu nối nội bộ, kiểm authorization',
    'POST /admin/eco-facts/import': 'ADMIN, thân đọc tay để lỗi nói đúng trường (ghi ở controller)',
    'POST /admin/eco-facts/refill-drafts': 'ADMIN, thân đọc tay',
    'POST /admin/eco-facts/approve-batch': 'ADMIN, thân đọc tay',
    'POST /admin/eco-facts/:id/approve': 'ADMIN, thân đọc tay',
  };

  it('mọi route ghi (POST/PATCH/PUT/DELETE) có @Body là lớp DTO, trừ danh sách cho phép có lý do', () => {
    const untyped = new Set(params.filter((p) => PRIMITIVES.includes(p.type)).map((p) => p.route));
    expect([...untyped].filter((r) => !(r in UNTYPED_BODY_ALLOWED)).sort()).toEqual([]);
    expect(Object.keys(UNTYPED_BODY_ALLOWED).filter((r) => !untyped.has(r))).toEqual([]);
  });

  it('mọi thuộc tính của lớp DTO dùng làm @Body (và mọi lớp tên *Dto/*Query/*Body) có ít nhất một decorator', () => {
    const names = new Set<string>();
    for (const p of params) if (typeof p.type === 'function' && !PRIMITIVES.includes(p.type)) names.add((p.type as { name: string }).name);
    for (const n of CLASSES.keys()) if (/(Dto|Query|Body)$/.test(n)) names.add(n);
    const bare: string[] = [];
    for (const name of names) for (const info of CLASSES.get(name) ?? []) if (info.bare.length > 0) bare.push(`${name} [${info.file}]: ${info.bare.join(', ')}`);
    expect(names.size).toBeGreaterThan(300);
    expect(bare.sort()).toEqual([]);
  });
});
