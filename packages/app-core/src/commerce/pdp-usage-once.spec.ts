import { describe, expect, it } from 'vitest';
import { parseRichText } from '../rich-text';
import { descriptionGuide, withoutShownUsage } from './pdp-origin';

describe('withoutShownUsage: Cách dùng đã đứng ở đầu khối Chi tiết thì Mô tả không lặp lại', () => {
  const run = (source: string) =>
    withoutShownUsage(parseRichText(source), descriptionGuide(source).usage).map((b) =>
      ('items' in b ? b.items : [b.inlines]).map((i) => i.map((x) => x.text).join('')).join('|'),
    );

  it('dòng "Cách dùng: …" trùng nguyên văn thì bỏ, các dòng khác giữ', () => {
    expect(run('<p>Dùng để: rửa tay.</p><p><strong>Cách dùng:</strong> lấy vừa đủ, xoa đều.</p><p>Dung tích: 10L.</p>')).toEqual(['Dùng để: rửa tay.', 'Dung tích: 10L.']);
  });
  it('tiêu đề đứng riêng rồi danh sách đã hiện đủ: bỏ cả hai', () => {
    expect(run('<h3>Cách dùng</h3><ul><li>Pha loãng.</li><li>Ngâm rau.</li></ul><h3>Bảo quản</h3><p>Nơi khô.</p>')).toEqual(['Bảo quản', 'Nơi khô.']);
  });
  it('đầu khối chỉ hiện được một phần (quá 3 mục, câu bị cắt) thì Mô tả giữ nguyên, không mất chữ', () => {
    expect(run('<h3>Cách dùng</h3><ul><li>Một.</li><li>Hai.</li><li>Ba.</li><li>Bốn.</li></ul>')).toHaveLength(2);
    expect(run(`<p>Cách dùng: ${'xoa đều thật kỹ '.repeat(20)}</p>`)).toHaveLength(1);
  });
  it('chữ thuần nhiều dòng chung một khối (33 món PROD): bỏ đúng dòng Cách dùng, giữ tiêu đề và Bảo quản', () => {
    expect(run('HƯỚNG DẪN SỬ DỤNG & BẢO QUẢN\n• Cách dùng: Dùng trực tiếp.\n• Bảo quản: Đậy kín nắp.')).toEqual(['HƯỚNG DẪN SỬ DỤNG & BẢO QUẢN\n• Bảo quản: Đậy kín nắp.']);
  });
  it('nhãn chỉ là lời dẫn cho danh sách bên dưới: giữ nguyên, không bỏ mất nhãn của danh sách', () => {
    expect(run('<p>Cách dùng: pha theo tỉ lệ sau:</p><ul><li>Rửa rau: 10ml.</li></ul>')).toHaveLength(2);
    expect(run('<p>Cách dùng: pha loãng</p><ul><li>Rửa rau: 10ml.</li></ul>')).toHaveLength(2);
  });
  it('tiêu đề rồi một đoạn, sau đó còn "Lưu ý" trong cùng mục: giữ nguyên để Lưu ý không lạc sang mục trước', () => {
    expect(run('<h3>Cách dùng</h3><p>Lắc đều rồi xịt.</p><p>Lưu ý: tránh mắt.</p>')).toHaveLength(3);
  });
  it('mô tả markdown "## ": mục Hướng dẫn sử dụng đã hiện đủ thì bỏ, mục sau giữ', () => {
    expect(run('## Hướng dẫn sử dụng\nPha 1 nắp.\n\n## Bảo quản & Giao hàng\nNơi khô.').join(' ')).not.toContain('Pha 1 nắp');
  });
  it('đầu khối không hiện Cách dùng thì giữ nguyên', () => {
    expect(withoutShownUsage(parseRichText('<p>Cách dùng: lắc đều.</p>'), null)).toHaveLength(1);
  });
});
