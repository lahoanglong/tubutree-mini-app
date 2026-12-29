import { describe, expect, it } from 'vitest';
import { wasteRulesLines } from './waste-rules-lines';

const headings = (text: string) => wasteRulesLines(text).filter((l) => l.heading).map((l) => l.text);

describe('wasteRulesLines', () => {
  it('đề mục đánh số ngắn và dòng viết hoa là đề mục, câu thường và gạch đầu dòng thì không', () => {
    const text = 'THỂ LỆ ĐỔI RÁC\n\n1. Chương trình là gì\nTubu Tree nhận rác.\n- Pin đã dùng: dán băng keo.\n2. Rửa sạch rồi gửi.';
    expect(headings(text)).toEqual(['THỂ LỆ ĐỔI RÁC', '1. Chương trình là gì']);
  });

  it('ghép lại đúng nguyên văn', () => {
    const text = 'A\n\n1. B\nc.';
    expect(wasteRulesLines(text).map((l) => l.text).join('\n')).toBe(text);
  });
});
