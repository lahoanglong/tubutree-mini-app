/**
 * Webpack loader cho gói trình duyệt: thay khoá chữ viết thẳng trong `fillCopy('cart.subtotal')` bằng chính câu đó.
 *
 * `SHOP_COPY` là một object ~1.000 câu tra theo khoá lúc chạy nên webpack không lắc bớt được: chỉ một lời gọi trong khung trang là mọi trang tải cả bảng (55 KB thô)
 * dù dùng vài chục câu. Sau khi thay, câu nằm ngay trong mô-đun dùng nó. Khoá ghép lúc chạy (`trust.${id}.title`) giữ nguyên lời gọi, nên trang có mô-đun đó vẫn
 * tải bảng và vẫn chạy đúng. Nguồn chữ không đổi chỗ: vẫn sửa ở app-core.
 */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const CORE = path.join(__dirname, '../../packages/app-core/src');
const TEMPLATE_MODULE = path.join(CORE, 'copy-template.ts');

/** Nạp một mô-đun TypeScript thuần (chỉ nhập tương đối) ngay trong tiến trình dựng; `cache` gom mọi tệp đã đọc. */
function loadTs(file, cache) {
  if (cache.has(file)) return cache.get(file).exports;
  const mod = { exports: {} };
  cache.set(file, mod);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('module', 'exports', 'require', js)(mod, mod.exports, (id) => loadTs(`${path.resolve(path.dirname(file), id)}.ts`, cache));
  return mod.exports;
}

let loaded;
/** Hàm tra chữ → đuôi đường dẫn mô-đun khai nó và bảng của nó, kèm danh sách tệp nguồn của các bảng. */
function copyTables() {
  if (!loaded) {
    const cache = new Map();
    const { SHOP_COPY } = loadTs(path.join(CORE, 'shop-copy.ts'), cache);
    const { BOOT_COPY } = loadTs(path.join(CORE, 'shop-copy-boot.ts'), cache);
    const { TILE_COPY } = loadTs(path.join(CORE, 'commerce/tile-copy.ts'), cache);
    const { WEB_ONLY_COPY } = loadTs(path.join(CORE, 'commerce/web-only-copy.ts'), cache);
    loaded = {
      files: [...cache.keys()],
      byName: {
        fillCopy: { module: /(^|\/)shop-copy$/, table: SHOP_COPY },
        fillBootCopy: { module: /(^|\/)shop-copy-boot$/, table: { ...TILE_COPY, ...BOOT_COPY } },
        fillWebCopy: { module: /(^|\/)web-only-copy$/, table: WEB_ONLY_COPY },
      },
    };
  }
  return loaded;
}

/** Các chuỗi khoá trong `'a'` hay `x ? 'a' : 'b'`; null khi có phần không phải chuỗi viết thẳng. */
function keyLiterals(node) {
  if (ts.isStringLiteralLike(node)) return [node];
  if (ts.isParenthesizedExpression(node)) return keyLiterals(node.expression);
  if (!ts.isConditionalExpression(node)) return null;
  const yes = keyLiterals(node.whenTrue);
  const no = keyLiterals(node.whenFalse);
  return yes && no && [...yes, ...no];
}

function inlineCopy(source, file) {
  if (!/\bfill(?:Boot|Web)?Copy\(/.test(source)) return source;
  const { byName } = copyTables();
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const imported = new Map();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings || !ts.isNamedImports(st.importClause.namedBindings)) continue;
    for (const el of st.importClause.namedBindings.elements) {
      const entry = byName[(el.propertyName ?? el.name).text];
      if (entry?.module.test(st.moduleSpecifier.text)) imported.set(el.name.text, entry.table);
    }
  }
  if (imported.size === 0) return source;

  const edits = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && imported.has(node.expression.text) && node.arguments.length > 0) {
      const table = imported.get(node.expression.text);
      const keys = keyLiterals(node.arguments[0]);
      if (keys?.every((k) => Object.prototype.hasOwnProperty.call(table, k.text))) {
        edits.push([node.expression.getStart(sf), node.expression.end, '__fillTemplate']);
        for (const k of keys) edits.push([k.getStart(sf), k.end, JSON.stringify(table[k.text])]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (edits.length === 0) return source;

  // Câu lệnh nhập thêm đứng cùng dòng với câu lệnh nhập đầu tiên: số dòng không đổi, chỉ thị 'use client' vẫn đứng đầu tệp.
  const at = sf.statements.find(ts.isImportDeclaration).getStart(sf);
  edits.push([at, at, `import { fillTemplate as __fillTemplate } from ${JSON.stringify(TEMPLATE_MODULE)}; `]);
  let out = source;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + text + out.slice(end);
  return out;
}

module.exports = function inlineCopyLoader(source) {
  for (const f of copyTables().files) this.addDependency(f);
  return inlineCopy(source, this.resourcePath);
};
module.exports.inlineCopy = inlineCopy;
