import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const rule = (css: string, selector: string) => css.split(`${selector} {`)[1]?.split('}')[0] ?? '';

describe('một bộ màu cho cả cửa hàng', () => {
  it.each(['apps/web/src/app/globals.css', 'apps/miniapp/src/css/fresh-market.css'])('khu Thực phẩm lấy màu từ bảng màu chung: %s', (file) => {
    const body = rule(read(file), "[data-zone-theme='fresh-market']");
    const values = [...body.matchAll(/--fm-[a-z-]+:\s*([^;]+);/g)].map((m) => m[1]);
    expect(values).toHaveLength(5);
    for (const v of values) expect(v).toMatch(/^var\(--(forest-\d+|color-bg-canvas)\)$/);
  });

  it.each(['apps/web/src/components/game/game-hub.css', 'apps/miniapp/src/css/game-hub.css'])('viên chuỗi ngày cùng màu với hai nút chăm vườn: %s', (file) => {
    const body = rule(read(file), '.tubu-day-streak');
    expect(body).toContain('background: var(--forest-100);');
    expect(body).toContain('color: var(--forest-700);');
  });
});
