import { CONTENT_SOURCE_MAX_AGE_MS, parseContentSource, resolveContent, resolveContentId, resolveContentSource } from './content-source';

const NOW = new Date('2026-12-01T03:00:00.000Z');
const at = (ageMs: number) => new Date(NOW.getTime() - ageMs).toISOString();
const DAY = 24 * 3600_000;

describe('parseContentSource', () => {
  it('nhận đúng khuôn trong 7 ngày', () => {
    expect(parseContentSource({ type: 'VIDEO', id: 'v1', at: at(DAY) }, NOW)).toEqual({ type: 'VIDEO', id: 'v1' });
    expect(parseContentSource({ type: 'ARTICLE', id: 'meo-rua-chen', at: at(CONTENT_SOURCE_MAX_AGE_MS) }, NOW)).toEqual({ type: 'ARTICLE', id: 'meo-rua-chen' });
    expect(parseContentSource({ type: 'ARTICLE', id: 'clx0abc123_DEF-9', at: at(DAY) }, NOW)).toEqual({ type: 'ARTICLE', id: 'clx0abc123_DEF-9' });
  });

  it('quá 7 ngày thì bỏ', () => {
    expect(parseContentSource({ type: 'VIDEO', id: 'v1', at: at(CONTENT_SOURCE_MAX_AGE_MS + 1) }, NOW)).toBeNull();
    expect(parseContentSource({ type: 'VIDEO', id: 'v1', at: at(8 * DAY) }, NOW)).toBeNull();
  });

  it('đồng hồ máy khách chạy trước tới 5 phút vẫn nhận, hơn thế thì bỏ', () => {
    expect(parseContentSource({ type: 'VIDEO', id: 'v1', at: at(-4 * 60_000) }, NOW)).not.toBeNull();
    expect(parseContentSource({ type: 'VIDEO', id: 'v1', at: at(-6 * 60_000) }, NOW)).toBeNull();
  });

  it.each([
    ['null', null],
    ['chuỗi', 'VIDEO:v1'],
    ['mảng', []],
    ['kiểu không hỗ trợ', { type: 'PRODUCT', id: 'v1', at: at(0) }],
    ['id rỗng', { type: 'VIDEO', id: '', at: at(0) }],
    ['id quá 64 ký tự', { type: 'VIDEO', id: 'x'.repeat(65), at: at(0) }],
    ['id không phải chuỗi', { type: 'VIDEO', id: 5, at: at(0) }],
    ['id có byte NUL', { type: 'VIDEO', id: 'v1\u0000x', at: at(0) }],
    ['id có ký tự ngoài khuôn', { type: 'ARTICLE', id: 'a b/c', at: at(0) }],
    ['thiếu at', { type: 'VIDEO', id: 'v1' }],
    ['at không phải ngày', { type: 'VIDEO', id: 'v1', at: 'hôm qua' }],
    ['at là số', { type: 'VIDEO', id: 'v1', at: NOW.getTime() }],
  ])('sai khuôn (%s) trả null, không ném', (_n, raw) => {
    expect(parseContentSource(raw, NOW)).toBeNull();
  });
});

describe('resolveContentId / resolveContentSource', () => {
  const db = (over: { video?: unknown; article?: unknown } = {}) => {
    const shortVideo = { findFirst: jest.fn().mockResolvedValue(over.video ?? null) };
    const article = { findFirst: jest.fn().mockResolvedValue(over.article ?? null) };
    const articleRedirect = { findUnique: jest.fn().mockResolvedValue(null) };
    return { shortVideo, article, articleRedirect } as never as { shortVideo: typeof shortVideo; article: typeof article } & Parameters<typeof resolveContentId>[0];
  };

  it('video: chỉ đã đăng và tới giờ đăng', async () => {
    const d = db({ video: { id: 'v1' } });
    expect(await resolveContentId(d, 'VIDEO', 'v1', NOW)).toBe('v1');
    expect(d.shortVideo.findFirst).toHaveBeenCalledWith({
      where: { id: 'v1', status: 'PUBLISHED', OR: [{ scheduledAt: null }, { scheduledAt: { lte: NOW } }] },
      select: { id: true, productIds: true },
    });
  });

  it('bài viết: tra theo mã hoặc slug, chỉ bài đã tới giờ đăng, trả mã thật', async () => {
    const d = db({ article: { id: 'a-real' } });
    expect(await resolveContentId(d, 'ARTICLE', 'meo-rua-chen', NOW)).toBe('a-real');
    expect(d.article.findFirst).toHaveBeenCalledWith({
      where: { status: 'PUBLISHED', AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: NOW } }] }], OR: [{ id: 'meo-rua-chen' }, { slug: 'meo-rua-chen' }] },
      select: { id: true, productIds: true },
    });
  });

  it('resolveContent: kèm sản phẩm gắn trên nội dung', async () => {
    expect(await resolveContent(db({ video: { id: 'v1', productIds: ['p1', 'p2'] } }), 'VIDEO', 'v1', NOW)).toEqual({ id: 'v1', productIds: ['p1', 'p2'] });
  });

  it('nội dung không còn đăng: null', async () => {
    expect(await resolveContentId(db(), 'VIDEO', 'v1', NOW)).toBeNull();
    expect(await resolveContentId(db(), 'ARTICLE', 'a1', NOW)).toBeNull();
  });

  it('resolveContentSource: sai khuôn hoặc quá hạn không chạm DB', async () => {
    const d = db({ video: { id: 'v1' } });
    expect(await resolveContentSource(d, { type: 'VIDEO', id: 'v1', at: at(8 * DAY) }, NOW)).toBeNull();
    expect(await resolveContentSource(d, undefined, NOW)).toBeNull();
    expect(d.shortVideo.findFirst).not.toHaveBeenCalled();
  });

  it('resolveContentSource: hợp lệ thì trả loại và mã thật', async () => {
    expect(await resolveContentSource(db({ article: { id: 'a-real' } }), { type: 'ARTICLE', id: 'slug-bai', at: at(DAY) }, NOW)).toEqual({ type: 'ARTICLE', id: 'a-real' });
  });
});
