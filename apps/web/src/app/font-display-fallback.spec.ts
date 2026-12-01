import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../tailwind.config';

const css = readFileSync(join(__dirname, 'globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Khai báo của khối `@font-face { font-family: '<tên>'; ... }` thành bảng tên → giá trị. */
function face(name: string): Record<string, string> {
  const block = new RegExp(`@font-face\\s*\\{([^}]*font-family:\\s*'${name}'[^}]*)\\}`).exec(css);
  if (!block) throw new Error(`không thấy @font-face '${name}'`);
  return Object.fromEntries(
    (block[1] ?? '')
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
  );
}

// Tiêu đề trang (PageHeader, Fraunces 600) vẽ bằng phông dự phòng trong lúc Fraunces chưa tải. Georgia Bold mà ngăn xếp cũ chọn rộng hơn
// Fraunces ~15%: "Hạng thành viên & Điểm Xanh" xuống hai dòng rồi về một dòng khi Fraunces tải xong, cả trang Điểm Xanh nhảy lên 30px (CLS 0,0283).
describe("globals.css: 'Fraunces Fallback' chỉnh cỡ theo Fraunces 600", () => {
  it('Georgia thường (đậm giả ở 600) thu theo bề rộng và chiều cao dòng của Fraunces', () => {
    expect(face('Fraunces Fallback')).toEqual({
      'font-family': "'Fraunces Fallback'",
      src: "local('Georgia')",
      'size-adjust': '98.7%',
      'ascent-override': '99.09%',
      'descent-override': '25.84%',
      'line-gap-override': '0%',
    });
  });

  it("--font-display xếp 'Fraunces Fallback' ngay sau 'Fraunces', trước Georgia", () => {
    const decl = /:root\s*\{[^}]*--font-display:\s*([^;]+);/.exec(css);
    expect(decl, 'thiếu --font-display trong :root của globals.css').not.toBeNull();
    expect(decl?.[1]?.trim()).toBe("'Fraunces', 'Fraunces Fallback', 'Georgia', serif");
  });

  it('lớp font-display của Tailwind đọc --font-display (không dùng ngăn xếp cứng của preset)', () => {
    expect(config.theme?.extend?.fontFamily).toMatchObject({ display: ['var(--font-display)'] });
  });

  // Máy không có Georgia (Android, Linux) bỏ qua mặt dự phòng: chỉ còn cách cho Fraunces 600 về trước lần vẽ đầu, như Inter 400/600.
  it('layout.tsx tải trước Fraunces 600 cùng Inter 400/600, đúng tệp mà @font-face của design-tokens trỏ tới', () => {
    const layout = readFileSync(join(__dirname, 'layout.tsx'), 'utf8');
    const list = /const PRELOAD_FONTS = \[([\s\S]*?)\];/.exec(layout)?.[1] ?? '';
    const files = [...list.matchAll(/design-tokens\/src\/fonts\/([\w-]+\.woff2)/g)].map((m) => m[1]);
    expect(files).toEqual(['inter-400.woff2', 'inter-600.woff2', 'fraunces-600.woff2']);
    const fontsCss = readFileSync(join(__dirname, '../../../../packages/design-tokens/src/fonts.css'), 'utf8');
    expect(fontsCss).toMatch(/font-family:\s*'Fraunces';\s*src:\s*url\('\.\/fonts\/fraunces-600\.woff2'\)/);
  });
});
