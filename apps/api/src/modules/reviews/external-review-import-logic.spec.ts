import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ImportExternalReviewItemDto, ImportExternalReviewsDto } from './dto/review.dto';
import { EXTERNAL_REVIEW_IMPORT_MAX, externalReviewKey } from './external-review';
import { adaptGenericCsv, adaptShopeeComments, chunkForImport, cleanImages, parseCsv, parseRating, toIsoDate, type AdapterOptions } from './external-review-import-logic';

const OPTS: AdapterOptions = {
  source: 'SHOPEE',
  shopName: 'Tubu Tree Official',
  productMap: { '111:222': { sku: 'DG-250' }, '333': { productSlug: 'dau-goi-bo-ket' } },
};
const IMG = 'https://down-vn.img.susercontent.com/file/abc123';

const shopeeFixture = {
  response: {
    item_comment_list: [
      { comment_id: 9001, order_sn: '2601AB12CD34EF', item_id: 111, model_id: 222, comment: 'Dùng rất ổn, thơm nhẹ', rating_star: 5, create_time: 1796400000, buyer_username: 'n***a', model_name: 'Chai 250ml', media: { image_url_list: [IMG, 'https://evil.example.com/x.jpg'], video_url_list: [] } },
      { comment_id: 9002, item_id: 333, model_id: 0, comment: '', rating_star: 1, create_time: 1796400100, buyer_username: 'k***b', media: null },
      { comment_id: 9003, item_id: 999, model_id: 0, comment: 'tin chưa ánh xạ', rating_star: 4, create_time: 1796400200, buyer_username: 'x' },
      { item_id: 111, model_id: 222, comment: 'thiếu id', rating_star: 5 },
      { comment_id: 9005, item_id: 111, model_id: 222, comment: 'sao hỏng', rating_star: 0 },
    ],
    more: false,
  },
};

describe('adapter Shopee get_comment (TB-80)', () => {
  it('ra đúng dòng DTO, kể cả 1 sao và đánh giá không có chữ; dòng hỏng vào issues kèm lý do', () => {
    const r = adaptShopeeComments(shopeeFixture, OPTS);
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toEqual({
      sku: 'DG-250',
      source: 'SHOPEE',
      sourceShopName: 'Tubu Tree Official',
      externalReviewId: '9001',
      externalAuthorName: 'n***a',
      rating: 5,
      comment: 'Dùng rất ổn, thơm nhẹ',
      images: [IMG],
      variantLabel: 'Chai 250ml',
      externalOrderSn: '2601AB12CD34EF',
      externalReviewedAt: new Date(1796400000 * 1000).toISOString(),
    });
    expect(r.items[1]).toMatchObject({ productSlug: 'dau-goi-bo-ket', rating: 1, comment: '' });
    expect(r.issues.map((i) => i.line)).toEqual([3, 4, 5]);
    expect(r.issues[0]!.reason).toContain('ánh xạ');
    expect(r.issues[1]!.reason).toContain('comment_id');
    expect(r.issues[2]!.reason).toContain('rating_star');
  });

  it('mọi dòng ra qua kiểm DTO của endpoint (class-validator) mà không lỗi', async () => {
    const r = adaptShopeeComments(shopeeFixture, OPTS);
    const dto = plainToInstance(ImportExternalReviewsDto, { items: r.items });
    expect(await validate(dto)).toEqual([]);
    expect(dto.items[0]).toBeInstanceOf(ImportExternalReviewItemDto);
  });

  it('nhập MỌI số sao: 1 đến 5 đều có mặt, không có tham số lọc sao', () => {
    const list = [1, 2, 3, 4, 5].map((n) => ({ comment_id: `r${n}`, item_id: 333, model_id: 0, comment: '', rating_star: n }));
    const r = adaptShopeeComments(list, OPTS);
    expect(r.items.map((x) => x.rating)).toEqual([1, 2, 3, 4, 5]);
    // Hàm chỉ nhận (dữ liệu, tuỳ chọn) và tuỳ chọn không có khoá nào liên quan tới sao.
    expect(adaptShopeeComments.length).toBe(2);
    expect(Object.keys(OPTS)).not.toContain('rating');
    expect(Object.keys(OPTS)).not.toContain('minRating');
  });

  it('nhập lại không tạo trùng: cùng đầu vào ra cùng khoá, trùng trong tệp giữ dòng cuối', () => {
    const once = adaptShopeeComments(shopeeFixture, OPTS);
    const twice = adaptShopeeComments(shopeeFixture, OPTS);
    expect(twice).toEqual(once);
    const keys = once.items.map((i) => externalReviewKey(i.source, i.externalReviewId));
    expect(new Set(keys).size).toBe(keys.length);
    const dup = adaptShopeeComments(
      [
        { comment_id: 'x1', item_id: 333, rating_star: 3, comment: 'cũ' },
        { comment_id: 'x1', item_id: 333, rating_star: 5, comment: 'mới' },
      ],
      OPTS,
    );
    expect(dup.items).toHaveLength(1);
    expect(dup.items[0]).toMatchObject({ rating: 5, comment: 'mới' });
    expect(dup.duplicatesInFile).toBe(1);
  });

  it('nhận payload là mảng hoặc item_comment_list ở gốc; payload lạ ra rỗng', () => {
    expect(adaptShopeeComments({ item_comment_list: [shopeeFixture.response.item_comment_list[1]] }, OPTS).items).toHaveLength(1);
    expect(adaptShopeeComments(null, OPTS)).toEqual({ items: [], issues: [], duplicatesInFile: 0 });
  });
});

