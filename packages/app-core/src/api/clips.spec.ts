import { describe, expect, it } from 'vitest';
import { fakeHttp } from './fake-http';
import {
  CLIP_PAGE_SIZE,
  clipIsoDuration,
  clipLabel,
  playableClips,
  clipProductCard,
  clipsStartingAt,
  fetchClip,
  fetchClips,
  fetchHomeClips,
  formatClipDuration,
  isPlayableClip,
  mergeClipPages,
  type ClipCard,
  type ClipPage,
} from './clips';
import { clipQuery, clipsFeedQuery, clipsQuery, homeClipsQuery } from '../queries/clips';

const clip = (id: string, over: Partial<ClipCard> = {}): ClipCard => ({
  id,
  mp4Url: `https://video.test/${id}.mp4`,
  posterUrl: `https://video.test/${id}.jpg`,
  durationSec: 30,
  title: id,
  caption: '',
  indexable: false,
  publishedAt: '2026-12-01T00:00:00Z',
  products: [],
  ...over,
});
const page = (ids: string[], nextCursor: string | null): ClipPage => ({ items: ids.map((i) => clip(i)), nextCursor });

describe('clips — hợp đồng gọi API', () => {
  it('mọi lời gọi công khai nên không gửi phiên; con trỏ, chủ đề và sản phẩm chỉ gửi khi có', async () => {
    const { http, calls } = fakeHttp();
    await fetchClips(http);
    await fetchClips(http, { cursor: 'abc', limit: 6, topic: 'me-va-be', product: 'nuoc-tam-be' });
    await fetchClip(http, 'c1');
    await fetchHomeClips(http);
    expect(calls).toEqual([
      { method: 'get', path: '/clips', opts: { query: { limit: String(CLIP_PAGE_SIZE) }, anonymous: true } },
      { method: 'get', path: '/clips', opts: { query: { limit: '6', cursor: 'abc', topic: 'me-va-be', product: 'nuoc-tam-be' }, anonymous: true } },
      { method: 'get', path: '/clips/c1', opts: { anonymous: true } },
      { method: 'get', path: '/clips/home', opts: { anonymous: true } },
    ]);
  });

  it('mã video có ký tự đặc biệt được mã hoá, không bẻ đường dẫn', async () => {
    const { http, calls } = fakeHttp();
    await fetchClip(http, 'a/b?x');
    expect(calls[0]!.path).toBe('/clips/a%2Fb%3Fx');
  });

  it('query factory dùng đúng hàm gọi và khoá khác nhau theo bộ lọc', async () => {
    const { http, calls } = fakeHttp();
    await clipsQuery(http, { product: 'a', limit: 6 }).queryFn();
    await clipQuery(http, 'c1').queryFn();
    await homeClipsQuery(http).queryFn();
    await clipsFeedQuery(http, { topic: 't' }).queryFn({ pageParam: 'next' });
    expect(calls.map((c) => c.path)).toEqual(['/clips', '/clips/c1', '/clips/home', '/clips']);
    expect(calls[3]!.opts?.query).toMatchObject({ cursor: 'next', topic: 't' });
    expect(clipsQuery(http, { product: 'a' }).queryKey).not.toEqual(clipsQuery(http, { product: 'b' }).queryKey);
    expect(clipsFeedQuery(http).getNextPageParam({ nextCursor: 'x' })).toBe('x');
    expect(clipsFeedQuery(http).getNextPageParam({ nextCursor: null })).toBeNull();
  });
});

describe('clips — hàm thuần', () => {
  it('nối trang bỏ video trùng, trang thiếu và dòng hỏng', () => {
    const bad = { ...clip('bad'), mp4Url: 'javascript:alert(1)' };
    expect(mergeClipPages([page(['a', 'b'], 'n'), undefined, { items: [clip('b'), bad, clip('c')], nextCursor: null }]).map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });

  it('chỉ phát địa chỉ http/https', () => {
    expect(isPlayableClip(clip('a'))).toBe(true);
    expect(isPlayableClip({ mp4Url: '/a.mp4', posterUrl: 'https://x/a.jpg' })).toBe(false);
    expect(isPlayableClip({ mp4Url: 'https://x/a.mp4', posterUrl: 'data:image/png;base64,AA' })).toBe(false);
  });

  it('độ dài hiển thị và ISO 8601', () => {
    expect(formatClipDuration(35)).toBe('0:35');
    expect(formatClipDuration(65)).toBe('1:05');
    expect(formatClipDuration(-3)).toBe('0:00');
    expect(clipIsoDuration(35)).toBe('PT35S');
    expect(clipIsoDuration(65)).toBe('PT1M5S');
    expect(clipIsoDuration(120)).toBe('PT2M');
    expect(clipIsoDuration(0)).toBe('PT0S');
  });

  it('mở từ một video: nó đứng đầu, bản trùng ở danh sách sau bị bỏ', () => {
    expect(clipsStartingAt(clip('b'), [clip('a'), clip('b'), clip('c')]).map((c) => c.id)).toEqual(['b', 'a', 'c']);
    expect(clipsStartingAt(undefined, [clip('a')]).map((c) => c.id)).toEqual(['a']);
  });
});

describe('playableClips và clipLabel', () => {
  it('bỏ dòng hỏng và id trùng, giữ thứ tự', () => {
    expect(playableClips([clip('a'), clip('b', { mp4Url: 'x' }), clip('a'), clip('c')]).map((c) => c.id)).toEqual(['a', 'c']);
  });
  it('nhãn lấy tiêu đề, không có thì chú thích, trống cả hai thì rỗng', () => {
    expect(clipLabel({ title: ' Rửa rau ', caption: 'x' })).toBe('Rửa rau');
    expect(clipLabel({ title: '', caption: 'Chú thích' })).toBe('Chú thích');
    expect(clipLabel({ title: ' ', caption: ' ' })).toBe('');
  });
});

describe('clipProductCard', () => {
  it('đủ trường tối thiểu của thẻ sản phẩm, giá lấy từ giá gốc và giá giảm', () => {
    expect(clipProductCard({ id: 'p1', slug: 'nuoc-rua-chen', name: 'Nước rửa chén', price: 90_000, salePrice: 80_000, image: 'https://i/a.jpg' })).toMatchObject({
      id: 'p1',
      slug: 'nuoc-rua-chen',
      name: 'Nước rửa chén',
      thumbnail: 'https://i/a.jpg',
      basePrice: 90_000,
      salePrice: 80_000,
      inStock: true,
    });
  });
});
