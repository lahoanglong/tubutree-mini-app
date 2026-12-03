import { describe, it, expect } from 'vitest';
import {
  CLEAR_SEARCH_PATCH, EMPTY_FILTER_DRAFT, EMPTY_SEARCH_STATE, PRICE_RANGES, activeFilterChips, activeFilterCount, changedFilterTypes,
  PAGE_LIMIT, SEARCH_PARAM_KEYS, browseHref, draftFromState, isBrowseHub, isBrowseRoot, parseSearchState, priceRangeLabel,
  serializeSearchState, toCatalogQuery, withListMode, type SearchState,
} from './search-state';

const parse = (s: string) => parseSearchState(new URLSearchParams(s));
const FULL: SearchState = {
  q: 'nước rửa', sort: 'best_seller', category: 'cat-a', segment: undefined, brands: ['Tubu', 'Mộc An'],
  minPrice: 100000, maxPrice: 200000, inStock: true, minRating: 4,
};

describe('parseSearchState', () => {
  it('URL rỗng → trạng thái gốc', () => {
    expect(parse('')).toEqual(EMPTY_SEARCH_STATE);
  });

  it('đọc đủ tham số; brand là danh sách phẩy (link cũ từ Trang chủ)', () => {
    expect(parse('q=+n%C6%B0%E1%BB%9Bc+r%E1%BB%ADa+&sort=best_seller&category=cat-a&brand=Tubu,M%E1%BB%99c%20An&minPrice=100000&maxPrice=200000&inStock=1&rating=4')).toEqual(FULL);
  });

  it('bỏ qua giá trị rác: sort lạ, giá âm/lẻ/chữ, rating ngoài 1..5, inStock khác "1"', () => {
    expect(parse('sort=cheapest&minPrice=-5&maxPrice=12.5&rating=9&inStock=true')).toEqual(EMPTY_SEARCH_STATE);
    expect(parse('minPrice=abc&brand=,,')).toEqual(EMPTY_SEARCH_STATE);
    expect(parse('rating=0&q=%20%20')).toEqual(EMPTY_SEARCH_STATE);
  });

  it('thương hiệu trùng lặp chỉ giữ một (khoá chip không trùng)', () => {
    expect(parse('brand=Tubu,%20Tubu,M%E1%BB%99c').brands).toEqual(['Tubu', 'Mộc']);
  });

  it('link cũ ?brand=Sokfram (mọi kiểu hoa thường) về tên chuẩn "Sokfarm"; hai cách viết gộp một', () => {
    expect(parse('brand=Sokfram').brands).toEqual(['Sokfarm']);
    expect(parse('brand=SOKFRAM,Fuwa3e').brands).toEqual(['Sokfarm', 'Fuwa3e']);
    expect(parse('brand=Sokfram,Sokfarm').brands).toEqual(['Sokfarm']);
    expect(parse('brand=Pineboo').brands).toEqual(['Pineboo']);
  });
});

describe('serializeSearchState', () => {
  it('thứ tự cố định, bỏ giá trị mặc định → cùng trạng thái luôn cùng URL', () => {
    expect(serializeSearchState(FULL).toString()).toBe(
      'q=n%C6%B0%E1%BB%9Bc+r%E1%BB%ADa&category=cat-a&brand=Tubu%2CM%E1%BB%99c+An&minPrice=100000&maxPrice=200000&inStock=1&rating=4&sort=best_seller',
    );
    expect(serializeSearchState(EMPTY_SEARCH_STATE).toString()).toBe('');
  });

  it('thứ tự tham số trong URL đầu vào không ảnh hưởng URL chuẩn', () => {
    const shuffled = parse('sort=newest&rating=4&inStock=1&q=a&segment=eco&maxPrice=5000');
    const ordered = parse('q=a&segment=eco&maxPrice=5000&inStock=1&rating=4&sort=newest');
    expect(serializeSearchState(shuffled).toString()).toBe(serializeSearchState(ordered).toString());
    expect(serializeSearchState(shuffled).toString()).toBe('q=a&segment=eco&maxPrice=5000&inStock=1&rating=4&sort=newest');
  });

  it('parse(serialize(x)) === x', () => {
    expect(parseSearchState(serializeSearchState(FULL))).toEqual(FULL);
    expect(parseSearchState(serializeSearchState(EMPTY_SEARCH_STATE))).toEqual(EMPTY_SEARCH_STATE);
    const other: SearchState = { q: 'a&b=c', sort: 'price_desc', segment: 'mom_baby', brands: ['A'], maxPrice: 0, inStock: false };
    expect(parseSearchState(serializeSearchState(other))).toEqual({ ...other, category: undefined, minPrice: undefined, minRating: undefined });
  });

  it('serialize(parse(url)) làm sạch giá trị rác nhưng giữ phần hợp lệ', () => {
    expect(serializeSearchState(parse('q=%20nuoc%20&sort=cheapest&minPrice=-5&inStock=true&rating=3')).toString()).toBe('q=nuoc&rating=3');
  });
});

