// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PublicPlace } from '@tubutree/shared-types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/cam-nang/x' }));

import { articleJsonLd, fetchArticle } from '@/lib/articles';
import { ArticleBody } from './article-body';

const place = (over: Partial<PublicPlace> = {}): PublicPlace => ({
  slug: 'cho-gia-a',
  name: 'Chợ Giả A',
  area: 'Phường 1, Đà Lạt',
  kind: 'Chợ',
  note: 'Nên đi buổi sáng.',
  photoUrl: null,
  openingHours: '6:00 đến 18:00',
  checkedAt: '2026-12-01T02:00:00.000Z',
  stale: false,
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Ch%E1%BB%A3',
  ...over,
});
const BODY = '<p>Mở đầu.</p><p>{{place:cho-gia-a}}</p><p>{{place:khong-co}}</p><p>Kết bài.</p>';
const html = (el: React.ReactElement) => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(el);
  return box;
};

describe('ArticleBody: thẻ địa điểm', () => {
  it('còn hạn: chữ biên tập và nút mở Google Maps ở tab mới, không có dòng ngày kiểm', () => {
    const box = html(<ArticleBody html={BODY} places={[place()]} />);
    const card = box.querySelector('[data-testid="article-place"]')!;
    expect(card.querySelector('h3')!.textContent).toBe('Chợ Giả A');
    expect(card.textContent).toContain('Chợ · Phường 1, Đà Lạt');
    expect(card.textContent).toContain('Giờ mở cửa: 6:00 đến 18:00');
    expect(card.querySelector('[data-testid="article-place-stale"]')).toBeNull();
    const link = card.querySelector('a')!;
    expect(link.textContent).toBe('Mở Google Maps');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(box.querySelectorAll('img')).toHaveLength(0);
  });

  it('quá hạn: hiện ngày kiểm gần nhất theo giờ Việt Nam', () => {
    const box = html(<ArticleBody html={BODY} places={[place({ stale: true, checkedAt: '2026-08-31T18:00:00.000Z' })]} />);
    expect(box.querySelector('[data-testid="article-place-stale"]')!.textContent).toBe('Kiểm gần nhất 01/09/2026');
  });

  it('thẻ lạ, đã xoá hay không có dữ liệu: bỏ cả đoạn, không lộ ngoặc nhọn', () => {
    for (const places of [undefined, [], [place()]]) {
      const box = html(<ArticleBody html={BODY} places={places} />);
      expect(box.textContent).not.toContain('{{');
      expect([...box.querySelector('[data-testid="article-body"]')!.children].filter((c) => c.tagName === 'P').map((c) => c.textContent)).toEqual(['Mở đầu.', 'Kết bài.']);
    }
  });

  it('dữ liệu lạ kèm theo địa điểm (điểm sao, lời đánh giá) không vào HTML máy chủ', () => {
    const dirty = { ...place(), rating: 4.7, reviews: [{ author: 'Khách X', text: 'Tuyệt vời lắm' }] } as PublicPlace;
    const out = renderToStaticMarkup(<ArticleBody html={BODY} places={[dirty]} />);
    expect(out).not.toMatch(/4\.7|Khách X|Tuyệt vời/);
  });
});

describe('trang bài', () => {
  it('JSON-LD không có dữ liệu địa điểm', () => {
    const a = { slug: 'x', title: 'Bài', description: 'Mô tả', coverImage: null, coverAlt: null, publishedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', bodyHtml: BODY, places: [place()] };
    expect(JSON.stringify(articleJsonLd(a))).not.toMatch(/Chợ Giả A|LocalBusiness|"Place"|[rR]ating|[rR]eview/);
  });

  it('web xin bài còn thẻ bằng ?places=cards', async () => {
    const get = vi.fn().mockResolvedValue({});
    await fetchArticle({ get } as never, 'bai-1');
    expect(get).toHaveBeenCalledWith('/articles/bai-1', { query: { places: 'cards' }, anonymous: true });
  });
});
