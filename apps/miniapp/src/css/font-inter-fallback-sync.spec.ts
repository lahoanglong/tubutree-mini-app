import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');

const mini = read('./tokens.css');
const web = read('../../../web/src/app/globals.css');
const appTsx = readFileSync(new URL('../app.tsx', import.meta.url), 'utf-8');

/** Khai báo của khối `@font-face { font-family: '<name> Fallback'; ... }` thành bảng tên → giá trị. */
function fallbackFace(css: string, name = 'Inter'): Record<string, string> {
  const block = new RegExp(`@font-face\\s*\\{([^}]*font-family:\\s*'${name} Fallback'[^}]*)\\}`).exec(css);
  if (!block) throw new Error(`không thấy @font-face '${name} Fallback'`);
  const out: Record<string, string> = {};
  for (const m of block[1]!.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim().replace(/\s+/g, ' ');
  return out;
}

const rootVar = (css: string, name: string) => new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(css)?.[1]?.trim().replace(/\s+/g, ' ');
const fontUi = (css: string) => rootVar(css, '--font-ui');
const fontDisplay = (css: string) => rootVar(css, '--font-display');

describe("'Inter Fallback' của Mini App khớp web (chống nhảy chữ khi Inter tải xong)", () => {
  it('@font-face có đủ 4 số chỉnh cỡ và trùng từng giá trị với apps/web/src/app/globals.css', () => {
    const m = fallbackFace(mini);
    const w = fallbackFace(web);
    for (const key of ['size-adjust', 'ascent-override', 'descent-override', 'line-gap-override', 'src']) {
      expect(m[key], `${key} thiếu ở Mini`).toBeDefined();
      expect(m[key], key).toBe(w[key]);
    }
  });

  it("--font-ui xếp 'Inter Fallback' ngay sau 'Inter' và đúng chuỗi như web", () => {
    expect(fontUi(mini)).toMatch(/^'Inter',\s*'Inter Fallback',/);
    expect(fontUi(mini)).toBe(fontUi(web));
  });

  it('app.tsx nạp design-tokens trước css/tokens.css để --font-ui của Mini thắng theo thứ tự nguồn', () => {
    const designTokens = appTsx.indexOf("'@tubutree/design-tokens/src/tokens.css'");
    const miniTokens = appTsx.indexOf("'./css/tokens.css'");
    expect(designTokens).toBeGreaterThan(-1);
    expect(miniTokens).toBeGreaterThan(designTokens);
  });
});

// Tiêu đề (Heading, Fraunces 600) cũng đổi phông khi Fraunces tải xong: Georgia Bold rộng hơn ~15%, tiêu đề dài ở 375px xuống hai dòng rồi về một dòng.
describe("'Fraunces Fallback' của Mini App khớp web (chống nhảy tiêu đề khi Fraunces tải xong)", () => {
  it('@font-face có đủ 4 số chỉnh cỡ và trùng từng giá trị với apps/web/src/app/globals.css', () => {
    const m = fallbackFace(mini, 'Fraunces');
    const w = fallbackFace(web, 'Fraunces');
    for (const key of ['size-adjust', 'ascent-override', 'descent-override', 'line-gap-override', 'src']) {
      expect(m[key], `${key} thiếu ở Mini`).toBeDefined();
      expect(m[key], key).toBe(w[key]);
    }
  });

  it("--font-display xếp 'Fraunces Fallback' ngay sau 'Fraunces', trước Georgia, đúng chuỗi như web", () => {
    expect(fontDisplay(mini)).toBe("'Fraunces', 'Fraunces Fallback', 'Georgia', serif");
    expect(fontDisplay(mini)).toBe(fontDisplay(web));
  });
});