describe('toCatalogQuery', () => {
  it('map sang tham số API; brand nối phẩy; inStock=false bỏ qua', () => {
    expect(toCatalogQuery(FULL, 2, 30)).toEqual({
      page: 2, limit: 30, q: 'nước rửa', sort: 'best_seller', category: 'cat-a', segment: undefined, brand: 'Tubu,Mộc An',
      minPrice: 100000, maxPrice: 200000, inStock: true, minRating: 4,
    });
    expect(toCatalogQuery(EMPTY_SEARCH_STATE, 1, 1)).toEqual({ page: 1, limit: 1, q: undefined, sort: undefined, category: undefined, segment: undefined, brand: undefined, minPrice: undefined, maxPrice: undefined, inStock: undefined, minRating: undefined });
  });
});

describe('bộ lọc', () => {
  it('activeFilterCount đếm theo LOẠI (giá 1, còn hàng 1, thương hiệu 1, đánh giá 1)', () => {
    expect(activeFilterCount(FULL)).toBe(4);
    expect(activeFilterCount({ ...EMPTY_SEARCH_STATE, maxPrice: 100000 })).toBe(1);
    expect(activeFilterCount(EMPTY_SEARCH_STATE)).toBe(0);
  });

  it('isBrowseRoot: không q, không danh mục/phân khúc, không bộ lọc (sort không tính)', () => {
    expect(isBrowseRoot({ ...EMPTY_SEARCH_STATE, sort: 'newest' })).toBe(true);
    expect(isBrowseRoot({ ...EMPTY_SEARCH_STATE, segment: 'eco' })).toBe(false);
    expect(isBrowseRoot({ ...EMPTY_SEARCH_STATE, inStock: true })).toBe(false);
  });

  it('changedFilterTypes chỉ liệt kê loại thật sự đổi', () => {
    const draft = { ...draftFromState(FULL), inStock: false, brands: ['Mộc An', 'Tubu'] };
    expect(changedFilterTypes(FULL, draft)).toEqual(['in_stock']); // thứ tự brand khác nhưng cùng tập
    expect(changedFilterTypes(EMPTY_SEARCH_STATE, draftFromState(FULL))).toEqual(['price', 'in_stock', 'brand', 'rating']);
  });

  it('CLEAR_SEARCH_PATCH xoá mọi thứ trừ sort', () => {
    expect({ ...FULL, ...CLEAR_SEARCH_PATCH }).toEqual({ ...EMPTY_SEARCH_STATE, sort: 'best_seller' });
  });

  it('priceRangeLabel theo các mốc', () => {
    expect(PRICE_RANGES.map((r) => priceRangeLabel(r.min, r.max))).toEqual(['Dưới 100k', '100k–200k', '200k–500k', 'Từ 500k']);
  });

  it('activeFilterChips: mỗi chip một patch gỡ đúng bộ lọc đó', () => {
    const chips = activeFilterChips({ ...FULL, category: undefined, segment: 'eco' }, { segmentName: 'Sống xanh' });
    expect(chips.map((c) => c.label)).toEqual(['Sống xanh', 'Tubu', 'Mộc An', '100k–200k', 'Còn hàng', 'Từ 4★']);
    expect(chips.find((c) => c.label === 'Tubu')!.patch).toEqual({ brands: ['Mộc An'] });
    expect(chips.find((c) => c.label === '100k–200k')!.patch).toEqual({ minPrice: undefined, maxPrice: undefined });
    expect(chips[0]!.patch).toEqual({ segment: undefined });
  });

  it('activeFilterChips: danh mục chưa tải tên → không hiện id thô', () => {
    expect(activeFilterChips({ ...EMPTY_SEARCH_STATE, category: 'cat-a' }, {})).toEqual([]);
  });
});

