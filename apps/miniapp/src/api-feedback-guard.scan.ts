import ts from 'typescript';

/**
 * Tìm nút gọi API mà khách bấm xong không biết gì: không có trạng thái chờ, hoặc lỗi không hiện ra đâu. Hai dạng được soát:
 *  - `useMutation(...)`: tệp phải đọc trạng thái chờ (`isPending`/`status`/`isIdle`) và phải có chỗ cho lỗi (`onError`, `isError`, `error`, hoặc bắt lỗi quanh `mutateAsync`);
 *  - trình xử lý sự kiện (mọi prop `on…`) tự `await` lời gọi API: phải bật cờ chờ (hoặc chạy qua `useActionLock`) và phải bắt lỗi có làm gì đó.
 * Nhìn trong một tệp, đi theo hàm khai trong tệp đó. Giá trị đưa ra ngoài nguyên cả (trả về từ hook, truyền làm prop) thì nơi nhận tự lo.
 *  - trình xử lý bỏ Promise của việc khách đang chờ (tải lại, đăng nhập) hay của bất kỳ lời gọi nào ở nút tự quay.
 * Chưa thấy: hàm nuốt lỗi nằm trong hook ở tệp khác; thành phần con nhận Promise mà không trao tiếp cho nút; hàm đổi bước như `setStep(2)` bị
 * coi là cờ chờ; `catch` quanh một việc khác trong cùng trình xử lý được tính là đã bắt lỗi API.
 * Cùng cách soát với `apps/web/src/api-feedback-guard.scan.ts`; khác ở tên mô-đun API và ở chỗ soát mọi prop `on…`.
 */
export interface ApiFeedbackIssue {
  line: number;
  what: string;
  missing: ('chờ' | 'lỗi')[];
}

