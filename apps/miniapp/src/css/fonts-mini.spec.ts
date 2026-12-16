import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
const faces = (css: string) =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => {
    const range = /font-weight:\s*(\d+)(?:\s+(\d+))?/.exec(m[1]!)!;
    return {
      family: /font-family:\s*'([^']+)'/.exec(m[1]!)![1]!,
      from: Number(range[1]),
      to: Number(range[2] ?? range[1]),
      file: /url\('[^']*\/(fonts\/)?([^'/]+\.woff2)'\)/.exec(m[1]!)![2]!,
    };
  });

describe('fonts-mini.css (Mini chỉ nạp Fraunces 600, Inter 400 và Inter 600)', () => {
  const shared = faces(read('../../../../packages/design-tokens/src/fonts.css'));
  const mini = faces(read('./fonts-mini.css'));
  it('ba tệp font, mỗi tệp đều là tệp có trong fonts.css dùng chung', () => {
    expect(mini.map((f) => f.file)).toEqual(['fraunces-600.woff2', 'inter-400.woff2', 'inter-600.woff2']);
    for (const f of mini) expect(shared.some((s) => s.file === f.file)).toBe(true);
  });
  it('dải trọng lượng của hai tệp Inter phủ liền 400–700 (không trọng lượng nào bị làm đậm giả)', () => {
    const inter = mini.filter((f) => f.family === 'Inter');
    expect(inter.map((f) => [f.from, f.to])).toEqual([
      [400, 500],
      [600, 700],
    ]);
  });
  it('mọi tệp font tham chiếu đều có thật', () => {
    for (const f of mini) expect(existsSync(join(__dirname, '../../../../packages/design-tokens/src/fonts', f.file))).toBe(true);
  });
  it('Mini không nạp fonts.css dùng chung (nếu không ba tệp font đã bỏ quay lại gói)', () => {
    const app = read('../app.tsx');
    expect(app).toContain("./css/fonts-mini.css");
    expect(app).not.toContain('design-tokens/src/fonts.css');
  });
  it('không dòng CSS nào của Mini dùng Fraunces ở trọng lượng 500 hoặc để trống: dòng kết câu chuyện đặt 600 rõ ràng', () => {
    expect(read('./story.css')).toMatch(/\.tubu-story-closing\s*\{[^}]*font-family:\s*var\(--font-display\);\s*font-weight:\s*var\(--type-display-md-weight\);/);
    expect(read('../../../../packages/design-tokens/src/tokens.css')).toMatch(/--type-display-md-weight:\s*600/);
  });
});
