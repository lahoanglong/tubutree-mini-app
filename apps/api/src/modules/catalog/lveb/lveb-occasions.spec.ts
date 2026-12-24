import { assertCollectionsReadable, assertOccasionPlan, inferFlowerOccasions, planOccasionBackfill, type OccasionPlan } from './lveb-occasions';

/** 60 món thật của gian hoa (tên trên API công khai, bộ sưu tập trên lavieestbelle.vn, đọc ngày 23/12/2026) kèm thẻ dịp do người gán. */
const SAMPLE: readonly (readonly [name: string, collections: readonly string[], tags: readonly string[]])[] = [
  ['With Deepest Sympathy', ['hoa-tuoi', 'ke-hoa-chia-buon'], ['dip-chia-buon']],
  ['Eternal Peace', ['hoa-tuoi', 'ke-hoa-chia-buon'], ['dip-chia-buon']],
  ['Farewell', ['hoa-tuoi', 'ke-hoa-chia-buon'], ['dip-chia-buon']],
  ['Beyond the Veil', ['hoa-tuoi', 'ke-hoa-chia-buon'], ['dip-chia-buon']],

  ['Big Success', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['Best Wishes', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['Prosperity', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['ProsperFlora', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['Blossoming Wealth', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['Blooming Prosperity', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['Rise & Flourish', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['Standing Grace', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['Successful Journey', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],
  ['Floral Triumph', ['hoa-tuoi', 'ke-hoa-chuc-mung'], ['dip-khai-truong']],

  ['Rex the Halls', ['thong-tuoi-noel'], ['dip-noel']],
  ['Embergrove Noel', ['thong-tuoi-noel'], ['dip-noel']],
  ['Rustic Noel', ['thong-tuoi-noel'], ['dip-noel']],
  ['Christmas in Color', ['thong-tuoi-noel'], ['dip-noel']],
  ['Magical Christmas', ['thong-tuoi-noel'], ['dip-noel']],
  ['Xmas Rings', ['thong-tuoi-noel'], ['dip-noel']],
  ['Blue Xmas Tree', ['thong-tuoi-noel'], ['dip-noel']],
  ['Santa’s Special', ['thong-tuoi-noel'], ['dip-noel']],
  ['Winter Wonderland Fir', ['thong-tuoi-noel'], ['dip-noel']],
  ['Forest Poem', ['thong-tuoi-noel'], ['dip-noel']],
  ['Art Effect', ['thong-tuoi-noel'], ['dip-noel']],
  ['Dazzle Dale', ['thong-tuoi-noel'], ['dip-noel']],

  ['Velvet Toast', ['qua-tang', 'set-hoa-qua'], ['dip-sinh-nhat']],
  ['Flora by Candlelight', ['qua-tang', 'set-hoa-qua'], ['dip-sinh-nhat']],
  ['Secret Sillage', ['qua-tang', 'set-hoa-qua'], ['dip-sinh-nhat']],
  ['Ceryneian Stem', ['bo-hoa', 'hoa-tuoi'], ['dip-sinh-nhat']],
  ['Eliza Wren', ['bo-hoa', 'hoa-tuoi'], ['dip-sinh-nhat']],
  ['Fleur d\'Oranger', ['bo-hoa', 'hoa-tuoi'], ['dip-sinh-nhat']],
  ['Peony Whisper', ['bo-hoa'], ['dip-sinh-nhat']],
  ['Joyful Jubilee', ['bo-hoa'], ['dip-sinh-nhat']],
  ['Elise Winter', ['bo-hoa', 'hoa-tuoi'], ['dip-sinh-nhat']],
  ['Letters to You', ['bo-hoa', 'bo-suu-tap', 'hoa-hong-ecuador'], ['dip-sinh-nhat']],
  ['Ciel Rosé', ['bo-suu-tap', 'gio-hoa', 'hoa-hong-ecuador', 'hoa-tuoi'], ['dip-sinh-nhat']],
  ['Timeless Rose', ['bo-suu-tap', 'hoa-hong-ecuador'], ['dip-sinh-nhat']],
  ['Wild Devotion', ['bo-suu-tap', 'hoa-hong-ecuador'], ['dip-sinh-nhat']],
  ['Mist Valley', ['bo-suu-tap', 'hoa-hong-ecuador'], ['dip-sinh-nhat']],

  ['Bình Yên', ['hoa-tuoi', 'lan-ho-diep'], []],
  ['Khởi Phát', ['hoa-tuoi', 'lan-ho-diep'], []],
  ['Thanh Xuân', ['hoa-tuoi', 'lan-ho-diep'], []],
  ['Hồ Điệp Phú Quý', ['hoa-tuoi', 'lan-ho-diep'], []],
  ['Ngọc Khai Xuân', ['lan-nu-hoang'], []],
  ['Bách Niên Hảo', ['lan-nu-hoang'], []],
  ['Wedding Bells', ['hoa-cuoi', 'hoa-tuoi'], []],
  ['Eternal Grace', ['hoa-cuoi', 'hoa-tuoi'], []],
  ['Proud Moment', ['hoa-tot-nghiep', 'hoa-tuoi'], []],
  ['Harvest Moon', ['bo-suu-tap', 'hoa-trung-thu'], []],
  ['Raindrop Bloom', ['bo-suu-tap', 'hoa-ngay-mua'], []],
  ['Crimson Driftwood', ['lua-hoa'], []],
  ['Nến Candleholic Tết 2026', ['nen', 'qua-tang'], []],
  ['Nến Candleholic Tis The Season', ['nen', 'qua-tang'], []],
  ['Nến Candleholic Under the Mistletoe', ['nen', 'qua-tang'], []],
  ['Nước Hoa Thơmore Kiều', ['nuoc-hoa', 'qua-tang'], []],
  ['Nước hoa tóc Muse De Mai 30ml', ['nuoc-hoa-toc', 'qua-tang'], []],
  ['Nước hoa vải The Joy Tea Time', ['nuoc-hoa-vai', 'qua-tang'], []],
  ['Tinh dầu The Joy Fleur de Vie', ['qua-tang', 'tinh-dau'], []],
  ['Rượu LaRuVie cam sành', ['qua-tang', 'ruou'], []],
];

describe('inferFlowerOccasions', () => {
  it('bộ mẫu có đúng 60 tên thật, không trùng', () => {
    expect(SAMPLE).toHaveLength(60);
    expect(new Set(SAMPLE.map(([name]) => name)).size).toBe(60);
  });

  it.each(SAMPLE.map(([name, collectionSlugs, tags]) => ({ name, collectionSlugs, tags })))('$name → $tags', ({ name, collectionSlugs, tags }) => {
    const r = inferFlowerOccasions({ name, collectionSlugs });
    expect(r.tags).toEqual(tags);
    expect(r.blank === null).toBe(tags.length > 0);
  });

  it('hoa chia buồn không bao giờ kèm dịp vui, dù bộ sưu tập hay tên có dấu hiệu dịp vui', () => {
    const mixed = ['ke-hoa-chia-buon', 'bo-hoa', 'ke-hoa-chuc-mung', 'thong-tuoi-noel'];
    expect(inferFlowerOccasions({ name: 'Farewell Noel Tết', collectionSlugs: mixed })).toMatchObject({ tags: ['dip-chia-buon'], display: ['Chia buồn'] });
    for (const name of ['Kệ hoa chia buồn', 'Kệ hoa kính viếng', 'Deepest Condolences', 'With Deepest Sympathy', 'Hoa tang lễ', 'Kệ Chia-Buồn', 'Kệ chia  buồn', 'Hoa chia buon', 'Kệ hoa đám ma', 'Vòng hoa tang', 'Kệ hoa chia buồn'.normalize('NFD')])
      expect(inferFlowerOccasions({ name, collectionSlugs: ['bo-hoa'] })).toMatchObject({ tags: ['dip-chia-buon'], display: ['Chia buồn'] });
  });

  it('nến, nước hoa, tinh dầu, rượu không phải hoa: để trống, dịp theo tên chỉ là gợi ý cho người duyệt', () => {
    expect(inferFlowerOccasions({ name: 'Nến Candleholic Tết 2026', collectionSlugs: ['nen'] })).toMatchObject({ tags: [], blank: 'NOT_FLOWER', hint: ['dip-tet'] });
    expect(inferFlowerOccasions({ name: 'Mùi hương Noel', collectionSlugs: ['nen'] })).toMatchObject({ tags: [], blank: 'NOT_FLOWER', hint: ['dip-noel'] });
    expect(inferFlowerOccasions({ name: 'Rượu vang', collectionSlugs: ['set-hoa-qua'] }).tags).toEqual([]);
  });

  it('dịp ngoài bộ lọc (cưới, tốt nghiệp, trung thu) để trống và nói rõ lý do', () => {
    for (const c of ['hoa-cuoi', 'hoa-tot-nghiep', 'hoa-trung-thu']) expect(inferFlowerOccasions({ name: 'Newlywed', collectionSlugs: [c, 'hoa-tuoi'] })).toMatchObject({ tags: [], blank: 'OTHER_OCCASION' });
  });

  it('từ gần giống trong tên không bị nhận nhầm', () => {
    for (const name of ['Hoa Noelle', 'Hoa Tetra', 'Eternal Grace', 'Santana']) expect(inferFlowerOccasions({ name, collectionSlugs: ['hoa-tuoi'] }).tags).toEqual([]);
  });
});

describe('planOccasionBackfill', () => {
  const products = SAMPLE.map(([name], i) => ({ slug: `lveb-m${i}`, name }));
  const collections = [...new Set(SAMPLE.flatMap(([, c]) => c))].map((slug) => ({ slug, productSlugs: SAMPLE.flatMap(([, c], i) => (c.includes(slug) ? [`m${i}`] : [])) }));
  const plan = (tagged: Record<string, string[]> = {}): OccasionPlan => planOccasionBackfill({ products, collections, tagged: new Map(Object.entries(tagged)) });

  it('mỗi món vào đúng một chỗ: thêm, đã có, để trống hoặc xung đột', () => {
    const p = plan();
    expect(p.add.length + p.blank.length + p.unchanged + p.conflicts.length).toBe(products.length);
    expect(p.countByTag).toEqual({ 'dip-sinh-nhat': 14, 'dip-khai-truong': 10, 'dip-tet': 0, 'dip-chia-buon': 4, 'dip-noel': 12 });
  });

  it('chạy lại sau khi đã ghi: không còn gì để thêm', () => {
    const first = plan();
    const tagged: Record<string, string[]> = {};
    for (const a of first.add) for (const t of a.add) (tagged[t] ??= []).push(a.slug);
    const second = plan(tagged);
    expect(second.add).toEqual([]);
    expect(second.conflicts).toEqual([]);
    expect(second.countByTag).toEqual(first.countByTag);
  });

  it('không phụ thuộc thứ tự đầu vào', () => {
    expect(planOccasionBackfill({ products: [...products].reverse(), collections: [...collections].reverse(), tagged: new Map() })).toEqual(plan());
  });

  it('món đang mang thẻ ngược nhóm (người gắn tay) thì không thêm, đưa vào danh sách xung đột', () => {
    const sympathy = products.find((p) => p.name === 'With Deepest Sympathy')!.slug;
    const happy = products.find((p) => p.name === 'Big Success')!.slug;
    const p = plan({ 'dip-sinh-nhat': [sympathy], 'dip-chia-buon': [happy] });
    expect(p.conflicts.map((c) => c.slug).sort()).toEqual([sympathy, happy].sort());
    expect(p.add.some((a) => a.slug === sympathy || a.slug === happy)).toBe(false);
  });
});

describe('assertCollectionsReadable', () => {
  const full = [{ slug: 'ke-hoa-chia-buon', productSlugs: ['a'] }, { slug: 'bo-hoa', productSlugs: ['b'] }, { slug: 'qua-tang-nghe-thuat', productSlugs: [] }];
  it('đọc trọn thì qua; bộ sưu tập không liên quan tới dịp được phép trống', () => expect(() => assertCollectionsReadable(full, [])).not.toThrow());
  it.each<[string, Parameters<typeof assertCollectionsReadable>]>([
    ['một trang lỗi', [full, [{ url: 'https://lavieestbelle.vn/collections/nen', reason: 'HTTP 503' }]]],
    ['bộ sưu tập dịp trả trống', [[full[0]!, { slug: 'bo-hoa', productSlugs: [] }], []]],
    ['không còn bộ sưu tập chia buồn', [[full[1]!], []]],
  ])('dừng khi %s', (_n, args) => expect(() => assertCollectionsReadable(...args)).toThrow('không lập kế hoạch'));
});

describe('assertOccasionPlan (tệp đã duyệt)', () => {
  const ok = [{ slug: 'lveb-a', name: 'A', add: ['dip-sinh-nhat', 'dip-noel'] }];
  it('nhận tệp đúng khuôn', () => expect(assertOccasionPlan({ add: ok })).toEqual(ok));
  it.each<[string, unknown]>([
    ['không phải đối tượng', null],
    ['thiếu add', {}],
    ['món ngoài gian hoa', { add: [{ slug: 'nuoc-rua-chen', name: 'x', add: ['dip-noel'] }] }],
    ['thẻ lạ', { add: [{ slug: 'lveb-a', name: 'x', add: ['hoa-tuoi-hcm'] }] }],
    ['không có thẻ', { add: [{ slug: 'lveb-a', name: 'x', add: [] }] }],
    ['trùng món', { add: [...ok, ...ok] }],
    ['tên chia buồn mà gắn dịp vui', { add: [{ slug: 'lveb-a', name: 'With Deepest Sympathy', add: ['dip-sinh-nhat'] }] }],
    ['chia buồn kèm dịp vui', { add: [{ slug: 'lveb-a', name: 'x', add: ['dip-chia-buon', 'dip-sinh-nhat'] }] }],
  ])('từ chối: %s', (_n, file) => expect(() => assertOccasionPlan(file)).toThrow());
});
