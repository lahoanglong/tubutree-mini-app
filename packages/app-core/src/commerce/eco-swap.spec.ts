import { describe, expect, it } from 'vitest';
import { ecoSourceHost, ecoSwapEntries, ecoSwapGrams, ecoSwapView } from '@tubutree/shared-types';
import { hostOf } from '../eco/fact-lines';
import { ecoGrams, type PublicEcoFact } from '../eco/facts';
import { FORBIDDEN_TERMS } from '../shop-copy';
import { claimsIn } from './copy-claims-guard';
import { ECO_SWAP_COPY, ECO_SWAP_COPY_MAX, ECO_SWAP_INGREDIENTS_MAX, ecoKindsShownBySwap, ecoLinesBesideSwap, ecoSwapCopy, pickEcoSwap, type EcoSwapCopyKey } from './eco-swap';

const plastic = (over: Partial<PublicEcoFact> = {}): PublicEcoFact => ({
  kind: 'PLASTIC_AVOIDED',
  variationId: null,
  valueGrams: 1240,
  label: null,
  baselineText: 'so với 20 chai 500ml cùng loại',
  co2Grams: null,
  sourceUrl: 'https://www.pannature.org/bao-cao',
  ...over,
});

describe('ecoSwapView: số nhựa chỉ từ sự thật Giảm nhựa đã duyệt', () => {
  it('đủ số gam, mốc và nguồn: lượng nhựa, số chai đọc từ mốc, mốc viết hoa chữ đầu, tên miền nguồn', () => {
    expect(ecoSwapView({ ecoFacts: [plastic()], variationId: null })).toEqual({
      label: 'Đổi xanh',
      saved: 'Bớt ~1,2 kg nhựa mỗi món',
      bottles: 'Thay ~20 chai 500ml',
      baseline: 'So với 20 chai 500ml cùng loại',
      lead: 'So với 20 chai 500ml cùng loại · Ước tính',
      sourceUrl: 'https://www.pannature.org/bao-cao',
      sourceHost: 'pannature.org',
      sourceLabel: 'Nguồn: pannature.org',
      ingredientsLabel: null,
      ingredients: [],
      moreIngredients: 0,
    });
  });

  it('máy chủ điền sẵn mọi chữ của thẻ: không mốc thì chú thích chỉ "Ước tính"; nhãn thành phần kèm "+n" khi còn thành phần không vẽ', () => {
    expect(ecoSwapView({ ecoFacts: [plastic({ baselineText: null })], variationId: null })?.lead).toBe('Ước tính');
    const two = [{ name: 'A', benefit: 'Dịu da tay' }, { name: 'B' }];
    expect(ecoSwapView({ ecoFacts: [plastic()], variationId: null, ingredients: two })?.ingredientsLabel).toBe('Thành phần chính');
    expect(ecoSwapView({ ecoFacts: [plastic()], variationId: null, ingredients: [...two, { name: 'C' }] })?.ingredientsLabel).toBe('Thành phần chính +1');
  });

  it('mốc không nêu số chai thì không bịa số chai; không có mốc thì chỉ còn lượng nhựa', () => {
    expect(ecoSwapView({ ecoFacts: [plastic({ baselineText: 'so với túi cùng dung tích' })], variationId: null })).toMatchObject({ bottles: null, baseline: 'So với túi cùng dung tích' });
    expect(ecoSwapView({ ecoFacts: [plastic({ baselineText: null })], variationId: null })).toMatchObject({ bottles: null, baseline: null, saved: 'Bớt ~1,2 kg nhựa mỗi món' });
    expect(ecoSwapView({ ecoFacts: [plastic({ baselineText: 'so với 0 chai' })], variationId: null })?.bottles).toBeNull();
  });

  it('số chai lớn có dấu chấm hàng nghìn', () => {
    expect(ecoSwapView({ ecoFacts: [plastic({ baselineText: 'so với 1200 chai 500ml' })], variationId: null })?.bottles).toBe('Thay ~1.200 chai 500ml');
  });

  it.each([
    ['so với 1.200 chai 500ml', 'Thay ~1.200 chai 500ml'],
    ['so với 12000 chai', 'Thay ~12.000 chai'],
    ['so với 4 chai 1,5 lít', 'Thay ~4 chai 1,5 lít'],
    ['so với 6 chai 1L cùng loại', 'Thay ~6 chai 1L'],
    ['20 chai 500ml cùng loại', 'Thay ~20 chai 500ml'],
    ['so với 1,5 chai 1 lít', null],
    ['so với 1.5 chai', null],
    ['so với 20-30 chai', null],
    ['so với 20 – 30 chai', null],
    ['so với 20 - 30 chai', null],
    ['so với 20 đến 30 chai', null],
    ['so với từ 20 tới 30 chai', null],
    ['so với chai 500ml', null],
    ['so với 3 lốc 6 chai 500ml', null],
    ['so với 2 thùng 24 chai', null],
    ['so với 1 chai 5 lít và 20 chai 500ml', null],
    ['so với 10 túi 1L hoặc 20 chai', null],
    ['so với 3 chải cọ', null],
  ])('số chai chỉ đọc số nguyên đứng ngay trước "chai": %s → %s', (baselineText, bottles) => {
    expect(ecoSwapView({ ecoFacts: [plastic({ baselineText })], variationId: null })?.bottles ?? null).toBe(bottles);
  });

  it('dòng của đúng phân loại thắng dòng cả sản phẩm; phân loại khác không lẫn sang', () => {
    const facts = [plastic({ valueGrams: 120, baselineText: 'so với 2 chai 500ml' }), plastic({ variationId: 'v10', valueGrams: 1240 })];
    expect(ecoSwapView({ ecoFacts: facts, variationId: 'v10' })).toMatchObject({ saved: 'Bớt ~1,2 kg nhựa mỗi món', bottles: 'Thay ~20 chai 500ml' });
    expect(ecoSwapView({ ecoFacts: facts, variationId: 'v05' })).toMatchObject({ saved: 'Bớt ~120 g nhựa mỗi món', bottles: 'Thay ~2 chai 500ml' });
    expect(ecoSwapView({ ecoFacts: [plastic({ variationId: 'v10' })], variationId: 'v05' })).toBeNull();
  });

  it('không vẽ khi thiếu căn cứ: không có sự thật Giảm nhựa, số gam không dương, nguồn không phải https, dữ liệu lạ', () => {
    const none: unknown[] = [
      undefined,
      null,
      'x',
      [],
      [{ kind: 'REFILL_PACK', variationId: null, sourceUrl: 'https://a.vn' }],
      [plastic({ valueGrams: null })],
      [plastic({ valueGrams: 0 })],
      [plastic({ sourceUrl: 'http://pannature.org' })],
      [plastic({ sourceUrl: 'không phải link' })],
    ];
    for (const ecoFacts of none) expect(ecoSwapView({ ecoFacts: ecoFacts as never, variationId: null })).toBeNull();
  });
});

