import { describe, expect, it } from 'vitest';
import { articleJsonLd } from './articles';

const base = {
  slug: 'rua-chen-bang-enzyme',
  title: 'Rửa chén bằng enzyme',
  description: 'Mô tả ngắn',
  publishedAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-05T00:00:00.000Z',
  coverUrl: null,
  topic: { slug: 'nha-cua', name: 'Nhà cửa' },
} as never;
const article = (ld: Record<string, unknown>) => (ld['@graph'] as Record<string, unknown>[])[0]!;

describe('articleJsonLd: tín hiệu độ dài và chủ đề', () => {
  it('có bodyHtml: wordCount, timeRequired (ISO 8601) và articleSection theo chủ đề', () => {
    const body = `<p>${Array.from({ length: 300 }, (_, i) => `từ${i}`).join(' ')}</p>`;
    const a = article(articleJsonLd({ ...(base as object), bodyHtml: body } as never));
    expect(a.wordCount).toBe(300);
    expect(a.timeRequired).toBe('PT2M');
    expect(a.articleSection).toBe('Nhà cửa');
  });
  it('không có bodyHtml hoặc chủ đề: bỏ khoá, không bịa số', () => {
    const a = article(articleJsonLd({ ...(base as object), topic: null } as never));
    expect(a).not.toHaveProperty('wordCount');
    expect(a).not.toHaveProperty('timeRequired');
    expect(a).not.toHaveProperty('articleSection');
  });
});
