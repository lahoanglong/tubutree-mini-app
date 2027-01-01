import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { encodeKeysetCursor } from '../../common/keyset-cursor';
import { PublicReviewsQuery } from './dto/review.dto';
import { REVIEW_SORTS, reviewAfter, reviewCursorFor, reviewOrderBy } from './review-sort';

const T = new Date('2026-11-01T00:00:00.000Z');
const ROW = { rating: 4, createdAt: T, id: 'r42' };

describe('review-sort: thứ tự danh sách đánh giá', () => {
  it('mặc định (vắng hoặc newest) giữ NGUYÊN thứ tự và con trỏ cũ, từng byte', () => {
    for (const sort of [undefined, 'newest' as const]) {
      expect(reviewOrderBy(sort)).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
      expect(reviewCursorFor(sort, ROW)).toBe(encodeKeysetCursor(ROW));
      expect(reviewAfter(sort, encodeKeysetCursor(ROW))).toEqual({ OR: [{ createdAt: { lt: T } }, { createdAt: T, id: { lt: 'r42' } }] });
    }
  });

  it('theo sao: sao rồi mới nhất rồi id phá hoà', () => {
    expect(reviewOrderBy('rating_desc')).toEqual([{ rating: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    expect(reviewOrderBy('rating_asc')).toEqual([{ rating: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('điều kiện sau con trỏ: sao cao → thấp lấy sao nhỏ hơn hoặc cùng sao mà cũ hơn; sao thấp → cao đảo chiều sao, giữ chiều thời gian', () => {
    const tie = { rating: 4, OR: [{ createdAt: { lt: T } }, { createdAt: T, id: { lt: 'r42' } }] };
    expect(reviewAfter('rating_desc', reviewCursorFor('rating_desc', ROW))).toEqual({ OR: [{ rating: { lt: 4 } }, tie] });
    expect(reviewAfter('rating_asc', reviewCursorFor('rating_asc', ROW))).toEqual({ OR: [{ rating: { gt: 4 } }, tie] });
  });

  it('con trỏ của thứ tự khác, của thứ tự mặc định, hay sai khuôn → 400', () => {
    const desc = reviewCursorFor('rating_desc', ROW);
    expect(() => reviewAfter('rating_asc', desc)).toThrow(BadRequestException);
    expect(() => reviewAfter('rating_desc', encodeKeysetCursor(ROW))).toThrow(BadRequestException);
    expect(() => reviewAfter('newest', desc)).toThrow(BadRequestException);
    for (const bad of ['', 'abc', Buffer.from('s:rating_desc|9|1|x').toString('base64url'), Buffer.from('s:rating_desc|3|zz|x').toString('base64url'), Buffer.from('s:rating_desc|3|1|').toString('base64url')]) {
      expect(() => reviewAfter('rating_desc', bad)).toThrow(BadRequestException);
    }
  });

  it('phân trang không lặp, không sót: đi hết 7 đánh giá theo từng thứ tự, trang 3 dòng', () => {
    type Row = { id: string; rating: number; createdAt: Date };
    const rows: Row[] = [
      { id: 'a', rating: 5, createdAt: new Date(T.getTime() + 1000) },
      { id: 'b', rating: 3, createdAt: new Date(T.getTime() + 5000) },
      { id: 'c', rating: 5, createdAt: new Date(T.getTime() + 5000) },
      { id: 'd', rating: 1, createdAt: new Date(T.getTime() + 3000) },
      { id: 'e', rating: 3, createdAt: new Date(T.getTime() + 5000) },
      { id: 'f', rating: 4, createdAt: new Date(T.getTime() + 2000) },
      { id: 'g', rating: 5, createdAt: new Date(T.getTime() + 1000) },
    ];
    const desc = (x: number, y: number) => (x < y ? 1 : x > y ? -1 : 0);
    const order = (sort: 'rating_desc' | 'rating_asc') => (p: Row, q: Row) =>
      (sort === 'rating_desc' ? desc(p.rating, q.rating) : -desc(p.rating, q.rating)) || desc(p.createdAt.getTime(), q.createdAt.getTime()) || (p.id < q.id ? 1 : -1);
    // Mô phỏng điều kiện Prisma trên mảng: lt/gt, bằng nhau, OR lồng nhau.
    const matches = (r: Row, w: Record<string, unknown>): boolean =>
      Object.entries(w).every(([k, v]) => {
        if (k === 'OR') return (v as Record<string, unknown>[]).some((s) => matches(r, s));
        const x = (r as unknown as Record<string, number | string | Date>)[k]!;
        if (v && typeof v === 'object' && !(v instanceof Date)) {
          const o = v as { lt?: number | string | Date; gt?: number | string | Date };
          if (o.lt !== undefined) return x < o.lt;
          if (o.gt !== undefined) return x > o.gt;
        }
        return v instanceof Date ? (x as Date).getTime() === v.getTime() : x === v;
      });
    for (const sort of ['rating_desc', 'rating_asc'] as const) {
      const sorted = [...rows].sort(order(sort));
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 10; guard++) {
        const after: Record<string, unknown> | null = cursor ? (reviewAfter(sort, cursor) as Record<string, unknown>) : null;
        const pool: Row[] = after ? sorted.filter((r) => matches(r, after)) : sorted;
        const page = pool.slice(0, 3);
        seen.push(...page.map((r) => r.id));
        if (pool.length <= 3) break;
        cursor = reviewCursorFor(sort, page[page.length - 1]!);
      }
      expect(seen).toEqual(sorted.map((r) => r.id));
      expect(new Set(seen).size).toBe(rows.length);
    }
  });
});

describe('PublicReviewsQuery.sort', () => {
  const errs = async (q: Record<string, unknown>) => (await validate(plainToInstance(PublicReviewsQuery, q))).filter((e) => e.property === 'sort');

  it('tuỳ chọn, chỉ nhận newest / rating_desc / rating_asc / helpful', async () => {
    expect(REVIEW_SORTS).toEqual(['newest', 'rating_desc', 'rating_asc', 'helpful', 'top']);
    expect(await errs({})).toHaveLength(0);
    for (const sort of REVIEW_SORTS) expect(await errs({ sort })).toHaveLength(0);
    expect(await errs({ sort: 'oldest' })).toHaveLength(1);
    expect(await errs({ sort: 5 })).toHaveLength(1);
  });
});

describe('review-sort: thứ tự "Hữu ích nhất" (W208)', () => {
  const H = { rating: 4, helpfulCount: 12, createdAt: T, id: 'r42' };
  it('lượt Hữu ích nhiều → ít, rồi mới nhất, rồi id phá hoà', () => {
    expect(reviewOrderBy('helpful')).toEqual([{ helpfulCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
  });
  it('điều kiện sau con trỏ: ít lượt hơn, hoặc cùng số lượt mà cũ hơn (hoà thì id nhỏ hơn)', () => {
    const tie = { helpfulCount: 12, OR: [{ createdAt: { lt: T } }, { createdAt: T, id: { lt: 'r42' } }] };
    expect(reviewAfter('helpful', reviewCursorFor('helpful', H))).toEqual({ OR: [{ helpfulCount: { lt: 12 } }, tie] });
  });
  it('con trỏ ghi số lượt Hữu ích (không phải số sao); con trỏ thứ tự khác hoặc số lượt sai khuôn → 400', () => {
    const c = reviewCursorFor('helpful', H);
    expect(Buffer.from(c, 'base64url').toString()).toBe(`s:helpful|12|${T.getTime()}|r42`);
    expect(() => reviewAfter('rating_desc', c)).toThrow(BadRequestException);
    expect(() => reviewAfter('helpful', reviewCursorFor('rating_desc', ROW))).toThrow(BadRequestException);
    for (const bad of ['s:helpful|-1|1|x', 's:helpful|abc|1|x', 's:helpful|1234567890|1|x', 's:helpful|3|zz|x']) {
      expect(() => reviewAfter('helpful', Buffer.from(bad).toString('base64url'))).toThrow(BadRequestException);
    }
  });
  it('không có helpfulCount trên dòng (dữ liệu cũ) thì tính 0, không văng', () => {
    expect(Buffer.from(reviewCursorFor('helpful', ROW), 'base64url').toString()).toBe(`s:helpful|0|${T.getTime()}|r42`);
  });
  it('phân trang không lặp, không sót khi nhiều đánh giá cùng số lượt', () => {
    type Row = { id: string; helpfulCount: number; createdAt: Date };
    const rows: Row[] = [
      { id: 'a', helpfulCount: 5, createdAt: new Date(T.getTime() + 1000) },
      { id: 'b', helpfulCount: 5, createdAt: new Date(T.getTime() + 1000) },
      { id: 'c', helpfulCount: 5, createdAt: new Date(T.getTime() + 500) },
      { id: 'd', helpfulCount: 0, createdAt: new Date(T.getTime() + 3000) },
      { id: 'e', helpfulCount: 9, createdAt: new Date(T.getTime() + 10) },
      { id: 'f', helpfulCount: 0, createdAt: new Date(T.getTime() + 3000) },
    ];
    const sorted = [...rows].sort((p, q) => q.helpfulCount - p.helpfulCount || q.createdAt.getTime() - p.createdAt.getTime() || (q.id > p.id ? 1 : -1));
    const matches = (r: Row, w: Record<string, any>): boolean => {
      const { OR, ...rest } = w;
      const own = Object.entries(rest).every(([k, v]: [string, any]) =>
        k === 'helpfulCount' ? (typeof v === 'object' ? r.helpfulCount < v.lt : r.helpfulCount === v)
        : k === 'createdAt' ? (v instanceof Date ? r.createdAt.getTime() === v.getTime() : r.createdAt.getTime() < v.lt.getTime())
        : k === 'id' ? r.id < v.lt : true);
      return own && (!OR || OR.some((x: Record<string, any>) => matches(r, x)));
    };
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const after = cursor ? (reviewAfter('helpful', cursor) as Record<string, any>) : null;
      const pool = after ? sorted.filter((r) => matches(r, after)) : sorted;
      const page = pool.slice(0, 2);
      if (page.length === 0) break;
      seen.push(...page.map((r) => r.id));
      cursor = reviewCursorFor('helpful', { rating: 5, ...page[page.length - 1]! });
    }
    expect(seen).toEqual(sorted.map((r) => r.id));
  });
});
