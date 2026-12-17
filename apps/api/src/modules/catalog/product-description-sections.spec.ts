import { composeDescriptionSections, draftDescriptionSections, parseDescriptionSections, plainDescription } from '@tubutree/shared-types';

describe('product description sections', () => {
  it('compose rồi parse trả lại đúng 5 mục', () => {
    const text = composeDescriptionSections({
      highlights: 'Sạch', ingredients: 'Bồ hòn', usage: 'Pha loãng', storage: 'Nơi khô', faq: [{ q: 'Có độc không?', a: 'Không.' }],
    });
    expect(parseDescriptionSections(text)).toEqual({
      highlights: 'Sạch', ingredients: 'Bồ hòn', usage: 'Pha loãng', storage: 'Nơi khô', faq: [{ q: 'Có độc không?', a: 'Không.' }],
    });
  });
  it('chuỗi thường hoặc HTML trả null (vẽ như cũ)', () => {
    expect(parseDescriptionSections('<p>Mô tả</p>')).toBeNull();
    expect(parseDescriptionSections('Mô tả thường\n## Điểm nổi bật\nChỉ một mục')).toBeNull();
    expect(parseDescriptionSections(null)).toBeNull();
  });
  it('mục thiếu thì rỗng, FAQ nhiều dòng và CRLF vẫn đọc được', () => {
    const s = parseDescriptionSections('## Điểm nổi bật\r\nA\r\n## Hỏi đáp\r\nHỏi: Một?\r\nĐáp: Hai\r\nba.\r\n')!;
    expect(s.usage).toBe('');
    expect(s.faq).toEqual([{ q: 'Một?', a: 'Hai ba.' }]);
  });
  it('plainDescription bỏ thẻ HTML', () => {
    expect(plainDescription('<p>A&nbsp;b</p><ul><li>c</li></ul>')).toBe('A b\nc');
  });
  it('draft không đụng mô tả đã có cấu trúc', () => {
    const done = composeDescriptionSections({ highlights: 'A', usage: 'B' });
    expect(draftDescriptionSections({ name: 'X', description: done })).toBe(done);
  });
});
