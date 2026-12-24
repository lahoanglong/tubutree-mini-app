import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isPublicArticle, isScheduledArticle, publicArticleWhere } from './public-article';

const NOW = new Date('2027-01-05T00:00:00.000Z');
const ms = (n: number) => new Date(NOW.getTime() + n);

describe('điều kiện công khai của bài', () => {
  it('đúng mốc là hiện, trước 1 ms là chưa', () => {
    expect(isPublicArticle({ status: 'PUBLISHED', scheduledAt: NOW }, NOW)).toBe(true);
    expect(isPublicArticle({ status: 'PUBLISHED', scheduledAt: ms(1) }, NOW)).toBe(false);
    expect(isScheduledArticle({ status: 'PUBLISHED', scheduledAt: ms(1) }, NOW)).toBe(true);
    expect(isPublicArticle({ status: 'PUBLISHED', scheduledAt: null }, NOW)).toBe(true);
  });

  it('nháp và chờ duyệt không bao giờ hiện, cũng không tính là đang hẹn', () => {
    for (const status of ['DRAFT', 'IN_REVIEW']) {
      expect(isPublicArticle({ status, scheduledAt: ms(-1) }, NOW)).toBe(false);
      expect(isScheduledArticle({ status, scheduledAt: ms(1) }, NOW)).toBe(false);
    }
  });

  it('trải chung với một OR khác vẫn giữ điều kiện giờ', () => {
    expect({ ...publicArticleWhere(NOW), OR: [{ id: 'a' }] }).toEqual({ status: 'PUBLISHED', AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: NOW } }] }], OR: [{ id: 'a' }] });
  });
});

/** Đoạn `{...}` hoặc `(...)` cân ngoặc bắt đầu ở `open`. */
function balanced(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if ('({['.includes(src[i]!)) depth += 1;
    else if (')}]'.includes(src[i]!) && (depth -= 1) === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}

/** Các câu đọc bài (kể cả lọc qua quan hệ `articles:`, `article:`) còn tự lọc status thay vì dùng `publicArticleWhere`, và chỗ so `article.status` thay vì dùng `isPublicArticle`. */
function rawPublishedReads(src: string): string[] {
  const calls = [...src.matchAll(/\barticle\s*\.\s*(?:find\w+|count|groupBy|aggregate)\s*\(|\barticles?\s*:\s*\{/g)].map((m) => balanced(src, m.index + m[0].length - 1));
  const compared = [...src.matchAll(/\barticle\??\.status\s*[!=]==?\s*['"`]PUBLISHED/g)].map((m) => m[0]);
  return [...calls.filter((c) => /\bstatus\s*:\s*(?:\{[^}]*)?['"`]PUBLISHED/.test(c)), ...compared];
}

describe('không nơi nào tự lọc bài đã đăng', () => {
  it('bộ quét nhận ra câu lọc thô và bỏ qua câu dùng hàm chung', () => {
    expect(rawPublishedReads(`p.article.findMany({ where: { id, status: 'PUBLISHED' } })`)).toHaveLength(1);
    expect(rawPublishedReads(`p.article.count({ where: { status: { in: ['PUBLISHED'] } } })`)).toHaveLength(1);
    expect(rawPublishedReads(`_count: { select: { articles: { where: { status: 'PUBLISHED' } } } }`)).toHaveLength(1);
    expect(rawPublishedReads(`p.articleRedirect.findMany({ where: { article: { status: 'PUBLISHED' } } })`)).toHaveLength(1);
    expect(rawPublishedReads(`return r?.article.status === 'PUBLISHED' ? r.article : null`)).toHaveLength(1);
    expect(rawPublishedReads(`p.articleRedirect.findMany({ where: { article: publicArticleWhere(now) } })`)).toHaveLength(0);
    expect(rawPublishedReads(`p.article.findMany({ where: { ...publicArticleWhere(now), id } }); p.shortVideo.findMany({ where: { status: 'PUBLISHED' } })`)).toHaveLength(0);
  });

  it('toàn bộ src và scripts của API', () => {
    const root = join(__dirname, '../../..');
    const files = ['src', 'scripts'].flatMap((d) =>
      readdirSync(join(root, d), { recursive: true, encoding: 'utf8' })
        .filter((f) => f.endsWith('.ts') && !f.endsWith('spec.ts'))
        .map((f) => join(root, d, f)),
    );
    expect(files.length).toBeGreaterThan(100);
    const bad = files.flatMap((f) => rawPublishedReads(readFileSync(f, 'utf8')).map((c) => `${relative(root, f)}: ${c.slice(0, 120)}`));
    expect(bad).toEqual([]);
  });
});