describe('thẻ hiện thì Điểm nổi bật và dải câu chuyện không nhắc lại lượng nhựa', () => {
  const lines = [{ kind: 'REFILL_PACK' }, { kind: 'PLASTIC_AVOIDED' }, { kind: 'RETURNABLE_PACKAGING' }];
  const swap = ecoSwapView({ ecoFacts: [plastic()], variationId: null })!;

  it('có thẻ: dòng Giảm nhựa rời danh sách, thẻ tính là đã nói loại đó', () => {
    expect(ecoLinesBesideSwap(lines, swap).map((l) => l.kind)).toEqual(['REFILL_PACK', 'RETURNABLE_PACKAGING']);
    expect(ecoKindsShownBySwap(swap)).toEqual(['PLASTIC_AVOIDED']);
  });

  it('không có thẻ (cờ tắt, món không có sự thật): danh sách giữ nguyên', () => {
    expect(ecoLinesBesideSwap(lines, null)).toEqual(lines);
    expect(ecoKindsShownBySwap(null)).toEqual([]);
  });
});

describe('ecoSwapView: thành phần chính là chữ admin nhập, không thêm tuyên bố', () => {
  const view = (ingredients: unknown) => ecoSwapView({ ecoFacts: [plastic()], variationId: null, ingredients: ingredients as never })!;

  it(`tối đa ${ECO_SWAP_INGREDIENTS_MAX} thành phần; ghi chú nói tới da, tay, trẻ nhỏ đứng trước, cùng hạng giữ thứ tự admin nhập`, () => {
    const v = view([
      { name: 'Nước' },
      { name: 'Enzyme vỏ dứa', benefit: 'Làm sạch dầu mỡ' },
      { name: 'Bồ hòn', benefit: 'Dịu với da tay' },
      { name: 'Tinh dầu sả', benefit: 'Mùi nhẹ' },
    ]);
    expect(v.ingredients).toEqual([
      { name: 'Bồ hòn', note: 'Dịu với da tay' },
      { name: 'Enzyme vỏ dứa', note: 'Làm sạch dầu mỡ' },
    ]);
    expect(v.moreIngredients).toBe(2);
  });

  it('chữ "da" nằm trong từ khác ("dầu", "đa") không được tính là nói tới da', () => {
    const v = view([
      { name: 'A', benefit: 'Đa dụng, sạch dầu' },
      { name: 'B', benefit: 'Cho bé' },
    ]);
    expect(v.ingredients.map((i) => i.name)).toEqual(['B', 'A']);
  });

  it('ghi chú lọc cùng mức "strict" như mốc so sánh đã duyệt: "tự nhiên" không đứng cạnh con số có nguồn', () => {
    const v = view([{ name: 'Chiết xuất bồ hòn', benefit: 'Tạo bọt tự nhiên' }, { name: 'Glycerin', benefit: 'Giữ ẩm' }]);
    expect(v.ingredients).toEqual([
      { name: 'Glycerin', note: 'Giữ ẩm' },
      { name: 'Chiết xuất bồ hòn', note: null },
    ]);
  });

  it('ghi chú có tuyên bố y tế bị bỏ, tên thành phần vẫn giữ; thẻ không tự viết thêm chữ nào', () => {
    const v = view([{ name: 'Tinh dầu tràm', benefit: 'Kháng khuẩn, trị hăm cho bé' }]);
    expect(v.ingredients).toEqual([{ name: 'Tinh dầu tràm', note: null }]);
  });

  it('ghi chú có tuyên bố cần giấy tờ ("an toàn", "lành tính", "100%") chỉ còn tên và không được đẩy lên đầu', () => {
    const v = view([
      { name: 'Bồ hòn', benefit: 'An toàn cho da bé, lành tính' },
      { name: 'Enzyme vỏ dứa', benefit: 'Làm sạch dầu mỡ' },
    ]);
    expect(v.ingredients).toEqual([
      { name: 'Enzyme vỏ dứa', note: 'Làm sạch dầu mỡ' },
      { name: 'Bồ hòn', note: null },
    ]);
  });

  it('dòng thành phần dự phòng do mã suy ra (fromFallback) không lên thẻ', () => {
    const v = view([
      { name: 'Enzyme lên men từ vỏ dứa', benefit: 'Theo chữ in trên bao bì', fromFallback: true },
      { name: 'Nước', fromFallback: true },
    ]);
    expect(v).toMatchObject({ ingredients: [], moreIngredients: 0 });
  });

  it('bỏ dòng không tên và tên trùng, gập khoảng trắng, cắt ghi chú dài bằng "…"', () => {
    const long = 'Làm sạch '.repeat(12).trim();
    const v = view([{ name: '  ' }, { benefit: 'không tên' }, null, { name: 'Bồ  hòn', benefit: long }, { name: 'bồ hòn', benefit: 'trùng' }]);
    expect(v.ingredients).toHaveLength(1);
    expect(v.ingredients[0]!.name).toBe('Bồ hòn');
    expect(v.ingredients[0]!.note!.length).toBeLessThanOrEqual(60);
    expect(v.ingredients[0]!.note!.endsWith('…')).toBe(true);
    expect(v.moreIngredients).toBe(0);
  });

  it('không có thành phần (null, sai kiểu) thì thẻ vẫn có phần nhựa', () => {
    for (const raw of [null, undefined, 'x', {}]) expect(view(raw)).toMatchObject({ ingredients: [], moreIngredients: 0, bottles: 'Thay ~20 chai 500ml' });
  });
});

