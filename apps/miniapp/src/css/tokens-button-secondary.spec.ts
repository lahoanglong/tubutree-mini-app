import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('tokens.css — nút phụ không trông như đang tắt', () => {
  const css = readFileSync(join(process.cwd(), 'src/css/tokens.css'), 'utf8');

  it('có viền trong 1px, không đổi kích thước', () => {
    expect(css).toMatch(/\n\.tubu-btn\.zaui-btn-secondary \{\s*box-shadow: inset 0 0 0 1px var\(--color-action-primary-bg\);\s*\}/);
  });
  it('đang tắt thì không viền', () => {
    expect(css).toMatch(/\.tubu-btn\.zaui-btn\.zaui-btn-secondary\[disabled\] \{[^}]*box-shadow: none;/);
  });
});
