import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';
import { Prisma } from '@prisma/client';
import { foodDeliveryFor, storedFlowerOf } from '@tubutree/shared-types';
import { ORDER_JSON_ERASURE, type ErasureFields } from './order-json-erasure';

/**
 * Khoá JSON mới trong đơn phải được khai ở order-json-erasure.ts (giữ hay xoá khi khách xoá tài khoản). Danh sách khoá lấy từ chính mã
 * nguồn ghi đơn, không gõ tay: thêm khoá mà quên khai thì đỏ ở đây.
 */
const SRC = join(__dirname, '..', '..');
type Column = keyof typeof ORDER_JSON_ERASURE;
const COLUMNS = Object.keys(ORDER_JSON_ERASURE) as Column[];

function listSources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) listSources(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) out.push(p);
  }
  return out;
}

const nameOf = (n: ts.Node | undefined): string | undefined => (n && (ts.isIdentifier(n) || ts.isStringLiteral(n)) ? n.text : undefined);

/** Biểu thức mà một tên trong cùng tệp mang: giá trị khởi tạo của biến, hoặc các `return` của hàm/phương thức. */
function resolveName(sf: ts.SourceFile, name: string, kind: 'variable' | 'function'): ts.Expression[] {
  const found: ts.Expression[] = [];
  const returnsOf = (n: ts.Node) => {
    if (ts.isReturnStatement(n) && n.expression) found.push(n.expression);
    n.forEachChild(returnsOf);
  };
  const visit = (n: ts.Node) => {
    if (kind === 'variable' && ts.isVariableDeclaration(n) && nameOf(n.name) === name && n.initializer) found.push(n.initializer);
    if (kind === 'function' && (ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && nameOf(n.name) === name && n.body) returnsOf(n.body);
    n.forEachChild(visit);
  };
  visit(sf);
  return found;
}

/** Đường dẫn khoá của mọi đối tượng viết thẳng trong biểu thức: đi qua `...`, `a ? b : c`, `??`, `as`, mảng, biến và hàm khai trong cùng tệp. */
function literalPaths(expr: ts.Node, sf: ts.SourceFile, prefix = '', seen = new Set<ts.Node>()): string[] {
  if (seen.has(expr)) return [];
  seen.add(expr);
  const go = (n: ts.Node, p = prefix) => literalPaths(n, sf, p, seen);
  if (ts.isObjectLiteralExpression(expr)) {
    return expr.properties.flatMap((p) => {
      if (ts.isSpreadAssignment(p)) return go(p.expression);
      const key = nameOf(p.name);
      if (!key) return [];
      const path = prefix ? `${prefix}.${key}` : key;
      return [path, ...(ts.isPropertyAssignment(p) ? go(p.initializer, path) : [])];
    });
  }
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isNonNullExpression(expr) || ts.isAwaitExpression(expr)) {
    return go(expr.expression);
  }
  if (ts.isConditionalExpression(expr)) return [...go(expr.whenTrue), ...go(expr.whenFalse)];
  if (ts.isBinaryExpression(expr)) return [...go(expr.left), ...go(expr.right)];
  if (ts.isArrayLiteralExpression(expr)) return expr.elements.flatMap((e) => go(ts.isSpreadElement(e) ? e.expression : e));
  if (ts.isIdentifier(expr)) return resolveName(sf, expr.text, 'variable').flatMap((e) => go(e));
  if (ts.isCallExpression(expr)) {
    const callee = expr.expression;
    const own = ts.isPropertyAccessExpression(callee) && callee.expression.kind === ts.SyntaxKind.ThisKeyword ? callee.name.text : nameOf(callee);
    return own ? resolveName(sf, own, 'function').flatMap((e) => go(e)) : [];
  }
  return [];
}

/** Khoá được ghi vào từng cột trong một tệp: `cột: <biểu thức>`, `cột` viết tắt, `x.cột = <biểu thức>`, và `zone` của đơn kỳ (trải vào địa chỉ). */
function writtenKeys(file: string, text: string): { column: Column; path: string; where: string }[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
  const out: { column: Column; path: string; where: string }[] = [];
  const columnOf = (name: string | undefined): Column | undefined =>
    COLUMNS.find((c) => c === name) ?? (name === 'zone' && file.includes('/subscriptions/') ? 'shippingAddress' : undefined);
  const add = (column: Column, value: ts.Node) => {
    const paths = literalPaths(value, sf);
    // `where: { shippingAddress: { path: [...] } }` là bộ lọc JSON của Prisma, không phải lần ghi.
    if (paths.includes('path')) return;
    for (const path of paths) out.push({ column, path, where: `${file}:${sf.getLineAndCharacterOfPosition(value.getStart()).line + 1}` });
  };
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n)) {
      const c = columnOf(nameOf(n.name));
      if (c) add(c, n.initializer);
    } else if (ts.isShorthandPropertyAssignment(n)) {
      const c = columnOf(n.name.text);
      if (c) add(c, n.name);
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const c = columnOf(ts.isPropertyAccessExpression(n.left) ? n.left.name.text : nameOf(n.left));
      if (c) add(c, n.right);
    }
    n.forEachChild(visit);
  };
  visit(sf);
  return out;
}