describe('adapter CSV chung (TB-80)', () => {
  const csv = [
    'review_id,sku,rating,comment,author,images,variant,order_sn,date',
    `L1,DG-250,5,"Rất tốt, sẽ mua lại",T***a,${IMG}|https://slatic.net/a.jpg,Chai 250ml,2601AB12CD34EF,2026-12-01T10:00:00Z`,
    'L2,DG-250,1,"Xấu ""thật""\nxuống dòng",,,,,',
    'L3,,4,thiếu sản phẩm,,,,,',
    ',DG-250,5,thiếu id,,,,,',
    'L5,DG-250,9,sao ngoài khoảng,,,,,',
  ].join('\n');

  it('ra đúng DTO; ngoặc kép, dấu phẩy và xuống dòng trong ô được giữ; 1 sao vẫn nhập', () => {
    const r = adaptGenericCsv(csv, { source: 'LAZADA', shopName: 'Tubu Lazada' });
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({
      sku: 'DG-250',
      source: 'LAZADA',
      sourceShopName: 'Tubu Lazada',
      externalReviewId: 'L1',
      rating: 5,
      comment: 'Rất tốt, sẽ mua lại',
      externalAuthorName: 'T***a',
      images: [IMG, 'https://slatic.net/a.jpg'],
      variantLabel: 'Chai 250ml',
      externalOrderSn: '2601AB12CD34EF',
      externalReviewedAt: '2026-12-01T10:00:00.000Z',
    });
    expect(r.items[1]).toMatchObject({ externalReviewId: 'L2', rating: 1, comment: 'Xấu "thật"\nxuống dòng' });
    expect(r.issues.map((i) => i.line)).toEqual([4, 5, 6]);
  });

  it('qua kiểm DTO; nhập lại ra cùng kết quả', async () => {
    const a = adaptGenericCsv(csv, { source: 'LAZADA', shopName: 'Tubu Lazada' });
    expect(await validate(plainToInstance(ImportExternalReviewsDto, { items: a.items }))).toEqual([]);
    expect(adaptGenericCsv(csv, { source: 'LAZADA', shopName: 'Tubu Lazada' })).toEqual(a);
  });

  it('cột source/shop ghi đè mặc định; tiêu đề tiếng Việt và dấu chấm phẩy đều nhận', () => {
    const vi = 'Mã đánh giá;SKU;Số sao;Nội dung;Sàn;Gian hàng\nV1;DG-250;2;Tạm;tiktok;Shop TikTok';
    const r = adaptGenericCsv(vi, { source: 'SHOPEE', shopName: 'Mặc định' });
    expect(r.items[0]).toMatchObject({ source: 'TIKTOK', sourceShopName: 'Shop TikTok', rating: 2, externalReviewId: 'V1' });
  });

  it('thiếu cột bắt buộc thì dừng với lý do ở dòng 1', () => {
    expect(adaptGenericCsv('a,b\n1,2', OPTS).issues[0]).toEqual({ line: 1, reason: 'thiếu cột mã đánh giá' });
    expect(adaptGenericCsv('review_id,sku\n1,A', OPTS).issues[0]!.reason).toContain('số sao');
    expect(adaptGenericCsv('review_id,rating\n1,5', OPTS).issues[0]!.reason).toContain('sản phẩm');
    expect(adaptGenericCsv('', OPTS).issues[0]!.reason).toBe('tệp rỗng');
  });
});

describe('hàm nhỏ của adapter', () => {
  it('parseRating: nguyên 1–5, chuỗi "4.0" nhận, 0/6/1,5/rỗng không', () => {
    expect([parseRating(1), parseRating('5'), parseRating('4.0'), parseRating(0), parseRating(6), parseRating(1.5), parseRating(''), parseRating(null)]).toEqual([1, 5, 4, null, null, null, null, null]);
  });

  it('toIsoDate: giây Unix, mili giây, chuỗi ngày; rác thì undefined', () => {
    expect(toIsoDate(1796400000)).toBe(new Date(1796400000 * 1000).toISOString());
    expect(toIsoDate(1796400000000)).toBe(new Date(1796400000000).toISOString());
    expect(toIsoDate('2026-12-01')).toBe('2026-12-01T00:00:00.000Z');
    expect(toIsoDate('không phải ngày')).toBeUndefined();
    expect(toIsoDate(undefined)).toBeUndefined();
  });

  it('cleanImages: bỏ host lạ, http, trùng; tối đa 9', () => {
    const many = Array.from({ length: 12 }, (_, i) => `https://down-vn.img.susercontent.com/file/${i}`);
    expect(cleanImages([IMG, IMG, 'http://down-vn.img.susercontent.com/x', 'https://shopee.vn.evil.com/x', ...many])).toHaveLength(9);
    expect(cleanImages(['https://evil.example.com/a.jpg', 42, null])).toEqual([]);
  });

  it('chunkForImport: lô không quá 500 dòng của endpoint', () => {
    const rows = Array.from({ length: 1201 }, (_, i) => i);
    expect(chunkForImport(rows).map((c) => c.length)).toEqual([500, 500, 201]);
    expect(chunkForImport(rows, 10_000)[0]).toHaveLength(EXTERNAL_REVIEW_IMPORT_MAX);
    expect(chunkForImport([])).toEqual([]);
  });

  it('parseCsv: BOM, CRLF, ô rỗng cuối dòng', () => {
    expect(parseCsv('\uFEFFa,b\r\n1,\r\n')).toEqual([['a', 'b'], ['1', '']]);
  });
});
