import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(path.resolve(__dirname, 'flower-zone.css'), 'utf8');

function luminance(hex: string): number {
  const c = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as [number, number, number];
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const rootVar = (name: string) => new RegExp(`\\.fz-root\\s*\\{[^}]*--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(CSS)![1]!;
const blushMute = /\.fz-compose,\s*\.fz-form-embedded\s*\{\s*--fz-mute:\s*(#[0-9a-fA-F]{6})/.exec(CSS)?.[1];

describe('Khu Hoa: chữ phụ trên nền hồng của biểu mẫu soạn thiệp (R69)', () => {
  it('nền hồng của .fz-compose và .fz-form-embedded dùng màu chữ phụ riêng đạt ≥ 4,5:1', () => {
    expect(blushMute, 'thiếu --fz-mute riêng cho .fz-compose, .fz-form-embedded').toBeDefined();
    expect(contrast(blushMute!, rootVar('fz-blush'))).toBeGreaterThanOrEqual(4.5);
  });

  it('đối chứng: màu gốc --fz-mute trên nền hồng không đạt (lý do phải có màu riêng)', () => {
    expect(contrast(rootVar('fz-mute'), rootVar('fz-blush'))).toBeLessThan(4.5);
  });
});