function declared(fields: ErasureFields, path: string): boolean {
  const [head, ...rest] = path.split('.');
  const rule = Object.prototype.hasOwnProperty.call(fields, head!) ? fields[head!] : undefined;
  if (rule === undefined) return false;
  if (rest.length === 0) return true;
  return typeof rule === 'object' && 'fields' in rule && declared(rule.fields, rest.join('.'));
}
const undeclared = (keys: ReturnType<typeof writtenKeys>) =>
  keys.filter((k) => !declared(ORDER_JSON_ERASURE[k.column], k.path)).map((k) => `${k.column}.${k.path} (${k.where})`);

const leafPaths = (v: unknown, prefix = ''): string[] =>
  v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => leafPaths(x, prefix ? `${prefix}.${k}` : k)) : [prefix];

describe('Luật xoá khoá JSON của đơn', () => {
  const RELEVANT = /shippingAddress|invoiceRequest|shippingHistory/;
  const RULES_FILE = join(__dirname, 'order-json-erasure.ts');
  const keys = listSources(SRC).filter((f) => f !== RULES_FILE).flatMap((f) => {
    const text = readFileSync(f, 'utf8');
    return RELEVANT.test(text) || f.includes('/subscriptions/') ? writtenKeys(relative(SRC, f), text) : [];
  });

  it('mọi cột Json của bảng orders đều có luật', () => {
    const order = Prisma.dmmf.datamodel.models.find((m) => m.name === 'Order')!;
    expect(order.fields.filter((f) => f.type === 'Json').map((f) => f.name).sort()).toEqual([...COLUMNS].sort());
  });

  it('mọi khoá mã nguồn ghi vào ba cột đều đã khai', () => {
    expect(undeclared(keys)).toEqual([]);
  });

  it('bộ quét thật sự thấy các nơi ghi đang có (không xanh vì không đọc được gì)', () => {
    const seen = new Set(keys.map((k) => `${k.column}.${k.path} @${k.where.split('/').pop()!.split(':')[0]}`));
    for (const k of [
      'shippingAddress.recipient @checkout.service.ts',
      'shippingAddress.flower @checkout.service.ts',
      'shippingAddress.food @checkout.service.ts',
      'shippingAddress.recipient @affiliate.service.ts',
      'shippingAddress.flower @subscriptions.service.ts',
      'shippingAddress.flowerPhoto.url @flower-partner-admin.service.ts',
      'shippingHistory.pancakeAt @pancake.processor.ts',
      'shippingHistory.note @gomdon-order.service.ts',
      'shippingHistory.at @gomdon-webhook.service.ts',
    ]) {
      expect(seen).toContain(k);
    }
  });

  it('khoá mới chưa khai bị bắt ở mọi kiểu ghi', () => {
    const sample = `
      class S { snap(a) { return { recipient: a.r, idCard: a.c }; } }
      const addr = { ...order.shippingAddress, giftSender: { name: 'x' } };
      create({ data: { shippingAddress: { ...this.snap(a), ...(ok ? { receiverEmail: e } : {}), flower: { senderPhone: p } } } });
      update({ data: { shippingAddress: addr as Prisma.InputJsonValue } });
      data.shippingHistory = [...history, { at: 1, driverPhone: q }] as object;
      create({ data: { invoiceRequest: { buyerName: n } } });
      find({ where: { shippingAddress: { path: ['phone'], equals: p } } });`;
    expect(undeclared(writtenKeys('a.ts', sample)).map((s) => s.split(' ')[0]).sort()).toEqual([
      'invoiceRequest.buyerName',
      'shippingAddress.flower.senderPhone',
      'shippingAddress.giftSender',
      'shippingAddress.giftSender.name',
      'shippingAddress.idCard',
      'shippingAddress.receiverEmail',
      'shippingHistory.driverPhone',
    ]);
    expect(undeclared(writtenKeys('modules/subscriptions/b.ts', `zone = { gift: { phone: p } };`)).map((s) => s.split(' ')[0])).toEqual([
      'shippingAddress.gift',
      'shippingAddress.gift.phone',
    ]);
  });

  // Đơn ghi nguyên DTO hoá đơn vào `invoiceRequest`, và cột này giữ khoá lạ khi xoá: trường mới của khuôn phải được khai giữ hay xoá.
  it.each([
    ['modules/checkout/dto/checkout.dto.ts', 'InvoiceRequestDto'],
    ['modules/dealer/dealer-invoice.service.ts', 'DealerInvoiceInfo'],
  ])('trường hoá đơn trong %s (%s) khớp đúng luật invoiceRequest', (file, type) => {
    const sf = ts.createSourceFile(file, readFileSync(join(SRC, file), 'utf8'), ts.ScriptTarget.ES2022, true);
    const decl = sf.statements.find((s): s is ts.ClassDeclaration | ts.InterfaceDeclaration => (ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s)) && s.name?.text === type)!;
    expect((decl.members as ts.NodeArray<ts.Node>).map((m) => nameOf((m as ts.PropertyDeclaration).name)).sort()).toEqual(Object.keys(ORDER_JSON_ERASURE.invoiceRequest).sort());
  });

  it('khuôn hoa và Thực phẩm mà hàm dùng chung sinh ra đều đã khai tới từng khoá lá', () => {
    const flower = storedFlowerOf({
      cardMessage: 'x', recipientName: 'x', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: '2099-01-02', photoBeforeDelivery: true, hideSender: true,
    });
    const paths = leafPaths({ flower, food: foodDeliveryFor(new Date('2099-01-01T00:00:00Z')) });
    expect(paths.length).toBeGreaterThan(8);
    expect(paths.filter((p) => !declared(ORDER_JSON_ERASURE.shippingAddress, p))).toEqual([]);
  });
});
