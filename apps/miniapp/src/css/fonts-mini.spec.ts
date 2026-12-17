import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
const faces = (css: string) =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => ({
    family: /font-family:\s*'([^']+)'/.exec(m[1]!)![1]!,
    weight: Number(/font-weight:\s*(\d+)/.exec(m[1]!)![1]),
    file: /url\('[^']*\/(fonts\/)?([^'/]+\.woff2)'\)/.exec(m[1]!)![2]!,
  }));

describe('fonts-mini.css (Mini bỏ Fraunces 500)', () => {
  const shared = faces(read('../../../../packages/design-tokens/src/fonts.css'));
  const mini = faces(read('./fonts-mini.css'));
  it('đúng bằng fonts.css dùng chung trừ Fraunces 500', () => {
    expect(mini).toEqual(shared.filter((f) => !(f.family === 'Fraunces' && f.weight === 500)));
    expect(mini).toHaveLength(5);
  });
  it('mọi tệp font tham chiếu đều có thật', () => {
    for (const f of mini) expect(existsSync(join(__dirname, '../../../../packages/design-tokens/src/fonts', f.file))).toBe(true);
  });
  it('Mini không nạp fonts.css dùng chung (nếu không Fraunces 500 quay lại gói)', () => {
    const app = read('../app.tsx');
    expect(app).toContain("./css/fonts-mini.css");
    expect(app).not.toContain('design-tokens/src/fonts.css');
  });
  it('không dòng CSS nào của Mini dùng Fraunces ở trọng lượng 500 hoặc để trống: dòng kết câu chuyện đặt 600 rõ ràng', () => {
    expect(read('./story.css')).toMatch(/\.tubu-story-closing\s*\{[^}]*font-family:\s*var\(--font-display\);\s*font-weight:\s*var\(--type-display-md-weight\);/);
    expect(read('../../../../packages/design-tokens/src/tokens.css')).toMatch(/--type-display-md-weight:\s*600/);
  });
});
