import { describe, expect, it } from 'vitest';
import { stripUnreferencedTestIds } from './build-strip-testids';

describe('stripUnreferencedTestIds', () => {
  const ref = 'await page.getByTestId("kept-id").click(); locator(\'[data-testid=also-kept]\')';

  it('bỏ thuộc tính tĩnh không ai nhắc tới', () => {
    expect(stripUnreferencedTestIds('<div className="a" data-testid="gone-id">x</div>', ref)).toBe('<div className="a">x</div>');
    expect(stripUnreferencedTestIds("<Box data-testid={'gone-id'} />", ref)).toBe('<Box />');
  });

  it('giữ thuộc tính có nơi nhắc, kể cả khi viết trong selector', () => {
    const src = '<div data-testid="kept-id"><i data-testid="also-kept" /></div>';
    expect(stripUnreferencedTestIds(src, ref)).toBe(src);
  });

  it('giữ id bắt đầu bằng tiền tố mà spec ghép giá trị sau nó', () => {
    const r = 'getByTestId(`mini-play-row-${id}`) [data-testid^="daily-row-"]';
    const src = '<a data-testid="mini-play-row-quiz" /><b data-testid="daily-row-x" /><c data-testid="gone-id" />';
    expect(stripUnreferencedTestIds(src, r)).toBe('<a data-testid="mini-play-row-quiz" /><b data-testid="daily-row-x" /><c />');
  });

  it('hiểu đúng ba kiểu selector: bắt đầu, kết thúc, chứa; bỏ tiền tố ngắn nhiễu', () => {
    const r = '[data-testid$="hit-area"] [data-testid*="qr"] x = `s${a}`';
    const src = '<a data-testid="card-hit-area" /><b data-testid="vietqr-img" /><c data-testid="sale-x" />';
    expect(stripUnreferencedTestIds(src, r)).toBe('<a data-testid="card-hit-area" /><b data-testid="vietqr-img" /><c />');
  });

  it('không đụng giá trị động', () => {
    const src = '<li data-testid={`row-${id}`} data-testid={id} />';
    expect(stripUnreferencedTestIds(src, ref)).toBe(src);
  });

  it('thuộc tính cuối thẻ tự đóng vẫn gọn', () => {
    expect(stripUnreferencedTestIds('<img src={s} data-testid="gone-id"/>', ref)).toBe('<img src={s}/>');
  });
});
