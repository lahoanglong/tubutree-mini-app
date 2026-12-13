// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { ArticleCard } from './article-card';

const TOKENS = readFileSync(path.resolve(__dirname, '../../../../../packages/design-tokens/src/tokens.css'), 'utf8');

function resolveColor(token: string, seen = new Set<string>()): string {
  if (seen.has(token)) throw new Error(`vòng token ${token}`);
  seen.add(token);
  const decl = new RegExp(`--${token}:\\s*([^;]+);`).exec(TOKENS);
  if (!decl) throw new Error(`không có token --${token}`);
  const value = decl[1]!.trim();
  const ref = /^var\(--([\w-]+)\)/.exec(value);
  return ref ? resolveColor(ref[1]!, seen) : value;
}

function tokenOf(styleValue: string): string {
  const m = /^var\(--([\w-]+)\)$/.exec(styleValue.trim());
  if (!m) throw new Error(`không phải var(): ${styleValue}`);
  return m[1]!;
}

function luminance(hex: string): number {
  const c = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as [number, number, number];
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('ArticleCard: nhãn chủ đề (R67)', () => {
  it('chữ và nền của nhãn chủ đề đạt tương phản AA 4,5:1 (trước đây chữ forest-600 trên nền forest-700 chỉ 1,3:1)', () => {
    mounted = render(
      <ArticleCard
        article={{ slug: 'bai-1', title: 'Bài 1', description: 'Mô tả', coverImage: null, coverAlt: null, publishedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', topic: { slug: 'song-xanh', name: 'Sống xanh' } }}
      />,
    );
    const chip = mounted.container.querySelector<HTMLElement>('[data-testid="article-card-topic"]')!;
    const fg = resolveColor(tokenOf(chip.style.color));
    const bg = resolveColor(tokenOf(chip.style.background));
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
});
