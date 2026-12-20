import { normalizeViewedSlugs, rankViewedPicks, type ViewedPickCandidate, type ViewedPickSeen } from './viewed-picks';

const seen = (zone: ViewedPickSeen['zone'], ...categoryIds: string[]): ViewedPickSeen => ({ zone, categoryIds });
const cand = (id: string, zone: ViewedPickCandidate['zone'], categoryIds: string[], sold = 0, inStock = true): ViewedPickCandidate => ({ id, zone, categoryIds, sold, inStock });

describe('normalizeViewedSlugs', () => {
  it('bỏ khoảng trắng, ô rỗng, slug lặp; giữ thứ tự mới nhất trước; cắt ở trần', () => {
    expect(normalizeViewedSlugs(' a, ,b,a,c ', 2)).toEqual(['a', 'b']);
    expect(normalizeViewedSlugs('', 8)).toEqual([]);
    expect(normalizeViewedSlugs(undefined, 8)).toEqual([]);
  });
});

describe('rankViewedPicks: gợi ý theo món vừa xem, chia chỗ theo khu', () => {
  it('chưa xem gì hoặc không có ứng viên: rỗng', () => {
    expect(rankViewedPicks([], [cand('x', 'household', ['c1'])])).toEqual([]);
    expect(rankViewedPicks([seen('household', 'c1')], [])).toEqual([]);
  });

  it('cùng danh mục với món xem gần nhất đứng trước, rồi bán chạy hơn', () => {
    const viewed = [seen('household', 'giat'), seen('household', 'rua-chen')];
    const out = rankViewedPicks(viewed, [
      cand('rua-1', 'household', ['rua-chen'], 999),
      cand('giat-1', 'household', ['giat'], 10),
      cand('giat-2', 'household', ['giat'], 50),
    ]);
    expect(out).toEqual(['giat-2', 'giat-1', 'rua-1']);
  });

  it('món thuộc nhiều danh mục đã xem cộng dồn độ hợp', () => {
    const out = rankViewedPicks([seen('household', 'a'), seen('household', 'b')], [cand('chi-a', 'household', ['a'], 100), cand('ca-hai', 'household', ['a', 'b'], 1)]);
    expect(out[0]).toBe('ca-hai');
  });

  it('chia chỗ theo khu đúng tỉ lệ đã xem: xem 2 hoa + 1 thực phẩm thì hoa nhiều chỗ hơn nhưng thực phẩm vẫn có mặt sớm', () => {
    const viewed = [seen('flower', 'hoa'), seen('food', 'rau'), seen('flower', 'hoa')];
    const cands = [
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((id, i) => cand(id, 'flower', ['hoa'], 100 - i)),
      ...['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map((id, i) => cand(id, 'food', ['rau'], 100 - i)),
    ];
    const out = rankViewedPicks(viewed, cands, 6);
    expect(out).toHaveLength(6);
    expect(out[0]).toBe('h1');
    expect(out.slice(0, 3)).toContain('r1');
    const flowers = out.filter((id) => id.startsWith('h')).length;
    expect(flowers).toBeGreaterThan(out.length - flowers);
    expect(out.length - flowers).toBeGreaterThanOrEqual(2);
  });

  it('một khu hết ứng viên thì khu còn lại lấp đủ trần', () => {
    const out = rankViewedPicks([seen('food', 'rau'), seen('household', 'giat')], [cand('r1', 'food', ['rau']), cand('g1', 'household', ['giat']), cand('g2', 'household', ['giat']), cand('g3', 'household', ['giat'])], 4);
    expect(out).toHaveLength(4);
    expect(new Set(out)).toEqual(new Set(['r1', 'g1', 'g2', 'g3']));
  });

  it('món hết hàng xếp sau món còn hàng của cùng khu, không bị bỏ', () => {
    const out = rankViewedPicks([seen('household', 'a')], [cand('het', 'household', ['a'], 999, false), cand('con', 'household', ['a'], 1)]);
    expect(out).toEqual(['con', 'het']);
  });

  it('ứng viên khu khách chưa xem chỉ lấp chỗ cuối', () => {
    const out = rankViewedPicks([seen('household', 'a')], [cand('hoa', 'flower', ['a'], 999), cand('g', 'household', ['a'], 1)]);
    expect(out).toEqual(['g', 'hoa']);
  });

  it('không quá trần, không lặp id, xác định (cùng vào cùng ra)', () => {
    const cands = Array.from({ length: 30 }, (_, i) => cand(`p${i}`, i % 2 ? 'food' : 'household', [i % 2 ? 'rau' : 'giat'], i));
    const viewed = [seen('food', 'rau'), seen('household', 'giat')];
    const a = rankViewedPicks(viewed, [...cands, cands[0]!], 10);
    expect(a).toHaveLength(10);
    expect(new Set(a).size).toBe(10);
    expect(rankViewedPicks(viewed, [...cands].reverse(), 10)).toEqual(a);
  });
});
