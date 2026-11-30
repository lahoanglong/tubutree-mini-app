import { describe, it, expect } from 'vitest';
import { isDirectVideoUrl, youtubeEmbedUrl, youtubeVideoId } from './video-url';

describe('isDirectVideoUrl', () => {
  it.each([
    'https://res.cloudinary.com/demo/video/upload/v1/khoa/bai1.mp4',
    'https://cdn.test/a.WEBM',
    'https://cdn.test/a.mp4?sig=1',
    'https://cdn.test/khoa/bai-1.m4v',
  ])('nhận %s', (u) => expect(isDirectVideoUrl(u)).toBe(true));

  it.each(['https://youtube.com/watch?v=x', 'https://youtu.be/abc', 'https://www.facebook.com/watch/?v=1', 'http://cdn.test/a.mp4', 'https://cdn.test/a.mp4.html', 'javascript:alert(1)', '', 'a.mp4'])(
    'từ chối %s',
    (u) => expect(isDirectVideoUrl(u)).toBe(false),
  );
});

describe('youtubeVideoId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['  http://youtu.be/dQw4w9WgXcQ  ', 'dQw4w9WgXcQ'],
  ])('%s → %s', (u, id) => expect(youtubeVideoId(u)).toBe(id));

  it.each([
    'https://www.youtube.com/@tubu_tree',
    'https://www.youtube.com/playlist?list=PL123',
    'https://www.youtube.com/watch?v=short',
    'https://evil.test/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)//youtu.be/dQw4w9WgXcQ',
    'https://cdn.test/a.mp4',
    '',
  ])('không nhận %s', (u) => expect(youtubeVideoId(u)).toBeNull());
});

describe('youtubeEmbedUrl', () => {
  it('nhúng không cookie, phát trong trang', () => {
    expect(youtubeEmbedUrl('dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1');
  });
});
