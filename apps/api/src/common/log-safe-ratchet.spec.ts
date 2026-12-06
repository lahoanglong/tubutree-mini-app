import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import baseline from './log-safe-baseline.json';

/**
 * Hàng rào toàn apps/api (P-T4-455): lỗi Prisma chèn giá trị cột (SĐT, địa chỉ) vào message, nên log không được ghép `err.message`, `String(err)` hay `${err}`
 * thô mà phải qua safeErrorText (common/prisma-log-safe.ts). log-safe-scan.spec.ts giữ các tệp đã sạch ở mức 0; spec này là THANH CHẶN cho phần còn lại:
 * mỗi tệp có sẵn số dòng thô trong log-safe-baseline.json (tình trạng lúc lập), số đó chỉ được GIẢM. Thêm một dòng thô mới (tệp cũ vượt mốc, hoặc tệp mới
 * có dòng thô) làm test đỏ. Sửa xong một tệp thì hạ mốc (hoặc xoá mục) trong JSON, rồi thêm tệp vào FILES của log-safe-scan.spec.ts để khoá ở mức 0.
 * Đếm theo DÒNG khớp mẫu (không phân biệt log hay giá trị trả về), đúng như log-safe-scan.spec.ts.
 */
const SRC = join(__dirname, '..');
const RAW = [/\b(\w+) instanceof Error \? \(?\1\.(?:message|stack)/, /\((\w+) as Error\)\.message/, /\$\{String\((\w+)\)\}/, /\$\{(?:err|error|e)\}/];
const SKIP = /(\.spec\.ts|\.race-spec\.ts|\.d\.ts)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'test' || name === 'fixtures') continue;
      walk(p, out);
    } else if (name.endsWith('.ts') && !SKIP.test(name)) out.push(p);
  }
  return out;
}

const counts = new Map<string, number>();
for (const p of walk(SRC)) {
  const n = readFileSync(p, 'utf8').split('\n').filter((l) => RAW.some((r) => r.test(l))).length;
  if (n > 0) counts.set(relative(SRC, p), n);
}
const base = baseline as Record<string, number>;

describe('log lỗi thô: số dòng mỗi tệp không tăng so với mốc (P-T4-455)', () => {
  it('không tệp nào vượt mốc, không tệp mới nào có dòng thô', () => {
    const over = [...counts].filter(([f, n]) => n > (base[f] ?? 0)).map(([f, n]) => `${f}: ${n} dòng thô, mốc ${base[f] ?? 0}. Dùng safeErrorText(err) (common/prisma-log-safe.ts).`);
    expect(over).toEqual([]);
  });

  it('mọi mục trong mốc là tệp còn tồn tại (xoá hoặc đổi tên tệp thì dọn mục)', () => {
    const all = new Set(walk(SRC).map((p) => relative(SRC, p)));
    expect(Object.keys(base).filter((f) => !all.has(f))).toEqual([]);
  });

  it('bộ quét thật sự đếm được (không phải cái vỏ rỗng): mốc có tệp và tổng dòng lớn hơn 0', () => {
    expect(Object.keys(base).length).toBeGreaterThan(0);
    expect(counts.size).toBeGreaterThan(0);
    expect(RAW.some((r) => r.test('x(`${String(e)}`)'))).toBe(true);
  });
});
