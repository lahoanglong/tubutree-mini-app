import { describe, expect, it } from 'vitest';
import {
  changedFacetFilters, facetFilterChips, facetFilterCount, facetFilterQuery, offeredFacets, parseFacetFilters, toggleFacet, writeFacetFilters,
  type FacetOption,
} from './facet-filters';

const params = (q: string) => new URLSearchParams(q);
const url = (s: Parameters<typeof writeFacetFilters>[0]) => {
  const p = new URLSearchParams();
  writeFacetFilters(s, p);
  return p.toString();
};

describe('parse / write (một trạng thái một URL)', () => {
  it('bỏ khoá lạ và trùng, giữ thứ tự khai báo, nhóm rỗng không có mặt', () => {
    expect(parseFacetFilters(params('use=rua-tay,giat,giat,xyz&scent='))).toEqual({ use: ['giat', 'rua-tay'] });
    expect(parseFacetFilters(params('scent=cam&use=giat'))).toEqual({ use: ['giat'], scent: ['cam'] });
    expect(parseFacetFilters(params(''))).toEqual({});
  });
  it('ghi theo thứ tự cố định bất kể thứ tự vào; vòng tròn parse → write → parse không đổi', () => {
    expect(url({ scent: ['cam'], use: ['rua-tay', 'giat'] })).toBe('use=giat%2Crua-tay&scent=cam');
    const s = parseFacetFilters(params('scent=bac-ha,cam&use=lau-don'));
    expect(parseFacetFilters(params(url(s)))).toEqual(s);
    expect(url({})).toBe('');
  });
});

describe('tham số API, đếm, đổi', () => {
  it('query chỉ có nhóm đang chọn, nối bằng dấu phẩy', () => {
    expect(facetFilterQuery({ use: ['giat', 'rua-tay'], scent: [] })).toEqual({ use: 'giat,rua-tay' });
    expect(facetFilterQuery({})).toEqual({});
  });
  it('badge đếm theo NHÓM, không theo khoá', () => {
    expect(facetFilterCount({ use: ['giat', 'rua-tay'], scent: ['cam'] })).toBe(2);
    expect(facetFilterCount({ use: ['giat'] })).toBe(1);
    expect(facetFilterCount({})).toBe(0);
  });
  it('toggleFacet bật rồi tắt đúng khoá, giữ thứ tự khai báo, không đụng nhóm kia', () => {
    const a = toggleFacet({ scent: ['cam'] }, 'use', 'rua-tay');
    const b = toggleFacet(a, 'use', 'giat');
    expect(b).toEqual({ scent: ['cam'], use: ['giat', 'rua-tay'] });
    expect(toggleFacet(b, 'use', 'giat')).toEqual({ scent: ['cam'], use: ['rua-tay'] });
  });
  it('changedFacetFilters báo nhóm đã đổi (cho sự kiện filter_applied)', () => {
    expect(changedFacetFilters({ use: ['giat'] }, { use: ['giat'], scent: ['cam'] })).toEqual(['scent']);
    expect(changedFacetFilters({ use: ['giat'] }, { use: ['giat'] })).toEqual([]);
    expect(changedFacetFilters({}, { use: ['giat'], scent: ['cam'] })).toEqual(['use', 'scent']);
  });
});

describe('chip đang lọc', () => {
  it('mỗi khoá một chip có nhãn, gỡ đúng khoá đó', () => {
    const chips = facetFilterChips({ use: ['giat', 'rua-tay'], scent: ['cam'] });
    expect(chips.map((c) => [c.key, c.label])).toEqual([['use:giat', 'Giặt giũ'], ['use:rua-tay', 'Rửa tay'], ['scent:cam', 'Cam']]);
    expect(chips[0]!.patch).toEqual({ use: ['rua-tay'] });
    expect(chips[2]!.patch).toEqual({ scent: [] });
  });
});

describe('offeredFacets', () => {
  const available: FacetOption[] = [
    { kind: 'use', key: 'giat', label: 'Giặt giũ', count: 12 },
    { kind: 'use', key: 'toc', label: 'Chăm sóc tóc', count: 0 },
    { kind: 'scent', key: 'cam', label: 'Cam', count: 8 },
  ];
  it('chỉ mời khoá còn sản phẩm, theo thứ tự khai báo', () => {
    const o = offeredFacets(available);
    expect(o.use).toEqual([{ key: 'giat', label: 'Giặt giũ', count: 12 }]);
    expect(o.scent).toEqual([{ key: 'cam', label: 'Cam', count: 8 }]);
  });
  it('khoá đang chọn vẫn hiện dù đã hết (gỡ được), kể cả khi máy chủ không còn nhắc tới nó', () => {
    const o = offeredFacets(available, { use: ['toc'], scent: ['que'] });
    expect(o.use.map((x) => x.key)).toEqual(['giat', 'toc']);
    expect(o.scent.map((x) => x.key)).toEqual(['cam', 'que']);
    expect(o.scent[1]!.count).toBe(0);
  });
  it('chưa có danh sách máy chủ (API cũ, đang tải): không mời gì', () => {
    expect(offeredFacets(undefined, { use: ['giat'] })).toEqual({ use: [], scent: [] });
  });
});
