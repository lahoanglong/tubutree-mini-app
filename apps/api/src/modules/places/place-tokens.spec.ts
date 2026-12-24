import { articleClaimReport, type PublicPlace } from '@tubutree/shared-types';
import { hasPlaceToken, placeSlugsIn, renderPlaceTokens } from './place-tokens';

const place = (slug: string, over: Partial<PublicPlace> = {}): PublicPlace => ({
  slug,
  name: `Chợ ${slug}`,
  area: 'Phường 1, Đà Lạt',
  kind: 'Chợ nông sản',
  note: 'Rau <tươi> & rẻ.',
  photoUrl: null,
  openingHours: '5:00 đến 17:00',
  checkedAt: '2026-12-20T03:00:00.000Z',
  stale: false,
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=x',
  ...over,
});
const map = (...ps: PublicPlace[]) => new Map(ps.map((p) => [p.slug, p]));

describe('thẻ {{place:slug}} trong thân bài', () => {
  it('đọc slug không trùng, bỏ slug sai khuôn', () => {
    expect(placeSlugsIn('<p>{{place:a}}</p><p>{{place:b-2}}</p><p>{{place:a}}</p><p>{{place:Sai Khuôn}}</p>')).toEqual(['a', 'b-2']);
    expect(hasPlaceToken('<p>{{product:a}}</p>')).toBe(false);
  });

  it('chế độ thẻ: giữ thẻ có địa điểm, bỏ thẻ lạ, sai khuôn và thẻ nằm giữa câu', () => {
    const html = renderPlaceTokens('<p>Đầu</p><p>{{place:a}}</p><p>{{place:la}}</p><p>{{place:Sai Khuôn}}</p><p>xem {{place:a}} nhé</p>', map(place('a')), 'cards');
    expect(html).toContain('<p>{{place:a}}</p>');
    expect(html.match(/\{\{place:/g)).toHaveLength(1);
    expect(html).toContain('xem  nhé');
    expect(html).toContain('Đầu');
  });

  it('chế độ chữ (Mini App, web cũ): thành chữ biên tập, thoát HTML, không còn ngoặc nhọn', () => {
    const html = renderPlaceTokens('<p>{{place:a}}</p><p>{{place:la}}</p>', map(place('a')), 'text');
    expect(html).not.toContain('{{');
    expect(html).toContain('<h3>Chợ a</h3>');
    expect(html).toContain('Rau &lt;tươi&gt; &amp; rẻ.');
    expect(html).toContain('Giờ mở cửa: 5:00 đến 17:00');
    expect(html).not.toContain('Kiểm gần nhất');
    expect(html).not.toContain('google.com');
  });

  it('quá hạn kiểm: chữ có ngày kiểm gần nhất theo giờ Việt Nam', () => {
    const html = renderPlaceTokens('<p>{{place:a}}</p>', map(place('a', { stale: true, checkedAt: '2026-09-01T18:00:00.000Z' })), 'text');
    expect(html).toContain('Kiểm gần nhất 02/09/2026');
  });

  it.each(['<p>{{place:a}</p>', '<p>{{ place:a}}</p>', '<p>{{Place:a}}</p>', '<p>{{place: a</p>', '<ul><li>{{place:a}}</li></ul>', '<p>{{place:a}} {{place:a}}</p>'])('thẻ gõ sai hay đặt sai chỗ không lộ ngoặc nhọn: %s', (bad) => {
    expect(hasPlaceToken(bad)).toBe(true);
    for (const mode of ['cards', 'text'] as const) expect(renderPlaceTokens(`<p>Đầu bài</p>${bad}<p>Cuối bài</p>`, map(place('a')), mode)).not.toMatch(/[{}]/);
  });

  it('slug địa điểm trong thẻ không bị quét như chữ của bài', () => {
    const report = articleClaimReport({ title: 'Bài', description: 'Mô tả.', bodyHtml: '<p>{{place:cua-hang-dau-tay-da-lat}}</p><p>Món này chữa ho.</p>' });
    expect(report.block.map((b) => b.sentence)).toEqual(['Món này chữa ho.']);
  });

  it('thẻ sản phẩm và phần còn lại của bài giữ nguyên', () => {
    const html = renderPlaceTokens('<h2>Mục</h2><p>{{product:x}}</p><p>{{place:la}}</p>', map(), 'text');
    expect(html).toContain('<h2>Mục</h2>');
    expect(html).toContain('{{product:x}}');
  });
});
