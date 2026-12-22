import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createElement as h, render } from 'preact/compat';
import { describe, expect, it } from 'vitest';

/**
 * Mini App chạy preact/compat. React biết `aspectRatio` là thuộc tính không đơn vị, Preact thì không: số trơn bị thêm "px"
 * (`aspect-ratio: 1px`), trình duyệt bỏ qua, hộp chỉ có chiều rộng nên cao 0. Vòng quay từng mất mặt quay và kim đè nút QUAY NGAY vì lỗi này.
 * Unit test của app chạy React nên không thấy; spec này quét mã nguồn Mini và giữ một ca kiểm bằng chính Preact.
 */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const SRC = join(__dirname);
// Khoá style mà Preact thêm px cho số nhưng CSS không nhận đơn vị. Chặn mọi giá trị không mở đầu bằng dấu nháy (số, hằng, phép tính).
const NUMERIC_UNITLESS = /\b(aspectRatio|scale|columns|tabSize|strokeMiterlimit)\s*:\s*(?!['"`])\S/;

describe('style không đơn vị dưới Preact', () => {
  it('Preact thêm px cho aspectRatio số trơn (lý do của luật quét bên dưới)', () => {
    const host = document.createElement('div');
    render(h('div', { style: { aspectRatio: 1 } }), host);
    expect((host.firstChild as HTMLElement).style.aspectRatio).toBe('');
    render(null, host);
    render(h('div', { style: { aspectRatio: '1' } }), host);
    expect((host.firstChild as HTMLElement).style.aspectRatio).not.toBe('');
  });

  it('mã Mini không đặt aspectRatio hay scale bằng số trơn trong style (viết chuỗi, vd "1 / 1")', () => {
    const offenders = walk(SRC)
      .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.spec\./.test(f))
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .map((line, i) => (NUMERIC_UNITLESS.test(line) ? `${relative(SRC, f).split(sep).join('/')}:${i + 1}` : null))
          .filter((x): x is string => x !== null),
      );
    expect(offenders).toEqual([]);
  });
});
