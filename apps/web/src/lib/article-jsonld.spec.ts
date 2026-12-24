import { describe, expect, it } from 'vitest';
import { articleJsonLd, articleMetadata, guideListJsonLd, topicJsonLd } from './articles';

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

describe('bài ẩn khỏi Google (noindex)', () => {
  const list = [
    { slug: 'a', title: 'A', noindex: true },
    { slug: 'b', title: 'B' },
  ];
  const topic = { slug: 'nha-cua', name: 'Nhà cửa', intro: 'Mở', coverImage: null, articleCount: 2 };
  type Main = { numberOfItems?: number; itemListElement: unknown[] } | undefined;

  it('metadata: robots noindex và không khai canonical; bài thường giữ canonical, không có robots', () => {
    const hidden = articleMetadata({ ...(base as object), noindex: true } as never);
    expect(hidden.robots).toEqual({ index: false, follow: true });
    expect(hidden.alternates).toBeUndefined();
    const normal = articleMetadata(base);
    expect(normal.robots).toBeUndefined();
    expect(normal.alternates).toEqual({ canonical: '/cam-nang/rua-chen-bang-enzyme' });
  });

  it('JSON-LD danh sách (Cẩm nang, chủ đề) bỏ bài ẩn và đánh số lại; mọi bài đều ẩn thì không khai ItemList', () => {
    for (const ld of [guideListJsonLd(list), topicJsonLd(topic, list)]) {
      expect((article(ld).mainEntity as Main)!.itemListElement).toEqual([expect.objectContaining({ position: 1, name: 'B' })]);
    }
    expect((article(guideListJsonLd(list)).mainEntity as Main)!.numberOfItems).toBe(1);
    for (const ld of [guideListJsonLd(list.slice(0, 1)), topicJsonLd(topic, list.slice(0, 1))]) expect(article(ld).mainEntity).toBeUndefined();
  });
});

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
