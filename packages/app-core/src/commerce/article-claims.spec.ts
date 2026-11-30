import { describe, expect, it } from 'vitest';
import { articleClaimLevels, articleClaimTexts } from '@tubutree/shared-types';

describe('articleClaimLevels', () => {
  it('chặn câu có chữ "chữa"', () => {
    expect(articleClaimLevels('Nước này giúp chữa nứt da tay.').block).toHaveLength(1);
  });

  it('"vi khuẩn" chỉ cảnh báo, không chặn', () => {
    const r = articleClaimLevels('Rau củ có thể còn vi khuẩn từ đất, nên rửa kỹ.');
    expect(r.block).toEqual([]);
    expect(r.warn).toContain('vi khuẩn');
  });

  it('"an toàn" chỉ cảnh báo, không chặn', () => {
    const r = articleClaimLevels('Chọn nước rửa chén an toàn cho da tay.');
    expect(r.block).toEqual([]);
    expect(r.warn).toContain('an toàn');
  });

  it('chặn so sánh hơn tuyệt đối', () => {
    expect(articleClaimLevels('Sản phẩm tốt nhất thị trường.').block).toHaveLength(1);
  });

  it('"giá trị" không phải "trị" y tế', () => {
    expect(articleClaimLevels('Giá trị dinh dưỡng của sữa hạt.').block).toEqual([]);
  });

  it('chữ "trị" đứng riêng bị chặn', () => {
    expect(articleClaimLevels('Dùng để trị gàu.').block).toHaveLength(1);
  });

  it('một câu có cả chữ chặn lẫn chữ cảnh báo thì chỉ chặn, không cảnh báo câu đó', () => {
    const r = articleClaimLevels('Nước này chữa dị ứng. Rau có vi khuẩn.');
    expect(r.block).toEqual(['Nước này chữa dị ứng.']);
    expect(r.warn).toEqual(['vi khuẩn']);
  });

  it('nhiều chữ cảnh báo: chữ thường, không trùng, theo thứ tự xuất hiện', () => {
    const r = articleClaimLevels('Rau ngâm đúng cách giúp giảm dị ứng da tay và an toàn hơn.');
    expect(r.block).toEqual([]);
    expect(r.warn).toContain('dị ứng');
    expect(r.warn).toContain('an toàn');
    expect(r.warn.indexOf('dị ứng')).toBeLessThan(r.warn.indexOf('an toàn'));

    const dup = articleClaimLevels('An toàn là trên hết. Chọn đồ AN TOÀN và lành tính.');
    expect(dup.warn).toEqual(['an toàn', 'lành tính']);
  });

  it('cắt câu bị chặn ở 120 ký tự', () => {
    const [s] = articleClaimLevels(`Chữa ${'rất '.repeat(60)}hiệu quả.`).block;
    expect(s).toHaveLength(120);
    expect(s.endsWith('…')).toBe(true);
  });

  it('chữ sạch và chuỗi rỗng không có gì', () => {
    expect(articleClaimLevels('Rửa rau dưới vòi nước chảy trước khi nấu.')).toEqual({ block: [], warn: [] });
    expect(articleClaimLevels('')).toEqual({ block: [], warn: [] });
  });

  it('gọi lặp lại cho cùng kết quả (không giữ lastIndex của regex dùng chung)', () => {
    const a = articleClaimLevels('Rau có vi khuẩn. Nước này chữa nứt da.');
    const b = articleClaimLevels('Rau có vi khuẩn. Nước này chữa nứt da.');
    expect(b).toEqual(a);
  });
});

describe('articleClaimTexts', () => {
  it('gắn tên trường cho câu bị chặn: FAQ có "điều trị" thì field là faq', () => {
    const r = articleClaimTexts([
      { field: 'title', text: 'Mẹo rửa rau' },
      { field: 'faq', text: 'Có điều trị được không?' },
    ]);
    expect(r.block[0].field).toBe('faq');
    expect(r.block[0].sentence).toBe('Có điều trị được không?');
  });

  it('gộp cảnh báo của mọi trường, không trùng, theo thứ tự trường', () => {
    const r = articleClaimTexts([
      { field: 'body', text: 'Rau có vi khuẩn.' },
      { field: 'faq', text: 'Có an toàn không? Vi khuẩn có hết không?' },
    ]);
    expect(r.block).toEqual([]);
    expect(r.warn).toEqual(['vi khuẩn', 'an toàn']);
  });

  it('câu chặn dài cũng cắt 120 ký tự', () => {
    const r = articleClaimTexts([{ field: 'body', text: `Chữa ${'rất '.repeat(60)}hiệu quả.` }]);
    expect(r.block[0].sentence).toHaveLength(120);
  });

  it('danh sách rỗng', () => {
    expect(articleClaimTexts([])).toEqual({ block: [], warn: [] });
  });
});
