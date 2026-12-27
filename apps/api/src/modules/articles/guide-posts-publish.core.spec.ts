import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { articleClaimReport } from '@tubutree/shared-types';
import { parseGuidePost } from './guide-posts-publish.core';

const DIR = join(__dirname, '../../../../../docs/2026-12-26-dang-cam-nang-va-seo/bai');
const files = readdirSync(DIR).filter((f) => f.endsWith('.md'));
const read = (f: string) => readFileSync(join(DIR, f), 'utf8');

const sample = (body: string) => `---
slug: bai-thu
title: "Bài: thử"
products:
  - mon-a
faq:
  - q: "Hỏi?"
    a: "Đáp: có."
---

${body}`;

describe('parseGuidePost', () => {
  it('bộ này có đúng 6 bài', () => expect(files).toHaveLength(6));

  it.each(files)('%s: đủ ô, không lọt ghi chú nội bộ hay cú pháp markdown, không có chữ bị chặn', (f) => {
    const p = parseGuidePost(read(f));
    expect(p.slug).toBe(f.replace('.md', ''));
    for (const v of [p.title, p.description, p.focusKeyword, p.topicSlug]) expect(v).not.toBe('');
    expect(p.title + p.description).not.toContain('"');
    expect(p.faq).toHaveLength(3);
    expect(p.faq.every((x) => x.q && x.a)).toBe(true);
    expect(p.sources.length).toBeGreaterThanOrEqual(2);
    expect(p.sources.every((s) => s.label && s.url.startsWith('https://'))).toBe(true);
    expect(p.productSlugs.length).toBeGreaterThanOrEqual(2);
    expect(p.bodyHtml).not.toMatch(/GHI CHÚ|không đăng phần này|Đã mở trang|\]\(|\*\*|\||##/);
    const claims = articleClaimReport(p);
    expect(claims.block).toEqual([]);
    expect([...claims.warn].sort()).toEqual([...p.warnAck].sort());
  });

  it('bảng thành thẻ table, đủ dòng, chữ đậm và link trong ô vẫn đúng', () => {
    const { bodyHtml } = parseGuidePost(sample('Đầu.\n\n| A | B |\n|---|---|\n| **x** | [món](/san-pham/mon-a) |\n| c | d |\n\nCuối.\n\n---\n\nGhi chú'));
    expect(bodyHtml.replace(/\n/g, '')).toContain('<tr><td><strong>x</strong></td><td><a href="/san-pham/mon-a">món</a></td></tr><tr><td>c</td><td>d</td></tr>');
    expect(bodyHtml.match(/<th>/g)).toHaveLength(2);
    expect(bodyHtml).toMatch(/<p>Đầu\.<\/p>[\s\S]*<\/table>[\s\S]*<p>Cuối\.<\/p>$/);
  });

  it('thiếu vạch ngăn ghi chú thì từ chối, không đoán', () => {
    expect(() => parseGuidePost(sample('Chỉ có thân bài.'))).toThrow('ghi chú nội bộ');
  });

  it('link ra ngoài trong thân bài bị từ chối', () => {
    expect(() => parseGuidePost(sample('[x](https://example.com)\n\n---\n\nn'))).toThrow('Link không phải trang của Tubu Tree');
  });
});
