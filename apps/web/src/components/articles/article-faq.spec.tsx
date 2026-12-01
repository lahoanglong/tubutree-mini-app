// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ArticleFaq } from './article-faq';

const ITEMS = [
  { q: 'Ngâm rau bao lâu?', a: 'Khoảng 10 phút rồi xả lại với nước sạch.' },
  { q: 'Có cần rửa lại sau khi ngâm không?', a: 'Có, xả lại dưới vòi nước.' },
  { q: 'Dùng cho trái cây được không?', a: 'Được, cách làm tương tự.' },
];

const html = (el: ReactElement) => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(el);
  return box;
};

describe('ArticleFaq', () => {
  it('mỗi câu hỏi một <details> có <summary> là câu hỏi và trả lời nằm trong cùng khối', () => {
    const box = html(<ArticleFaq items={ITEMS} />);
    const blocks = box.querySelectorAll('details');
    expect(blocks).toHaveLength(3);
    expect(blocks[0]!.querySelector('summary')!.textContent).toBe(ITEMS[0]!.q);
    expect(blocks[0]!.querySelector('p')!.textContent).toBe(ITEMS[0]!.a);
    expect(box.querySelector('h2')!.textContent).toBe('Câu hỏi thường gặp');
    // Cùng `name`: mở một câu thì câu khác tự đóng, như accordion của Mini App.
    expect(new Set([...blocks].map((d) => d.getAttribute('name'))).size).toBe(1);
  });

  it('JSON-LD FAQPage có đủ từng câu hỏi và câu trả lời đang hiện trên trang, không hơn', () => {
    const box = html(<ArticleFaq items={ITEMS} />);
    const ld = JSON.parse(box.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld['@type']).toBe('FAQPage');
    expect(ld.mainEntity).toHaveLength(ITEMS.length);
    expect(ld.mainEntity.map((m: { name: string; acceptedAnswer: { text: string } }) => [m.name, m.acceptedAnswer.text])).toEqual(ITEMS.map((i) => [i.q, i.a]));
  });

  it('chữ có "<" không đóng được thẻ script của JSON-LD', () => {
    const box = html(<ArticleFaq items={[{ q: 'x', a: '</script><b>y</b>' }]} />);
    expect(box.querySelectorAll('script')).toHaveLength(1);
    expect(box.querySelector('b')).toBeNull();
  });

  it('không có câu hỏi: không vẽ gì, không khai FAQPage', () => {
    const box = html(<ArticleFaq items={[]} />);
    expect(box.innerHTML).toBe('');
  });
});
