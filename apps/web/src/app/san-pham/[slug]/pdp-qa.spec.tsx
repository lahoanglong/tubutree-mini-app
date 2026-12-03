// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ProductQuestionItem, ProductQuestions } from '@tubutree/app-core/api/product-questions';
import { render, type Rendered } from '@/test-utils/dom';
import { headingLevels, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { PdpQa } from './pdp-qa';

// "Hỏi đáp" ở trang sản phẩm: ẩn hẳn khi cờ tắt hay chưa câu nào có trả lời; hiện tối đa 3 câu (tiêu đề mở bài, một câu trả lời, nhãn Chuyên gia,
// "N câu trả lời" khi nhiều hơn một), không có tên người hỏi, và MỘT hành động chính "Đặt câu hỏi" kèm món đã chọn sẵn.

const item = (n: number, over: Partial<ProductQuestionItem> = {}): ProductQuestionItem => ({
  id: `post-${n}`,
  title: `Câu hỏi số ${n}?`,
  body: `Nội dung câu hỏi số ${n}`,
  createdAt: '2026-11-20T03:00:00.000Z',
  answerCount: 1,
  answer: { body: `Trả lời số ${n}.`, badge: null, createdAt: '2026-11-20T04:00:00.000Z' },
  ...over,
});
const data = (items: ProductQuestionItem[], over: Partial<ProductQuestions> = {}): ProductQuestions => ({ enabled: true, total: items.length, items, ...over });

let mounted: Rendered[] = [];
const mount = (q: ProductQuestions | undefined) => {
  const r = render(<PdpQa data={q} productSlug="nuoc-rua-chen" productName="Nước rửa chén Bồ kết" />);
  mounted.push(r);
  return r.container;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('PdpQa', () => {
  it('cờ tắt, rỗng, API bản cũ hay lỗi (undefined): không vẽ gì, kể cả nút "Đặt câu hỏi"', () => {
    for (const q of [data([item(1)], { enabled: false }), data([]), undefined, { items: [item(1)] } as unknown as ProductQuestions]) {
      const c = mount(q);
      expect(c.innerHTML, JSON.stringify(q)).toBe('');
    }
  });

  it('hiện đúng 3 câu dù API đưa nhiều hơn; mỗi câu là MỘT link tới bài bao cả tiêu đề lẫn câu trả lời', () => {
    const c = mount(data([item(1), item(2), item(3), item(4), item(5)]));
    const rows = Array.from(c.querySelectorAll('[data-testid="pdp-qa-item"]'));
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.querySelectorAll('a').length)).toEqual([1, 1, 1]);
    expect(rows.map((r) => r.querySelector('a')?.getAttribute('href'))).toEqual(['/cong-dong/post-1', '/cong-dong/post-2', '/cong-dong/post-3']);
    rows.forEach((r, i) => {
      const a = r.querySelector('a')!;
      expect(a.textContent).toContain(`Câu hỏi số ${i + 1}?`);
      expect(a.textContent).toContain(`Trả lời số ${i + 1}.`);
      expect(a.querySelector('a, button, input, select, textarea, [role="button"]')).toBeNull();
    });
    expect(rows.map((r) => r.querySelector('p')?.textContent)).toEqual(['Trả lời số 1.', 'Trả lời số 2.', 'Trả lời số 3.']);
    expect(c.textContent).not.toContain('Câu hỏi số 4');
  });

  it('nhãn Chuyên gia và "N câu trả lời" nằm trong cùng link của câu (chạm đâu trong hàng cũng mở bài)', () => {
    const c = mount(data([item(1, { answerCount: 3, answer: { body: 'Dạ được ạ.', badge: 'EXPERT', createdAt: '2026-11-20T04:00:00.000Z' } })]));
    const a = c.querySelector('[data-testid="pdp-qa-item"] a')!;
    expect(a.textContent).toContain('Chuyên gia Tubu');
    expect(a.textContent).toContain('3 câu trả lời');
  });

  it('tiêu đề khối là "Hỏi đáp" (một h2) và id bài được mã hoá trong link', () => {
    const c = mount(data([item(1, { id: 'a/b c' })]));
    const h2 = c.querySelectorAll('h2');
    expect(h2).toHaveLength(1);
    expect(h2[0]!.textContent).toBe('Hỏi đáp');
    expect(c.querySelector('section')?.getAttribute('aria-labelledby')).toBe(h2[0]!.id);
    expect(c.querySelector('[data-testid="pdp-qa-item"] a')?.getAttribute('href')).toBe('/cong-dong/a%2Fb%20c');
  });

  it('nhãn "Chuyên gia Tubu" chỉ khi nhân viên trả lời; "N câu trả lời" chỉ khi nhiều hơn một', () => {
    const c = mount(
      data([
        item(1, { answer: { body: 'Dạ được ạ.', badge: 'EXPERT', createdAt: '2026-11-20T04:00:00.000Z' } }),
        item(2, { answerCount: 4 }),
        item(3),
      ]),
    );
    const rows = Array.from(c.querySelectorAll('[data-testid="pdp-qa-item"]'));
    expect(rows[0]!.textContent).toContain('Chuyên gia Tubu');
    expect(rows[0]!.textContent).not.toContain('câu trả lời');
    expect(rows[1]!.textContent).toContain('4 câu trả lời');
    expect(rows[1]!.textContent).not.toContain('Chuyên gia');
    expect(rows[2]!.textContent).not.toMatch(/Chuyên gia|câu trả lời/);
    expect(c.textContent?.match(/Chuyên gia Tubu/g)).toHaveLength(1);
  });

  it('không có tên người hỏi hay người trả lời, kể cả khi API lỡ kèm trường tác giả', () => {
    const leaky = { ...item(1), author: 'Lan Anh', user: { fullName: 'Minh Tâm' }, answer: { body: 'Được.', badge: null, createdAt: 'x', author: 'Hoa Mai' } } as unknown as ProductQuestionItem;
    const c = mount(data([leaky]));
    expect(c.textContent).not.toMatch(/Lan Anh|Minh Tâm|Hoa Mai/);
  });

  it('MỘT hành động chính: "Đặt câu hỏi" tới Cộng đồng kèm slug và tên món (mã hoá)', () => {
    const c = mount(data([item(1), item(2)]));
    const ask = Array.from(c.querySelectorAll('a')).filter((a) => a.textContent === 'Đặt câu hỏi');
    expect(ask).toHaveLength(1);
    expect(ask[0]!.getAttribute('href')).toBe(`/cong-dong?hoi=nuoc-rua-chen&hoiTen=${encodeURIComponent('Nước rửa chén Bồ kết')}`);
    expect(c.querySelectorAll('button')).toHaveLength(0);
    const url = new URL(ask[0]!.getAttribute('href')!, 'https://x.test');
    expect(url.searchParams.get('hoi')).toBe('nuoc-rua-chen');
    expect(url.searchParams.get('hoiTen')).toBe('Nước rửa chén Bồ kết');
  });

  it('câu thiếu tiêu đề hoặc thiếu chữ trả lời không được vẽ; hết câu hợp lệ thì khối ẩn', () => {
    const c = mount(data([item(1, { title: '  ' }), item(2, { answer: { body: ' ', badge: null, createdAt: 'x' } }), item(3)]));
    expect(c.querySelectorAll('[data-testid="pdp-qa-item"]')).toHaveLength(1);
    expect(c.textContent).toContain('Câu hỏi số 3?');
    const none = mount(data([item(1, { title: '' })]));
    expect(none.innerHTML).toBe('');
  });

  it('truy cập: mọi link cao tối thiểu 44px (min-h-11) và có tên, khối chỉ có một tiêu đề h2', () => {
    const c = mount(data([item(1), item(2), item(3)]));
    const links = Array.from(c.querySelectorAll('a'));
    expect(links).toHaveLength(4);
    expect(links.filter((a) => !/\bmin-h-11\b/.test(a.className)).map((a) => a.textContent)).toEqual([]);
    expect(smallTouchTargets(c, { links: true })).toEqual([]);
    expect(links.filter((a) => !a.textContent?.trim()).length).toBe(0);
    expect(unnamedControls(c)).toEqual([]);
    expect(headingLevels(c)).toEqual([2]);
  });
});
