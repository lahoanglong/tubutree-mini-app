import ts from 'typescript';

/**
 * Tìm nút gọi API mà khách bấm xong không biết gì: không có trạng thái chờ, hoặc lỗi không hiện ra đâu. Hai dạng được soát:
 *  - `useMutation(...)`: tệp phải đọc trạng thái chờ (`isPending`/`status`/`isIdle`) và phải có chỗ cho lỗi (`onError`, `isError`, `error`, hoặc bắt lỗi quanh `mutateAsync`);
 *  - trình xử lý sự kiện (`onClick`, `onPress`, `onSubmit`…) tự `await` lời gọi API: phải bật cờ chờ (hoặc chạy qua `usePressLock`/`useActionLock`) và phải bắt lỗi có làm gì đó.
 * Nhìn trong một tệp, đi theo hàm khai trong tệp đó. Giá trị đưa ra ngoài nguyên cả (trả về từ hook, truyền làm prop) thì nơi nhận tự lo.
 */
export interface ApiFeedbackIssue {
  line: number;
  what: string;
  missing: ('chờ' | 'lỗi')[];
}

const API_MODULE = /^(@tubutree\/app-core\/(api\/|[\w-]+\/[\w-]*api)|(@\/lib|\.{1,2}(\/[\w-]+)*)\/[\w-]*(client|client-api|-api)$)/;
const QUERY_NAME = /(Query|Queries|Key|Url|Text|Error|Path)$|^(is|use|format|has|fill|to)[A-Z]|^[A-Z]/;
/** Xuất từ mô-đun API nhưng không gọi mạng. */
const NOT_A_CALL = new Set(['errorStatus', 'reviewHref', 'miniDeviceId', 'writeWebCookie']);
/** Thành phần nhận Promise từ trình xử lý và tự lo trạng thái chờ lẫn lỗi. */
const OWNS_PROMISE = new Set(['AddressForm', 'AddressFormLazy']);
const MUTATION_HOOK = /^use(Locked)?Mutation$/;
const HANDLER_PROP = /^on(Click|Press|Submit|Confirm|Save|Select|Pick|Toggle|Change|Retry)$/;
const PENDING_NAME = /busy|pending|loading|saving|sending|submitting|uploading|working|inflight|locked|claiming|joining|adding|checking|starting|removing|voting|buying|posting|phase|status|step/i;
const CATCH_WITH_BODY = /catch\s*(\([^)]*\))?\s*\{\s*[^}\s]/;
const LOCK_HOOK = /^use(PressLock|ActionLock|UploadBusy)$/;

type Fn = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;
const isFn = (n: ts.Node | undefined): n is Fn => !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n));

function walk(node: ts.Node, visit: (n: ts.Node) => boolean | void) {
  if (visit(node) === false) return;
  ts.forEachChild(node, (c) => walk(c, visit));
}

export function scanApiFeedback(file: string, source: string): ApiFeedbackIssue[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const apiNames = new Set<string>(['apiFetch', 'coreHttp', 'rawCoreHttp']);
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
    const fnText = opts && ts.isObjectLiteralExpression(opts) ? (opts.properties.find((p) => p.name?.getText(sf) === 'mutationFn')?.getText(sf) ?? '') : '';
    const hasOnError = !!opts && ts.isObjectLiteralExpression(opts) && opts.properties.some((p) => p.name?.getText(sf) === 'onError' || (ts.isSpreadAssignment(p) && !p.name));
    let pending = false;
    let error = hasOnError || CATCH_WITH_BODY.test(fnText);
    if (m.name) {
      const id = m.name;
      const read = (prop: string) => new RegExp(`\\b${id}\\.(${prop})\\b`).test(text);
      const handedOver = new RegExp(`(return|[=:,(\\[{])\\s*${id}\\s*[,)}\\];]|\\{\\s*${id}\\s*\\}|\\.\\.\\.${id}\\b`).test(text);
      pending = read('isPending|status|isIdle|submittedAt') || handedOver || readsMutationCache || flaggedAtCall(id);
      error ||= read('isError|error|status') || handedOver || (new RegExp(`${id}\\.mutateAsync`).test(text) && CATCH_WITH_BODY.test(text)) || new RegExp(`${id}\\.mutate\\([^;]*onError`, 's').test(text);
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
    if (OWNS_PROMISE.has(n.parent.parent.tagName.getText(sf))) return undefined;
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
          if (apiNames.has(root)) calls ??= c.expression.getText(sf);
          if (lockNames.has(root)) pending = true;
          if (/^set[A-Z]/.test(root) && PENDING_NAME.test(root)) pending = true;
          const tail = ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : '';
          const failArg = tail === 'catch' ? c.arguments[0] : tail === 'then' ? c.arguments[1] : undefined;
          if (failArg && !(isFn(failArg) && (/^(undefined|null)$/.test(failArg.body?.getText(sf) ?? '') || /^\{\s*\}$/.test(failArg.body?.getText(sf) ?? '')))) error = true;
        }
        if (ts.isCatchClause(c) && c.block.statements.length > 0) error = true;
        return undefined;
      });
    if (!calls) return undefined;
    const attrs = n.parent.properties.filter(ts.isJsxAttribute).map((a) => a.name.getText(sf));
    if (attrs.some((a) => a === 'loading' || a === 'aria-busy' || a === 'busy')) pending = true;
    const missing: ApiFeedbackIssue['missing'] = [...(pending ? [] : ['chờ' as const]), ...(error ? [] : ['lỗi' as const])];
    if (missing.length) issues.push({ line: lineOf(n), what: `${n.name.getText(sf)} → ${calls}`, missing });
    return undefined;
  });
  return issues;
}