describe('ecoSwapEntries (API) và pickEcoSwap (Mini App, web): máy chủ tính, client chỉ chọn dòng', () => {
  const facts = [plastic({ valueGrams: 120, baselineText: 'so với 2 chai 500ml' }), plastic({ variationId: 'v10', valueGrams: 1240 })];

  it('một dòng cả sản phẩm, thêm dòng riêng chỉ cho phân loại có số khác; phân loại trùng thẻ cả sản phẩm không lặp lại', () => {
    const rows = ecoSwapEntries(facts, ['v05', 'v10', 'v10'], null);
    expect(rows.map((r) => [r.variationId, r.saved])).toEqual([
      [null, 'Bớt ~120 g nhựa mỗi món'],
      ['v10', 'Bớt ~1,2 kg nhựa mỗi món'],
    ]);
  });

  it('chỉ phân loại có sự thật: không có dòng cả sản phẩm, phân loại khác không có thẻ', () => {
    const rows = ecoSwapEntries([plastic({ variationId: 'v10' })], ['v05', 'v10'], null);
    expect(rows.map((r) => r.variationId)).toEqual(['v10']);
    expect(pickEcoSwap(rows, 'v05')).toBeNull();
    expect(pickEcoSwap(rows, 'v10')?.saved).toBe('Bớt ~1,2 kg nhựa mỗi món');
  });

  it('client chọn đúng dòng phân loại, không có thì dòng cả sản phẩm; mỗi phân loại ra đúng thẻ ecoSwapView tính cho nó', () => {
    const rows = JSON.parse(JSON.stringify(ecoSwapEntries(facts, ['v05', 'v10'], [{ name: 'Bồ hòn', benefit: 'Dịu với da tay' }]))) as unknown;
    for (const id of ['v05', 'v10', null]) {
      expect(pickEcoSwap(rows, id)).toMatchObject(ecoSwapView({ ecoFacts: facts, variationId: id, ingredients: [{ name: 'Bồ hòn', benefit: 'Dịu với da tay' }] })!);
    }
  });

  it('không có sự thật Giảm nhựa: mảng rỗng (API không gửi khoá)', () => {
    expect(ecoSwapEntries([], ['v1'], null)).toEqual([]);
    expect(ecoSwapEntries([plastic({ sourceUrl: 'http://a.vn' })], ['v1'], null)).toEqual([]);
  });

  it('API cũ, cờ tắt hay dữ liệu lạ: client không vẽ', () => {
    for (const raw of [undefined, null, 'x', {}, [], [{ saved: 1 }], [{ variationId: null, saved: 'a', sourceUrl: 'https://a.vn' }]]) {
      expect(pickEcoSwap(raw, 'v1')).toBeNull();
    }
  });
});

