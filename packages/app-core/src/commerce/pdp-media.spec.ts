import { describe, expect, it } from 'vitest';
import { chodeliFoodImages, PDP_VIDEOS_MAX, pdpFirstVideoIndex, pdpHasVideo, pdpMedia, pdpMediaIndexOfImage, pdpVideoUrls, pdpYoutubeIds } from './pdp-media';

describe('pdpVideoUrls', () => {
  it('chỉ nhận http(s), bỏ trùng, bỏ mục không phải chuỗi và scheme nguy hiểm', () => {
    expect(
      pdpVideoUrls(['https://c/a.mp4', 'http://c/b.mp4', 'https://c/a.mp4', 'javascript:alert(1)', 'data:video/mp4;base64,AAA', '/rel.mp4', '  ', 5, null, { url: 'https://c/x.mp4' }]),
    ).toEqual(['https://c/a.mp4', 'https://c/b.mp4']);
  });

  it('nâng http: thành https: và bỏ trùng sau khi nâng', () => {
    expect(pdpVideoUrls(['http://c/a.mp4', 'https://c/a.mp4', 'HTTP://c/b.mp4'])).toEqual(['https://c/a.mp4', 'https://c/b.mp4']);
  });

  it('thiếu hoặc không phải mảng (API cũ) → không video', () => {
    expect(pdpVideoUrls(undefined)).toEqual([]);
    expect(pdpVideoUrls(null)).toEqual([]);
    expect(pdpVideoUrls('https://c/a.mp4' as unknown as string[])).toEqual([]);
  });

  it(`tối đa ${PDP_VIDEOS_MAX}`, () => {
    expect(pdpVideoUrls(Array.from({ length: 20 }, (_, i) => `https://c/${i}.mp4`))).toHaveLength(PDP_VIDEOS_MAX);
  });
});

describe('pdpMedia', () => {
  it('ảnh trước, video sau; poster của video là ảnh đầu', () => {
    expect(pdpMedia(['https://i/a.jpg', 'https://i/b.jpg'], ['https://c/v.mp4'])).toEqual([
      { kind: 'image', src: 'https://i/a.jpg' },
      { kind: 'image', src: 'https://i/b.jpg' },
      { kind: 'video', src: 'https://c/v.mp4', poster: 'https://i/a.jpg' },
    ]);
  });

  it('không ảnh: video vẫn có ô, không poster', () => {
    expect(pdpMedia([], ['https://c/v.mp4'])).toEqual([{ kind: 'video', src: 'https://c/v.mp4', poster: null }]);
  });

  it('không video: chỉ ảnh, như trước W181', () => {
    expect(pdpMedia(['https://i/a.jpg'], undefined)).toEqual([{ kind: 'image', src: 'https://i/a.jpg' }]);
  });
});

describe('pdpMedia — video cẩm nang', () => {
  const pancake = Array.from({ length: 5 }, (_, i) => `https://p/${i}.mp4`);
  const clip = (id: string) => ({ mp4Url: `https://video.test/${id}.mp4`, posterUrl: `https://video.test/${id}.jpg` });

  it('Pancake trước, clip sau, tổng ≤ 6 và clip trùng URL Pancake bị bỏ', () => {
    const media = pdpMedia(['https://i/a.jpg'], pancake, { clips: [{ mp4Url: pancake[1]!, posterUrl: 'https://video.test/dup.jpg' }, clip('c1'), clip('c2')] });
    expect(media.filter((m) => m.kind === 'image')).toHaveLength(1);
    const videos = media.filter((m) => m.kind === 'video');
    expect(videos).toHaveLength(PDP_VIDEOS_MAX);
    expect(videos.slice(0, 5).map((v) => v.src)).toEqual(pancake);
    expect(videos[5]).toEqual({ kind: 'video', src: 'https://video.test/c1.mp4', poster: 'https://video.test/c1.jpg' });
  });

  it('không video Pancake: clip giữ thứ tự (mới nhất trước) và dùng ảnh bìa riêng', () => {
    const media = pdpMedia([], undefined, { clips: [clip('new'), clip('old')] });
    expect(media).toEqual([
      { kind: 'video', src: 'https://video.test/new.mp4', poster: 'https://video.test/new.jpg' },
      { kind: 'video', src: 'https://video.test/old.mp4', poster: 'https://video.test/old.jpg' },
    ]);
  });

  it('clip trùng nhau chỉ một ô; địa chỉ không phải http(s) không vào thẻ video', () => {
    const media = pdpMedia([], undefined, { clips: [clip('a'), clip('a'), { mp4Url: 'javascript:alert(1)', posterUrl: 'https://x/p.jpg' }] });
    expect(media).toHaveLength(1);
  });

  it('YouTube (web) vẫn đứng đầu và chung trần', () => {
    const yt = ['https://youtu.be/dQw4w9WgXcQ'];
    const media = pdpMedia([], [...yt, ...pancake], { youtube: true, clips: [clip('c1'), clip('c2')] });
    expect(media.map((m) => m.kind)).toEqual(['youtube', 'video', 'video', 'video', 'video', 'video']);
  });

  it('không truyền clips: như trước', () => {
    expect(pdpMedia([], ['https://c/v.mp4'])).toEqual([{ kind: 'video', src: 'https://c/v.mp4', poster: null }]);
  });
});