describe('parseSearchState — giới hạn độ dài', () => {
  it('q dài quá 100 ký tự bị cắt (và cắt khoảng trắng thừa ở đuôi)', () => {
    expect(parse(`q=${'a'.repeat(150)}`).q).toBe('a'.repeat(100));
    expect(parse(`q=${'a'.repeat(99)}+${'b'.repeat(50)}`).q).toBe('a'.repeat(99));
    expect(parse(`q=${'a'.repeat(100)}`).q).toBe('a'.repeat(100));
  });
});

describe('browseHref', () => {
  it('đường dẫn trang danh mục theo trạng thái; không có gì thì về /san-pham trơn', () => {
    expect(browseHref(EMPTY_SEARCH_STATE)).toBe('/san-pham');
    expect(browseHref({ ...EMPTY_SEARCH_STATE, q: 'dầu gội' })).toBe(`/san-pham?${new URLSearchParams({ q: 'dầu gội' }).toString()}`);
    expect(browseHref({ ...EMPTY_SEARCH_STATE, category: 'c1', brands: ['A&B'] })).toBe('/san-pham?category=c1&brand=A%26B');
  });
});

describe('chế độ hub / danh sách (tham số all)', () => {
  it('một trang 20 món', () => {
    expect(PAGE_LIMIT).toBe(20);
  });

  it('parse all=1 thành true; giá trị khác bỏ qua (trạng thái gốc vẫn bằng EMPTY_SEARCH_STATE)', () => {
    expect(parse('all=1').all).toBe(true);
    expect(parse('all=0').all).toBeUndefined();
    expect(parse('all=').all).toBeUndefined();
    expect(parse('')).toEqual(EMPTY_SEARCH_STATE);
    expect(SEARCH_PARAM_KEYS).toContain('all');
  });

  it('serialize: all=1 đứng một mình; có sort hoặc bộ lọc thì bỏ (một trạng thái một URL)', () => {
    expect(serializeSearchState({ ...EMPTY_SEARCH_STATE, all: true }).toString()).toBe('all=1');
    expect(serializeSearchState({ ...EMPTY_SEARCH_STATE, all: true, sort: 'newest' }).toString()).toBe('sort=newest');
    expect(serializeSearchState({ ...EMPTY_SEARCH_STATE, all: true, category: 'c' }).toString()).toBe('category=c');
    expect(serializeSearchState({ ...EMPTY_SEARCH_STATE, all: true, q: 'x' }).toString()).toBe('q=x');
    expect(browseHref({ ...EMPTY_SEARCH_STATE, all: true })).toBe('/san-pham?all=1');
  });

  it('isBrowseHub: gốc và tham số lạ là hub; link cũ và bộ lọc là danh sách; trang > 1 ở gốc cũng là danh sách', () => {
    expect(isBrowseHub(EMPTY_SEARCH_STATE)).toBe(true);
    expect(isBrowseHub(parse('utm_source=zalo'))).toBe(true);
    for (const url of ['sort=best_seller', 'segment=eco', 'brand=Tubu', 'inStock=1', 'all=1', 'q=nuoc', 'category=c', 'rating=4', 'minPrice=1', 'filter=subscription']) {
      expect(isBrowseHub(parse(url)), url).toBe(false);
    }
    expect(isBrowseHub(EMPTY_SEARCH_STATE, 1)).toBe(true);
    expect(isBrowseHub(EMPTY_SEARCH_STATE, 2)).toBe(false);
  });

  it('withListMode giữ khách ở danh sách khi gỡ chip cuối hoặc về "Gợi ý"', () => {
    const next = (from: string, patch: Partial<SearchState>) =>
      serializeSearchState({ ...parse(from), ...withListMode(patch) }).toString();
    expect(next('brand=Tubu', { brands: [] })).toBe('all=1');
    expect(next('sort=best_seller', { sort: undefined })).toBe('all=1');
    expect(next('sort=best_seller&brand=Tubu', { sort: undefined })).toBe('brand=Tubu');
    expect(next('sort=newest', { ...CLEAR_SEARCH_PATCH })).toBe('sort=newest');
  });

  it('activeFilterChips titleScope: chỉ phạm vi đang làm tiêu đề mới bị bỏ chip, phạm vi khác vẫn hiện', () => {
    const s = { ...EMPTY_SEARCH_STATE, category: 'cat-a', segment: 'eco', brands: ['Tubu'] };
    const names = { categoryName: 'Da', segmentName: 'Sống xanh' };
    const labels = (titleScope: 'category' | 'segment' | 'brand' | null) => activeFilterChips(s, names, { titleScope }).map((c) => c.label);
    expect(labels(null)).toEqual(['Da', 'Sống xanh', 'Tubu']);
    expect(labels('category')).toEqual(['Sống xanh', 'Tubu']);
    expect(labels('segment')).toEqual(['Da', 'Tubu']);
    expect(labels('brand')).toEqual(['Da', 'Sống xanh']);
  });

  it('activeFilterChips: nhiều nhãn thì nhãn không thể là tiêu đề, giữ đủ chip; danh mục chưa có tên thì chưa hiện, có nhãn dự phòng thì hiện', () => {
    const many = { ...EMPTY_SEARCH_STATE, brands: ['Tubu', 'Mộc An'] };
    expect(activeFilterChips(many, {}, { titleScope: 'brand' }).map((c) => c.label)).toEqual(['Tubu', 'Mộc An']);
    const lost = { ...EMPTY_SEARCH_STATE, category: 'cat-xoa' };
    expect(activeFilterChips(lost, {}, { titleScope: null })).toEqual([]);
    expect(activeFilterChips(lost, { categoryName: 'Danh mục' }, { titleScope: null }).map((c) => c.patch)).toEqual([{ category: undefined }]);
  });
});

