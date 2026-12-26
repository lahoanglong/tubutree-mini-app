import { describe, expect, it } from 'vitest';
import { parseArticleHtml } from '@tubutree/shared-types';
import { articleLeadProduct } from './article-lead-product';

const p = (slug: string, inStock = true) => ({ slug, inStock });
const lead = (html: string, products: ReturnType<typeof p>[]) => articleLeadProduct(parseArticleHtml(html), products);

describe('articleLeadProduct: thẻ món sau đoạn mở đầu', () => {
  it('món đầu trong danh sách gắn bài, đặt ngay sau đoạn văn đầu tiên', () => {
    expect(lead('<p>Mở đầu.</p><blockquote><p>Tóm tắt</p></blockquote><h2>Mục</h2>', [p('a'), p('b')])).toEqual({ product: p('a'), at: 1 });
  });

  it('món đầu hết hàng thì lấy món còn hàng kế tiếp; hết cả hoặc không gắn món thì không có thẻ', () => {
    expect(lead('<p>x</p>', [p('a', false), p('b')])?.product.slug).toBe('b');
    expect(lead('<p>x</p>', [p('a', false)])).toBeNull();
    expect(lead('<p>x</p>', [])).toBeNull();
  });

  it('ảnh và thẻ địa điểm đứng trước không tính là đoạn mở đầu', () => {
    const before = '<figure><img src="https://img.test/a.jpg" alt=""></figure><p>{{place:cho-ben-thanh}}</p><p>Mở đầu.</p>';
    expect(lead(`${before}<p>Hai.</p>`, [p('a')])?.at).toBe(parseArticleHtml(before).length);
  });

  it('biên tập đã đặt thẻ món trước đề mục đầu: không thêm thẻ thứ hai sát bên; thẻ ở mục sau thì vẫn thêm', () => {
    expect(lead('<p>Mở đầu.</p><p>{{product:b}}</p><h2>Mục</h2>', [p('a')])).toBeNull();
    expect(lead('<p>Mở đầu.</p><h2>Mục</h2><p>{{product:a}}</p>', [p('a')])).toEqual({ product: p('a'), at: 1 });
  });

  it('đoạn chỉ có ảnh (kể cả ảnh có chữ thay thế) không tính là đoạn mở đầu', () => {
    expect(lead('<p><img src="https://img.test/a.jpg" alt="Chậu rau"></p><p>Mở đầu.</p><h2>Mục</h2>', [p('a')])?.at).toBe(2);
    expect(lead('<img src="https://img.test/a.jpg" alt="Chậu rau"><p>Mở <strong>đầu</strong>.</p><h2>Mục</h2>', [p('a')])?.at).toBe(2);
  });

  it('bài mở bằng đề mục: thẻ sau đoạn văn của mục đầu, trừ khi mục đó đã có thẻ của biên tập', () => {
    expect(lead('<h2>M1</h2><p>Chữ</p><h2>M2</h2>', [p('a')])?.at).toBe(2);
    expect(lead('<h2>M1</h2><p>Chữ</p><p>{{product:a}}</p><h2>M2</h2>', [p('a')])).toBeNull();
  });

  it('đoạn văn đầu tiên nằm từ mục thứ hai trở đi: không còn là đoạn mở đầu, không chèn', () => {
    expect(lead('<h2>M1</h2><ul><li>Ý</li></ul><h2>M2</h2><p>Chữ</p>', [p('a')])).toBeNull();
  });

  it('thân bài không có đoạn văn nào: không chèn', () => {
    expect(lead('<h2>Mục</h2><ul><li>Ý</li></ul>', [p('a')])).toBeNull();
  });
});