const API_MODULE = /^(@tubutree\/app-core\/(api\/|[\w-]+\/([\w-]*-)?api$)|\.{1,2}(\/[\w-]+)*\/([\w-]*-)?api$)/;
const QUERY_NAME = /(Query|Queries|Options|Key|Keys|Url|Text|Error|Path|Message|Label)$|^(is|use|format|has|fill|to)[A-Z]|^[A-Z]/;
/** Xuất từ mô-đun API nhưng không gọi mạng. */
const NOT_A_CALL = new Set(['openProductSlug', 'clipProductCard', 'miniDeviceId', 'invalidateAfterWasteWrite', 'invalidateAfterRedeem']);
/** Thành phần tự quay khi trình xử lý trả Promise (`usePressWait`). `GiftBag` trao nguyên giá trị của `onTake` cho `Button`. */
const SPINS_ON_PROMISE = new Set(['Button', 'DsButton', 'ErrorState', 'EmptyState', 'GiftBag']);
/** Thuộc tính báo chờ tường minh của các thành phần trên. */
const PENDING_ATTR = new Set(['loading', 'aria-busy', 'busy', 'ctaLoading', 'retrying']);
/** Đổi màn sang trạng thái chờ: `setView({ kind: 'submitting' })`. */
const PENDING_VALUE = /['"](submitting|saving|starting|sending|pending|loading|busy)['"]/;
/** Việc mà khách bấm xong là đứng chờ, dù không gọi thẳng mô-đun API. */
const WAITS = /^(\w+\.)*(refetch|fetchNextPage|login|loginWithNotice|restore)\(|getState\(\)\.(login|restore)\(/;
const BACKGROUND = /invalidateQueries\(|^track[A-Z]?\w*\(|^haptic\(/;
const MUTATION_HOOK = /^use(Locked)?Mutation$/;
const HANDLER_PROP = /^on[A-Z]/;
const PENDING_NAME = /busy|pending|loading|saving|sending|submitting|uploading|working|inflight|locked|claiming|joining|adding|checking|starting|removing|voting|buying|posting|phase|status|step/i;
const LOCK_HOOK = /^use(PressLock|ActionLock)$/;

type Fn = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;
const isFn = (n: ts.Node | undefined): n is Fn => !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n));

function walk(node: ts.Node, visit: (n: ts.Node) => boolean | void) {
  if (visit(node) === false) return;
  ts.forEachChild(node, (c) => walk(c, visit));
}

/** `undefined`, `null`, `void …`, `console.…(…)`: chạy xong khách không thấy gì khác. */
function says(e: ts.Expression | undefined): boolean {
  if (!e || ts.isVoidExpression(e) || e.kind === ts.SyntaxKind.NullKeyword) return false;
  if (ts.isParenthesizedExpression(e)) return says(e.expression);
  if (ts.isIdentifier(e)) return e.text !== 'undefined';
  if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.expression.getText() === 'console') return false;
  return true;
}
const acts = (block: ts.Block): boolean =>
  block.statements.some((s) => (ts.isExpressionStatement(s) ? says(s.expression) : ts.isReturnStatement(s) ? says(s.expression) : !ts.isEmptyStatement(s)));
/** Hàm nhận lỗi có làm gì với lỗi không. Truyền tên hàm (không phải viết tại chỗ) thì coi như có. */
const handles = (fn: ts.Node | undefined): boolean => {
  if (!fn) return false;
  if (!isFn(fn)) return says(fn as ts.Expression);
  return fn.body ? (ts.isBlock(fn.body) ? acts(fn.body) : says(fn.body)) : false;
};
/** Lỗi của lời gọi `inner` được bắt: nằm trong `try` có `catch` làm gì đó, hoặc nối `.catch(fn)`, `.then(_, fn)`. */
function caught(inner: ts.Node): boolean {
  for (let n: ts.Node = inner; n.parent; n = n.parent) {
    const p = n.parent;
    if (ts.isTryStatement(p) && p.tryBlock === n && p.catchClause) return acts(p.catchClause.block);
    if (ts.isPropertyAccessExpression(p) && ts.isCallExpression(p.parent) && p.parent.expression === p) {
      const arg = p.name.text === 'catch' ? p.parent.arguments[0] : p.name.text === 'then' ? p.parent.arguments[1] : undefined;
      if (handles(arg)) return true;
    }
  }
  return false;
}
const optionOf = (o: ts.Expression | undefined, name: string): ts.Node | undefined => {
  if (!o || !ts.isObjectLiteralExpression(o)) return undefined;
  const p = o.properties.find((x) => x.name?.getText() === name);
  return p && (ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : ts.isMethodDeclaration(p) ? p : undefined);
};
/** `onError` viết dạng phương thức `onError() {…}` cũng là một chỗ nhận lỗi. */
const handlesOption = (n: ts.Node | undefined): boolean => (n && ts.isMethodDeclaration(n) ? !!n.body && acts(n.body) : handles(n));

/** Lời gọi mà trình xử lý vứt Promise đi (`() => void login()`, `() => { void login(); }`): nút dùng chung không biết để quay. */
function discarded(fn: Fn, spins: boolean, native: boolean): string | null {
  for (const e of steps(fn.body)) {
    const dropped = ts.isVoidExpression(e.node);
    const inner = ts.isVoidExpression(e.node) ? e.node.expression : e.node;
    if (!ts.isCallExpression(inner)) continue;
    const call = inner.getText().replace(/\s+/g, '');
    // Làm mới nền và ghi số liệu sau khi việc của nút đã xong: khách không chờ.
    if (BACKGROUND.test(call)) continue;
    // Thẻ HTML thô không biết quay, nên trả Promise cho nó cũng như bỏ đi.
    if (WAITS.test(call) ? dropped || !e.returned || native : spins && dropped) return call.slice(0, 60);
  }
  return null;
}
/** Các việc chạy thẳng trong thân hàm, kể cả hai nhánh `if` và `a ? b : c`; `returned` = kết quả được trả cho nơi gọi. */
function steps(body: ts.Node | undefined): { node: ts.Node; returned: boolean }[] {
  if (!body) return [];
  if (ts.isBlock(body)) return body.statements.flatMap((s) => steps(s));
  if (ts.isIfStatement(body)) return [...steps(body.thenStatement), ...steps(body.elseStatement)];
  if (ts.isReturnStatement(body)) return branches(body.expression).map((node) => ({ node, returned: true }));
  if (ts.isExpressionStatement(body)) return branches(body.expression).map((node) => ({ node, returned: ts.isAwaitExpression(node) }));
  return ts.isStatement(body) ? [] : branches(body).map((node) => ({ node, returned: true }));
}
/** Bỏ ngoặc và tách hai nhánh của `a ? b : c`. */
function branches(n: ts.Node | undefined): ts.Node[] {
  if (!n) return [];
  if (ts.isParenthesizedExpression(n)) return branches(n.expression);
  return ts.isConditionalExpression(n) ? [...branches(n.whenTrue), ...branches(n.whenFalse)] : [n];
}
/** Trình xử lý trả việc đang chạy cho nút: hàm `async`, thân là một lời gọi, hoặc có `return` một lời gọi. */
function returnsWork(fn: Fn): boolean {
  if (fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return true;
  if (!fn.body) return false;
  if (!ts.isBlock(fn.body)) return ts.isCallExpression(fn.body);
  return fn.body.statements.some((s) => ts.isReturnStatement(s) && !!s.expression && ts.isCallExpression(s.expression));
}

export function scanApiFeedback(file: string, source: string): ApiFeedbackIssue[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const apiNames = new Set<string>(['fetch', 'coreHttp']);
  const fns = new Map<string, Fn>();
  const lockNames = new Set<string>();
  const mutations: { name: string | null; pattern: ts.BindingName | null; call: ts.CallExpression }[] = [];

  walk(sf, (n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && API_MODULE.test(n.moduleSpecifier.text) && !n.importClause?.isTypeOnly) {
      const named = n.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) for (const e of named.elements) if (!e.isTypeOnly && !QUERY_NAME.test(e.name.text) && !NOT_A_CALL.has(e.name.text)) apiNames.add(e.name.text);
    }
    if (ts.isFunctionDeclaration(n) && n.name) fns.set(n.name.text, n);
    if (ts.isVariableDeclaration(n) && n.initializer) {
      let init: ts.Expression = n.initializer;
      if (ts.isCallExpression(init)) {
        const callee = init.expression.getText(sf);
        if (MUTATION_HOOK.test(callee)) mutations.push({ name: ts.isIdentifier(n.name) ? n.name.text : null, pattern: ts.isIdentifier(n.name) ? null : n.name, call: init });
        if (LOCK_HOOK.test(callee)) {
          if (ts.isIdentifier(n.name)) lockNames.add(n.name.text);
          else for (const el of n.name.elements) if (!ts.isOmittedExpression(el) && ts.isIdentifier(el.name)) lockNames.add(el.name.text);
        }
        if (callee === 'useCallback' && init.arguments[0]) init = init.arguments[0];
      }
      if (ts.isIdentifier(n.name) && isFn(init)) fns.set(n.name.text, init);
    }
    return undefined;
  });

  const issues: ApiFeedbackIssue[] = [];
  const text = sf.getFullText();

  // Trạng thái chờ của mọi lệnh đang bay đọc qua bộ nhớ mutation, hoặc cờ riêng bật ở chỗ gọi `.mutate(...)`.
  const readsMutationCache = /\buse(MutationState|IsMutating)\(/.test(text);
  const flaggedAtCall = (name: string) => {
    for (const fn of fns.values()) {
      const body = fn.getText(sf);
      if (body.includes(`${name}.mutate`) && [...body.matchAll(/\bset([A-Z]\w*)\(/g)].some((x) => PENDING_NAME.test(x[1]!))) return true;
    }
    return false;
  };

  for (const m of mutations) {
    const opts = m.call.arguments[0];
    const spread = !!opts && ts.isObjectLiteralExpression(opts) && opts.properties.some((p) => ts.isSpreadAssignment(p));
    let pending = false;
    let error = spread || handlesOption(optionOf(opts, 'onError'));
    const work = optionOf(opts, 'mutationFn');
    if (work)
      walk(work, (c) => {
        if (ts.isCatchClause(c) && acts(c.block)) error = true;
        return undefined;
      });
    if (m.name) {
      const id = m.name;
      const read = (prop: string) => new RegExp(`\\b${id}\\.(${prop})\\b`).test(text);
      const handedOver = new RegExp(`(return|[=:,(\\[{])\\s*${id}\\s*[,)}\\];]|\\{\\s*${id}\\s*\\}|\\.\\.\\.${id}\\b`).test(text);
      pending = read('isPending|status|isIdle|submittedAt') || handedOver || readsMutationCache || flaggedAtCall(id);
      error ||= read('isError|error|status') || handedOver;
      if (!error)
        walk(sf, (c) => {
          if (!ts.isCallExpression(c) || !ts.isPropertyAccessExpression(c.expression) || c.expression.expression.getText(sf) !== id) return undefined;
          if (c.expression.name.text === 'mutate' && handlesOption(optionOf(c.arguments[1], 'onError'))) error = true;
          if (c.expression.name.text === 'mutateAsync' && caught(c)) error = true;
          return undefined;
        });
    } else if (m.pattern) {
      const names = m.pattern.getText(sf);
      pending = /isPending|status/.test(names);
      error ||= /isError|error|status/.test(names);
    }
    const missing: ApiFeedbackIssue['missing'] = [...(pending ? [] : ['chờ' as const]), ...(error ? [] : ['lỗi' as const])];
    if (missing.length) issues.push({ line: lineOf(m.call), what: `useMutation ${m.name ?? ''}`.trim(), missing });
  }

  /** Gom thân hàm và các hàm cùng tệp mà nó gọi (tối đa ba tầng). */
  const reach = (start: ts.Node): ts.Node[] => {
    const seen = new Set<ts.Node>([start]);
    let layer = [start];
    for (let depth = 0; depth < 3; depth++) {
      const next: ts.Node[] = [];
      for (const n of layer)
        walk(n, (c) => {
          if (!ts.isCallExpression(c)) return undefined;
          for (const e of [c.expression, ...c.arguments]) {
            const fn = ts.isIdentifier(e) ? fns.get(e.text) : undefined;
            if (fn && !seen.has(fn)) {
              seen.add(fn);
              next.push(fn);
            }
          }
          return undefined;
        });
      layer = next;
    }
    return [...seen];
  };

  walk(sf, (n) => {
    if (!ts.isJsxAttribute(n) || !HANDLER_PROP.test(n.name.getText(sf)) || !n.initializer || !ts.isJsxExpression(n.initializer) || !n.initializer.expression) return undefined;
    const expr = n.initializer.expression;
    const start = ts.isIdentifier(expr) ? fns.get(expr.text) : expr;
    if (!start) return undefined;
    const attrs = n.parent.properties.filter(ts.isJsxAttribute).map((a) => a.name.getText(sf));
    const shown = attrs.some((a) => PENDING_ATTR.has(a));
    const spins = SPINS_ON_PROMISE.has(n.parent.parent.tagName.getText(sf));
    const native = /^[a-z]/.test(n.parent.parent.tagName.getText(sf));
    const own = branches(start).flatMap((b) => (ts.isIdentifier(b) ? (fns.get(b.text) ?? []) : isFn(b) ? b : []));
    const handlers = spins ? own : [];
    const hidden = own.map((fn) => discarded(fn, spins, native)).find(Boolean);
    if (hidden && !shown) {
      issues.push({ line: lineOf(n), what: `${n.name.getText(sf)} → void ${hidden}`, missing: ['chờ'] });
      return undefined;
    }
    const bodies = reach(start);
    let calls: string | null = null;
    let pending = false;
    let error = false;
    for (const b of bodies)
      walk(b, (c) => {
        // Việc chạy qua mutation đã soát ở vòng trên.
        if (ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && /^mutate(Async)?$/.test(c.expression.name.text)) return false;
        if (ts.isCallExpression(c)) {
          const root = c.expression.getText(sf).split(/[.<(]/)[0] ?? '';
          if (apiNames.has(root) || c.arguments.some((a) => ts.isIdentifier(a) && a.text === 'coreHttp')) calls ??= c.expression.getText(sf).replace(/\s+/g, '');
          if (lockNames.has(root)) pending = true;
          if (/^set[A-Z]/.test(root) && (PENDING_NAME.test(root) || c.arguments.some((a) => PENDING_VALUE.test(a.getText(sf))))) pending = true;
          const tail = ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : '';
          const failArg = tail === 'catch' ? c.arguments[0] : tail === 'then' ? c.arguments[1] : undefined;
          if (handles(failArg)) error = true;
        }
        if (ts.isCatchClause(c) && acts(c.block)) error = true;
        return undefined;
      });
    if (!calls) return undefined;
    if (shown || (handlers.length > 0 && handlers.every(returnsWork))) pending = true;
    const missing: ApiFeedbackIssue['missing'] = [...(pending ? [] : ['chờ' as const]), ...(error ? [] : ['lỗi' as const])];
    if (missing.length) issues.push({ line: lineOf(n), what: `${n.name.getText(sf)} → ${calls}`, missing });
    return undefined;
  });
  return issues;
}
