import { describe, expect, it } from 'vitest';
import { articleReadingMinutes, READING_WORDS_PER_MINUTE } from './article-reader';

const words = (n: number) => Array.from({ length: n }, (_, i) => `từ${i}`).join(' ');

describe('articleReadingMinutes', () => {
  it('tối thiểu 1 phút, kể cả bài rất ngắn hoặc rỗng', () => {
    expect(articleReadingMinutes('')).toBe(1);
    expect(articleReadingMinutes('<p>Ngắn thôi</p>')).toBe(1);
  });
  it('làm tròn LÊN theo số từ ở thân bài (không đếm thẻ HTML)', () => {
    expect(articleReadingMinutes(`<p>${words(READING_WORDS_PER_MINUTE)}</p>`)).toBe(1);
    expect(articleReadingMinutes(`<p>${words(READING_WORDS_PER_MINUTE + 1)}</p>`)).toBe(2);
    expect(articleReadingMinutes(`<h2>Mục</h2><p>${words(READING_WORDS_PER_MINUTE * 3)}</p><ul><li>a</li></ul>`)).toBe(4);
  });
  it('thẻ nguy hiểm và thẻ lạ không làm tăng số từ', () => {
    expect(articleReadingMinutes(`<p>Chữ</p><script>${words(2000)}</script>`)).toBe(1);
  });
});