describe('parseSearchState — KHAMPHA-07 và KHAMPHA-14', () => {
  it('từ khoá dài cắt theo điểm mã: không để lại nửa emoji (encodeURIComponent không ném)', () => {
    const q = parseSearchState(new URLSearchParams({ q: `${'a'.repeat(99)}🌵🌵` })).q;
    expect(Array.from(q)).toHaveLength(100);
    expect(() => encodeURIComponent(q)).not.toThrow();
  });

  it('minPrice > maxPrice qua URL: đổi chỗ như API', () => {
    const s = parseSearchState(new URLSearchParams('minPrice=500000&maxPrice=100000'));
    expect([s.minPrice, s.maxPrice]).toEqual([100000, 500000]);
  });
});

describe('"Đang ưu đãi" và "Có bản Refill" (w21-01, chung tham số với Mini App)', () => {
  const ON: SearchState = { ...EMPTY_SEARCH_STATE, onSale: true, hasRefill: true };

  it('URL onSale=1&hasRefill=1 ↔ trạng thái, thứ tự cố định sau inStock; khoá thuộc trạng thái (không phải tham số lạ)', () => {
    expect(parse('hasRefill=1&onSale=1')).toEqual(ON);
    expect(serializeSearchState({ ...ON, inStock: true, minRating: 4 }).toString()).toBe('inStock=1&onSale=1&hasRefill=1&rating=4');
    expect(parse('onSale=true&hasRefill=0')).toEqual(EMPTY_SEARCH_STATE);
    expect(SEARCH_PARAM_KEYS).toEqual(expect.arrayContaining(['onSale', 'hasRefill']));
  });

  it('API nhận onSale/hasRefill khi bật; tắt thì không gửi', () => {
    expect(toCatalogQuery(ON, 1, 20)).toMatchObject({ onSale: true, hasRefill: true });
    expect(toCatalogQuery(EMPTY_SEARCH_STATE, 1, 20)).not.toHaveProperty('onSale');
    expect(toCatalogQuery(EMPTY_SEARCH_STATE, 1, 20)).not.toHaveProperty('hasRefill');
  });

  it('nháp luôn mang hai khoá: trộn nháp đã bỏ chọn lên trạng thái đang bật thì tắt được (số đếm của sheet đúng bộ lọc)', () => {
    const draft = { ...draftFromState(ON), onSale: undefined };
    expect(serializeSearchState({ ...ON, ...draft }).toString()).toBe('hasRefill=1');
    expect(serializeSearchState({ ...ON, ...EMPTY_FILTER_DRAFT }).toString()).toBe('');
  });

  it('đếm vào badge, liệt kê trong sự kiện filter_applied, chip gỡ đúng bộ lọc; không còn là hub', () => {
    expect(activeFilterCount(ON)).toBe(2);
    expect(isBrowseRoot(ON)).toBe(false);
    expect(isBrowseHub({ ...EMPTY_SEARCH_STATE, onSale: true })).toBe(false);
    expect(changedFilterTypes(EMPTY_SEARCH_STATE, draftFromState(ON))).toEqual(['on_sale', 'has_refill']);
    const chips = activeFilterChips(ON, {});
    expect(chips.map((c) => c.label)).toEqual(['Đang ưu đãi', 'Có bản Refill']);
    expect(serializeSearchState({ ...ON, ...chips[0]!.patch }).toString()).toBe('hasRefill=1');
    expect({ ...ON, ...CLEAR_SEARCH_PATCH }).toEqual(expect.objectContaining({ onSale: undefined, hasRefill: undefined }));
  });
});