describe('pdpMediaIndexOfImage', () => {
  const media = pdpMedia(['https://i/a.jpg', 'https://i/b.jpg'], ['https://i/b.jpg']);
  it('trả vị trí ô ảnh; ô video trùng URL không tính', () => {
    expect(pdpMediaIndexOfImage(media, 'https://i/b.jpg')).toBe(1);
  });
  it('không có ảnh riêng hoặc ảnh ngoài thư viện → -1', () => {
    expect(pdpMediaIndexOfImage(media, null)).toBe(-1);
    expect(pdpMediaIndexOfImage(media, undefined)).toBe(-1);
    expect(pdpMediaIndexOfImage(media, 'https://i/zzz.jpg')).toBe(-1);
  });
});

describe('YouTube trong thư viện', () => {
  const yt = 'https://youtu.be/dQw4w9WgXcQ';
  it('link YouTube không vào thẻ <video>', () => {
    expect(pdpVideoUrls([yt, 'https://c/a.mp4'])).toEqual(['https://c/a.mp4']);
  });
  it('pdpYoutubeIds bỏ trùng mã giữa các dạng link', () => {
    expect(pdpYoutubeIds([yt, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/shorts/aaaaaaaaaaa', 7])).toEqual(['dQw4w9WgXcQ', 'aaaaaaaaaaa']);
  });
  it('web: YouTube đứng trước tệp video, poster là ảnh đầu', () => {
    expect(pdpMedia(['https://i/a.jpg'], ['https://c/v.mp4', yt], { youtube: true })).toEqual([
      { kind: 'image', src: 'https://i/a.jpg' },
      { kind: 'youtube', id: 'dQw4w9WgXcQ', src: 'youtube:dQw4w9WgXcQ', poster: 'https://i/a.jpg' },
      { kind: 'video', src: 'https://c/v.mp4', poster: 'https://i/a.jpg' },
    ]);
  });
  it('Mini (mặc định): bỏ YouTube, giữ tệp video', () => {
    expect(pdpMedia(['https://i/a.jpg'], [yt, 'https://c/v.mp4']).map((m) => m.kind)).toEqual(['image', 'video']);
  });
  it(`tổng ô video không quá ${PDP_VIDEOS_MAX}`, () => {
    const many = [...Array.from({ length: 4 }, (_, i) => `https://youtu.be/aaaaaaaaaa${i}`), ...Array.from({ length: 4 }, (_, i) => `https://c/${i}.mp4`)];
    expect(pdpMedia([], many, { youtube: true })).toHaveLength(PDP_VIDEOS_MAX);
  });
  it('pdpHasVideo và pdpFirstVideoIndex', () => {
    expect(pdpHasVideo([yt], { youtube: false })).toBe(false);
    expect(pdpHasVideo([yt], { youtube: true })).toBe(true);
    expect(pdpFirstVideoIndex(pdpMedia(['https://i/a.jpg', 'https://i/b.jpg'], [yt], { youtube: true }))).toBe(2);
    expect(pdpFirstVideoIndex(pdpMedia(['https://i/a.jpg'], []))).toBe(-1);
  });
});

describe('thư viện ảnh món Thực phẩm Chợ Deli', () => {
  it('chỉ giữ hai ảnh đầu, bỏ ảnh trùng và rỗng', () => {
    expect(chodeliFoodImages(['a', 'a', '', 'b', 'c'])).toEqual(['a', 'b']);
    expect(chodeliFoodImages([])).toEqual([]);
  });
  it('ảnh 1 là ảnh thương mại không nhãn, ảnh 2 là ảnh thực tế có nhãn', () => {
    const m = pdpMedia(['logo', 'kho', 'thừa'], [], { chodeliFood: true, realPhotoBadge: 'Ảnh thực tế' });
    expect(m).toEqual([{ kind: 'image', src: 'logo' }, { kind: 'image', src: 'kho', badge: 'Ảnh thực tế' }]);
  });
  it('món chỉ có một ảnh thì không nhãn; món thường không bị cắt ảnh hay gắn nhãn', () => {
    expect(pdpMedia(['logo'], [], { chodeliFood: true, realPhotoBadge: 'Ảnh thực tế' })).toEqual([{ kind: 'image', src: 'logo' }]);
    expect(pdpMedia(['a', 'b', 'c'], [], { realPhotoBadge: 'Ảnh thực tế' })).toHaveLength(3);
  });
  it('ảnh đầu là ảnh tương đương: nhãn "Hình minh hoạ" chỉ trên ảnh đầu, ảnh thứ hai không được gọi là ảnh thực tế', () => {
    expect(pdpMedia(['mh'], [], { chodeliFood: true, illustrativeBadge: 'Hình minh hoạ' })).toEqual(
      [{ kind: 'image', src: 'mh', badge: 'Hình minh hoạ' }],
    );
    expect(
      pdpMedia(['mh', 'kho'], [], {
        chodeliFood: true,
        realPhotoBadge: 'Ảnh thực tế',
        illustrativeBadge: 'Hình minh hoạ',
      }),
    ).toEqual([
      { kind: 'image', src: 'mh', badge: 'Hình minh hoạ' },
      { kind: 'image', src: 'kho' },
    ]);
  });
});
