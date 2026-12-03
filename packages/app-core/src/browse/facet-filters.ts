/**
 * Bộ lọc "Công dụng" và "Mùi hương" của Danh mục, chung cho web và Mini App: cùng tham số URL (`use=giat,rua-tay`, `scent=cam`), cùng tham số
 * API (`GET /products?use=…&scent=…`), cùng nhãn chip và cùng tên sự kiện `filter_applied` (`use`, `scent`). Khác `intent-filters` (hai công
 * tắc) ở chỗ mỗi nhóm chọn được nhiều khoá: nhiều khoá trong một nhóm là "hoặc", hai nhóm với nhau là "và". Danh sách khoá và nhãn nằm ở
 * `@tubutree/shared-types` (`PRODUCT_FACETS`), cùng bảng máy chủ dùng để lọc.
 */
import { PRODUCT_FACETS, facetLabel, parseFacetList, type ProductFacetKind } from '@tubutree/shared-types';

export type FacetFilterState = { use?: string[]; scent?: string[] };

export const FACET_KINDS: readonly ProductFacetKind[] = ['use', 'scent'];

/** Khoá URL mà trạng thái Browse sở hữu. */
export const FACET_FILTER_PARAM_KEYS: readonly ProductFacetKind[] = FACET_KINDS;

/** Tên nhóm ở ô chọn của Bộ lọc. */
export const FACET_GROUP_LABEL: Record<ProductFacetKind, string> = { use: 'Công dụng', scent: 'Mùi hương' };

/** Một lựa chọn máy chủ báo còn sản phẩm (`GET /products/facets`). */
export interface FacetOption {
  kind: ProductFacetKind;
  key: string;
  label: string;
  count: number;
}

const keysOf = (s: FacetFilterState, kind: ProductFacetKind): string[] => parseFacetList(kind, (s[kind] ?? []).join(','));

/** `?use=giat,xyz&scent=cam` → `{ use: ['giat'], scent: ['cam'] }`; khoá lạ bị bỏ, nhóm rỗng không có mặt trong kết quả. */
export function parseFacetFilters(params: URLSearchParams): FacetFilterState {
  const out: FacetFilterState = {};
  for (const kind of FACET_KINDS) {
    const keys = parseFacetList(kind, params.get(kind));
    if (keys.length > 0) out[kind] = keys;
  }
  return out;
}

/** Ghi các nhóm đang chọn vào `p` theo thứ tự khai báo: một trạng thái một URL. */
export function writeFacetFilters(s: FacetFilterState, p: URLSearchParams): void {
  for (const kind of FACET_KINDS) {
    const keys = keysOf(s, kind);
    if (keys.length > 0) p.set(kind, keys.join(','));
  }
}

/** Tham số `GET /products`: chỉ nhóm đang chọn (API cũ không biết hai khoá này, gửi vắng thì không bị 400). */
export function facetFilterQuery(s: FacetFilterState): { use?: string; scent?: string } {
  const out: { use?: string; scent?: string } = {};
  for (const kind of FACET_KINDS) {
    const keys = keysOf(s, kind);
    if (keys.length > 0) out[kind] = keys.join(',');
  }
  return out;
}

/** Số NHÓM đang lọc (cộng vào badge nút "Bộ lọc", như nhãn hàng nhiều giá trị chỉ tính một). */
export function facetFilterCount(s: FacetFilterState): number {
  return FACET_KINDS.filter((kind) => keysOf(s, kind).length > 0).length;
}

/** Bật/tắt một khoá; trả danh sách mới theo thứ tự khai báo (không đụng nhóm kia). */
export function toggleFacet(s: FacetFilterState, kind: ProductFacetKind, key: string): FacetFilterState {
  const current = keysOf(s, kind);
  const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
  return { ...s, [kind]: parseFacetList(kind, next.join(',')) };
}

/** Nhóm đổi giữa trạng thái cũ và nháp (sự kiện `filter_applied`). */
export function changedFacetFilters(before: FacetFilterState, after: FacetFilterState): ProductFacetKind[] {
  return FACET_KINDS.filter((kind) => keysOf(before, kind).join(',') !== keysOf(after, kind).join(','));
}

/** Chip "đang lọc" gỡ được từng khoá, theo thứ tự khai báo. Khoá không còn trong bảng (link cũ) thì không có chip. */
export function facetFilterChips(s: FacetFilterState): { key: string; label: string; patch: FacetFilterState }[] {
  return FACET_KINDS.flatMap((kind) =>
    keysOf(s, kind).map((key) => ({
      key: `${kind}:${key}`,
      label: facetLabel(kind, key) ?? key,
      patch: { [kind]: keysOf(s, kind).filter((k) => k !== key) } as FacetFilterState,
    })),
  );
}

/**
 * Các lựa chọn mời ở Bộ lọc, theo từng nhóm: khoá máy chủ báo còn sản phẩm, cộng khoá đang chọn dù đã hết (khách vẫn thấy và bỏ chọn được).
 * Chưa có danh sách của máy chủ (API cũ, đang tải) thì không mời gì: không bày lựa chọn có thể dẫn tới danh sách rỗng.
 */
export function offeredFacets(available: readonly FacetOption[] | undefined, current: FacetFilterState = {}): Record<ProductFacetKind, { key: string; label: string; count: number | null }[]> {
  const out: Record<ProductFacetKind, { key: string; label: string; count: number | null }[]> = { use: [], scent: [] };
  if (!available) return out;
  for (const kind of FACET_KINDS) {
    const chosen = new Set(keysOf(current, kind));
    for (const f of PRODUCT_FACETS.filter((x) => x.kind === kind)) {
      const hit = available.find((a) => a.kind === kind && a.key === f.key);
      if (hit && hit.count > 0) out[kind].push({ key: f.key, label: f.label, count: hit.count });
      else if (chosen.has(f.key)) out[kind].push({ key: f.key, label: f.label, count: hit?.count ?? 0 });
    }
  }
  return out;
}