describe('"Công dụng" và "Mùi hương" (W131, chung tham số với Mini App và web)', () => {
  it('parse: khoá lạ bị bỏ, thứ tự khai báo; serialize cho một URL duy nhất; vòng tròn không đổi', () => {
    const s = parse('use=rua-tay,giat,xyz&scent=cam&q=nước');
    expect(s.use).toEqual(['giat', 'rua-tay']);
    expect(s.scent).toEqual(['cam']);
    expect(serializeSearchState(s).toString()).toBe('q=n%C6%B0%E1%BB%9Bc&use=giat%2Crua-tay&scent=cam');
    expect(parse(serializeSearchState(s).toString())).toEqual(s);
    expect(parse('use=&scent=xyz').use).toBeUndefined();
  });

  it('toCatalogQuery gửi use/scent là chuỗi khoá nối dấu phẩy, vắng thì không gửi', () => {
    expect(toCatalogQuery(parse('use=giat,rua-tay&scent=cam'), 1, 20)).toMatchObject({ use: 'giat,rua-tay', scent: 'cam' });
    const none = toCatalogQuery(parse(''), 1, 20);
    expect(none).not.toHaveProperty('use');
    expect(none).not.toHaveProperty('scent');
  });

  it('chỉ một khoá use cũng đưa trang vào chế độ danh sách; badge Bộ lọc đếm theo nhóm; chip gỡ đúng khoá', () => {
    const s = parse('use=giat,rua-tay&scent=cam');
    expect(isBrowseHub(s)).toBe(false);
    expect(isBrowseRoot(s)).toBe(false);
    expect(activeFilterCount(s)).toBe(2);
    const chips = activeFilterChips(s, {});
    expect(chips.map((c) => c.label)).toEqual(['Giặt giũ', 'Rửa tay', 'Cam']);
    expect({ ...s, ...chips[0]!.patch }.use).toEqual(['rua-tay']);
    expect({ ...s, ...chips[2]!.patch }.scent).toEqual([]);
  });

  it('nháp: draftFromState chép use/scent; changedFilterTypes báo use/scent đã đổi; Đặt lại và Xoá tất cả tắt được', () => {
    const s = parse('use=giat&scent=cam');
    expect(draftFromState(s)).toMatchObject({ use: ['giat'], scent: ['cam'] });
    expect(changedFilterTypes(s, { ...draftFromState(s), use: ['giat', 'rua-tay'] })).toEqual(['use']);
    expect(changedFilterTypes(s, { ...draftFromState(s), scent: undefined })).toEqual(['scent']);
    expect({ ...s, ...EMPTY_FILTER_DRAFT }.use).toBeUndefined();
    expect({ ...s, ...CLEAR_SEARCH_PATCH }.scent).toBeUndefined();
  });

  it('use và scent nằm trong khoá URL của Browse (không bị coi là tham số lạ)', () => {
    expect(SEARCH_PARAM_KEYS).toEqual(expect.arrayContaining(['use', 'scent']));
  });
});
