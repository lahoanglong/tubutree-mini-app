import { describe, expect, it } from 'vitest';
import { articleHeadings, articleReadingMinutes, articleWordCount, READING_WORDS_PER_MINUTE } from './article-reader';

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
describe('articleHeadings', () => {
  it('chỉ lấy h2, theo thứ tự, id không dấu gạch nối', () => {
    const h = articleHeadings('<h2>Hương liệu có mặt ở đâu</h2><p>x</p><h3>Con</h3><h2>Quy định mới: nói gì?</h2>');
    expect(h).toEqual([
      { id: 'huong-lieu-co-mat-o-dau', text: 'Hương liệu có mặt ở đâu' },
      { id: 'quy-dinh-moi-noi-gi', text: 'Quy định mới: nói gì?' },
    ]);
  });
  it('trùng tên thì thêm hậu tố -2, -3; tên toàn ký hiệu rơi về "muc-N"', () => {
    const h = articleHeadings('<h2>Lưu ý</h2><h2>Lưu ý</h2><h2>Lưu ý</h2><h2>???</h2>');
    expect(h.map((x) => x.id)).toEqual(['luu-y', 'luu-y-2', 'luu-y-3', 'muc-4']);
  });
  it('không có h2: mảng rỗng; h2 rỗng bị bỏ', () => {
    expect(articleHeadings('<p>x</p>')).toEqual([]);
    expect(articleHeadings('<h2>  </h2>')).toEqual([]);
  });
  it('chữ trong thẻ con của h2 vẫn được đọc (strong)', () => {
    expect(articleHeadings('<h2>Mục <strong>đậm</strong></h2>')[0]).toEqual({ id: 'muc-dam', text: 'Mục đậm' });
  });
});

describe('articleWordCount', () => {
  it('đếm chữ khách thấy, không đếm thẻ HTML hay thẻ nguy hiểm; rỗng là 0', () => {
    expect(articleWordCount('')).toBe(0);
    expect(articleWordCount('<h2>Hai từ</h2><p>một hai ba</p><script>x y z w</script>')).toBe(5);
  });
  it('khớp số phút đọc: cùng một cách đếm', () => {
    const n = READING_WORDS_PER_MINUTE * 2 + 1;
    expect(articleWordCount(`<p>${words(n)}</p>`)).toBe(n);
    expect(articleReadingMinutes(`<p>${words(n)}</p>`)).toBe(3);
  });
});
