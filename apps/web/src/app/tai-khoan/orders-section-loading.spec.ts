import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('khối đơn gần đây ở Tổng quan', () => {
  it('đang tải thì giữ chỗ bằng khung chờ, menu bên dưới không nhảy lúc đơn về', () => {
    const source = readFileSync(join(__dirname, 'orders-section.tsx'), 'utf8');
    expect(source).toMatch(/q\.isPending[\s\S]{0,200}<Skeleton/);
  });
});
