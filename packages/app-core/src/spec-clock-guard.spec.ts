import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Bài kiểm đỏ khi CI chạy qua nửa đêm: dữ liệu lập bằng giờ máy, rồi `expect` đọc giờ máy lần nữa và đổi ra ngày lịch
 * (vd `fmt(EVENT('e1').endAt)` với EVENT() gọi Date.now()). Chỉ bắt đúng dạng đó; cộng trừ khoảng giờ thuần thì không.
 * Sửa: lập dữ liệu một lần, hoặc khoá giờ bằng vi.setSystemTime / jest.useFakeTimers({ now }). Trường hợp đúng là vô hại
 * thì ghi `// clock-guard-ignore: <lý do>` ở dòng đó hoặc dòng ngay trên.
 * Không bắt được: hằng cấp mô-đun lập từ giờ máy rồi để mã sản phẩm so với "hôm nay"; hai lần đọc giờ máy không nằm trong
 * câu mong đợi; và mọi bài trong một tệp đã khoá giờ ở đâu đó (chỉ cần một chỗ khoá là cả tệp được bỏ qua).
 */
const CALENDAR = /^(toLocaleDateString|toDateString|getDate|getDay|getMonth|getUTCDate|getUTCMonth|vnDay|vnDateKey|vnDayKey|vnMonthKey|startOfVnDay|startOfVnMonth|todayIso|vnTodayKey|fmtDate|formatDate|formatVnDate)$/;
// Gọi không tham số là các hàm này tự đọc giờ máy.
const CLOCK_HELPER = /^(vnDateKey|vnDayKey|vnMonthKey|startOfVnDay|startOfVnMonth|todayIso|vnTodayKey)$/;
const EXPECTATION = /^(expect|toBe|toEqual|toStrictEqual|toContain|toMatchObject|toHaveBeenCalledWith|toHaveTextContent|(get|query|find)(All)?By\w+)$/;
// Không có tên nào trong nhóm này thì không thể có vi phạm: bỏ qua trước khi dựng cây cú pháp, phần tốn thời gian nhất.
const CALENDAR_NAME = new RegExp(`\\b${CALENDAR.source.slice(1, -1)}\\b`);
const PINNED = /setSystemTime|useFakeTimers\(\s*\{[^}]*\bnow\b|pinVnNoon\(/;

export function findClockRereads(fileName: string, text: string): number[] {
  if (!CALENDAR_NAME.test(text) || PINNED.test(text) || !/Date\.now\(|new Date\(\)|(vnDateKey|vnDayKey|vnMonthKey|startOfVnDay|startOfVnMonth|todayIso|vnTodayKey)\(\)/.test(text)) return [];
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const clockFns = new Set<string>();
  const calendarFns = new Set<string>();

  const some = (node: ts.Node, test: (n: ts.Node) => boolean): boolean =>
    test(node) || (ts.forEachChild(node, (c) => some(c, test) || undefined) ?? false);
  const calleeName = (n: ts.CallExpression) =>
    ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
  const readsClock = (n: ts.Node) =>
    (ts.isNewExpression(n) && n.expression.getText() === 'Date' && !n.arguments?.length) ||
    (ts.isCallExpression(n) &&
      (n.expression.getText() === 'Date.now' || (!n.arguments.length && CLOCK_HELPER.test(calleeName(n))) || (ts.isIdentifier(n.expression) && clockFns.has(n.expression.text))));
  const usesCalendar = (n: ts.Node) => ts.isCallExpression(n) && (CALENDAR.test(calleeName(n)) || calendarFns.has(calleeName(n)));

  const collect = (n: ts.Node) => {
    const fn = ts.isFunctionDeclaration(n)
      ? n
      : ts.isVariableDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
        ? n.initializer
        : undefined;
    const name = fn && (n as ts.FunctionDeclaration).name?.getText();
    if (fn && name && fn.body) {
      if (some(fn.body, readsClock)) clockFns.add(name);
      // Chỉ hàm một biểu thức mới coi là hàm đổi ngày: hàm dựng thế giới giả hay chạy script cũng gọi getDate đâu đó.
      const oneExpression = !ts.isBlock(fn.body) || (fn.body.statements.length === 1 && ts.isReturnStatement(fn.body.statements[0]!));
      if (oneExpression && some(fn.body, usesCalendar)) calendarFns.add(name);
    }
    ts.forEachChild(n, collect);
  };
  // Hai lượt để hàm gọi hàm khai phía dưới vẫn được nhận.
  collect(sf);
  collect(sf);

  const lines = text.split('\n');
  const hits = new Set<number>();
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && EXPECTATION.test(calleeName(n))) {
      for (const arg of n.arguments) {
        if (!some(arg, readsClock) || !some(arg, usesCalendar)) continue;
        const line = sf.getLineAndCharacterOfPosition(arg.getStart()).line;
        if (!`${lines[line - 1] ?? ''}${lines[line]}`.includes('clock-guard-ignore:')) hits.add(line + 1);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return [...hits].sort((a, b) => a - b);
}

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SKIP_DIR = /^(node_modules|dist|build|coverage|\..+)$/;
const specs = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIR.test(e.name) ? [] : specs(join(dir, e.name));
    return /[.-](spec|test)\.tsx?$/.test(e.name) && e.name !== 'spec-clock-guard.spec.ts' ? [join(dir, e.name)] : [];
  });

describe('chốt chặn: bài kiểm không đọc giờ máy hai lần rồi so ngày', () => {
  const factory = `const EVENT = () => ({ endAt: new Date(Date.now() + 1).toISOString() });
const fmt = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');`;

  it('bắt dạng đã làm CI đỏ: factory đọc giờ máy được gọi lại trong câu mong đợi', () => {
    expect(findClockRereads('a.spec.tsx', `${factory}\nscreen.getByText(\`Kết thúc: \${fmt(EVENT().endAt)}\`);`)).toEqual([3]);
    expect(findClockRereads('a.spec.ts', 'expect(x).toBe(vnMonthKey(new Date()));')).toEqual([1]);
    expect(findClockRereads('a.spec.ts', 'expect(x).toBe(vnDateKey());')).toEqual([1]);
    expect(findClockRereads('a.spec.ts', 'expect(x).toBe(startOfVnDay().getTime() + 864e5);')).toEqual([1]);
  });

  it('không chặn: dữ liệu lập một lần, khoảng giờ thuần, giờ đã khoá, có lý do bỏ qua', () => {
    expect(findClockRereads('a.spec.tsx', `${factory}\nconst e = EVENT();\nscreen.getByText(fmt(e.endAt));`)).toEqual([]);
    expect(findClockRereads('a.spec.ts', 'expect(end - Date.now()).toBeLessThan(1000);')).toEqual([]);
    expect(findClockRereads('a.spec.ts', 'vi.setSystemTime(T);\nexpect(x).toBe(vnMonthKey(new Date()));')).toEqual([]);
    expect(findClockRereads('a.spec.ts', '// clock-guard-ignore: thử\nexpect(x).toBe(vnMonthKey(new Date()));')).toEqual([]);
  });

  it('không bài nào trong apps/ và packages/ mắc dạng này', () => {
    const files = ['apps', 'packages'].flatMap((d) => specs(join(ROOT, d)));
    expect(files.length).toBeGreaterThan(1000);
    const bad = files.flatMap((f) => findClockRereads(f, readFileSync(f, 'utf8')).map((l) => `${relative(ROOT, f)}:${l}`));
    expect(bad).toEqual([]);
  }, 30_000);
});