describe('máy chủ viết số và tên miền giống hệt client (Điểm nổi bật ở client dùng ecoGrams, hostOf)', () => {
  it.each([1, 9, 10, 14, 15, 123, 994, 995, 999, 1000, 1049, 1050, 1180, 1240, 12_345, 12.6])('ecoSwapGrams(%s) === ecoGrams', (g) => {
    expect(ecoSwapGrams(g)).toBe(ecoGrams(g));
  });

  it('số không dương hay sai kiểu: cả hai null', () => {
    for (const g of [0, -5, null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(ecoSwapGrams(g)).toBeNull();
      expect(ecoGrams(g)).toBeNull();
    }
  });

  it.each(['https://www.pannature.org/a', 'https://pannature.org', 'http://pannature.org', 'không phải link', 'ftp://x.vn'])('ecoSourceHost(%s) === hostOf', (u) => {
    expect(ecoSourceHost(u)).toBe(hostOf(u));
  });
});

describe('ECO_SWAP_COPY: ngân sách độ dài, thuật ngữ cấm, bộ chặn tuyên bố', () => {
  const WORST: Record<string, string | number> = { g: '12,3 kg', n: '1.200', size: ' 1,5 lít', host: 'pannature.org' };
  const keys = Object.keys(ECO_SWAP_COPY) as EcoSwapCopyKey[];

  it.each(keys)('%s', (key) => {
    const filled = ecoSwapCopy(key, WORST);
    const max = ECO_SWAP_COPY_MAX[key];
    if (max !== null) expect(filled.length).toBeLessThanOrEqual(max);
    for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(filled), `"${filled}" dùng thuật ngữ cấm, đổi thành "${t.use}"`).toBe(false);
    expect(claimsIn(filled, 'strict')).toEqual([]);
  });

  it('con số nhựa luôn kèm dấu "~" hay "≈", thẻ có chữ "Ước tính"', () => {
    expect(ECO_SWAP_COPY.saved).toContain('~');
    // "Thay ~20 chai 500ml": thay thế việc mua chừng ấy chai, không hứa bớt chừng ấy chai nhựa (can Refill cũng là nhựa). Chủ đã duyệt 20/12: đổi chữ phải hỏi lại.
    expect(ECO_SWAP_COPY.bottles).toBe('Thay ~{n} chai{size}');
    expect(ECO_SWAP_COPY.estimate).toBe('Ước tính');
  });
});
