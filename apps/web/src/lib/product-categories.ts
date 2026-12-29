'use client';

import type { PriceAnomaly, ProductStoryConfig } from '@tubutree/shared-types';
import { servedMediaPath } from '@tubutree/app-core/served-media';
import { apiFetch } from './client-api';

export interface CategoryProduct {
  id: string;
  name: string;
  thumbnail: string | null;
  brand: string;
  pancakeId: string | null;
  isActive: boolean;
  categoryIds: string[];
  /** Lỗi giá của phân loại đang bán; phân loại lỗi giá bị ẩn khỏi khách. API cũ chưa trả thì thiếu. */
  priceIssue?: PriceAnomaly | null;
}
export interface CategoryProductsPage {
  items: CategoryProduct[];
  total: number;
  nextCursor: string | null;
}
export interface CategoryOption {
  id: string;
  name: string;
  productCount?: number;
  /** Có mục con: không nhận thêm sản phẩm (chỉ gán vào danh mục lá). */
  hasChildren?: boolean;
}
/** Một dòng của `GET /admin/categories` (đọc tươi, không qua cache công khai). */
export interface AdminCategory {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  sortOrder: number;
  /** Sản phẩm gắn thẳng vào mục này. */
  productCount: number;
  /** Sản phẩm của mục và các mục con, mỗi sản phẩm một lần. */
  totalCount: number;
}
export interface AdminCategoryList {
  items: AdminCategory[];
  limits: { maxRoots: number; maxChildren: number };
}
export interface PancakeCategoryRow {
  id: string;
  name: string;
  path: string;
  mappedTo: string | null;
}
export interface AssignResult {
  requested: number;
  changed: number;
  unchanged: number;
  /** Sản phẩm đã đủ số danh mục tối đa nên lệnh gán bỏ qua. */
  overLimit?: { id: string; name: string }[];
  category: { id: string; name: string };
}

export const CATEGORY_PRODUCTS_PAGE_SIZE = 50;
/** Khớp CATEGORY_ASSIGN_MAX_PRODUCTS của API. */
export const ASSIGN_MAX = 500;

export const listCategoryProducts = (p: { q?: string; uncategorized: boolean; onSale?: boolean; pancakeOnly: boolean; missingImage?: boolean; cursor?: string }) => {
  const sp = new URLSearchParams({ take: String(CATEGORY_PRODUCTS_PAGE_SIZE), source: p.pancakeOnly ? 'pancake' : 'all' });
  if (p.q?.trim()) sp.set('q', p.q.trim());
  if (p.uncategorized) sp.set('uncategorized', '1');
  if (p.onSale) sp.set('onSale', '1');
  if (p.missingImage) sp.set('missingImage', '1');
  if (p.cursor) sp.set('cursor', p.cursor);
  return apiFetch<CategoryProductsPage>(`/admin/product-categories/products?${sp.toString()}`);
};
export const listAdminCategories = () => apiFetch<AdminCategoryList>('/admin/categories');
/** `confirmDirectProducts`: admin đã đồng ý để gốc đang có sản phẩm gắn thẳng thành mục cha (máy chủ trả `CATEGORY_PARENT_HAS_PRODUCTS` khi thiếu). */
export const createAdminCategory = (body: { name: string; parentId?: string | null; confirmDirectProducts?: boolean }) =>
  apiFetch<AdminCategory>('/admin/categories', { method: 'POST', body });
export const updateAdminCategory = (id: string, body: { name?: string; parentId?: string | null; confirmDirectProducts?: boolean }) =>
  apiFetch<AdminCategory>(`/admin/categories/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const reorderAdminCategories = (parentId: string | null, orderedIds: string[]) =>
  apiFetch<AdminCategoryList>('/admin/categories/order', { method: 'PUT', body: { parentId, orderedIds } });
export const deleteAdminCategory = (id: string) => apiFetch<{ id: string }>(`/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const assignCategory = (productIds: string[], categoryId: string, mode: 'ADD' | 'REMOVE') =>
  apiFetch<AssignResult>('/admin/product-categories/assign', { method: 'POST', body: { productIds, categoryId, mode } });
export const listPancakeCategories = () => apiFetch<PancakeCategoryRow[]>('/admin/pancake/categories');

export interface ProductDetail {
  id: string;
  name: string;
  brand: string;
  description: string;
  shortDesc: string | null;
  images: string[];
  isActive: boolean;
  isFeatured: boolean;
  categoryIds: string[];
  basePrice: number;
  salePrice: number | null;
  managedByPancake: boolean;
  partnerOwned: boolean;
  cannotShowReason: string | null;
  slug?: string;
  /** Cấu hình câu chuyện đã lưu; null = chưa soạn (món có bản viết sẵn thì khách thấy bản đó). API cũ chưa trả → coi như null. */
  storyConfig?: ProductStoryConfig | null;
  /** Link YouTube đã lưu (dạng `youtube.com/watch?v=`); API cũ không trả thì coi là rỗng. */
  youtubeVideos?: string[];
  /** Số video tệp (đồng bộ từ Pancake) cũng hiện ở trang sản phẩm, không sửa ở đây. */
  fileVideoCount?: number;
  /** Dữ liệu để Story Studio tự sinh kịch bản (API cũ chưa trả → bỏ qua). */
  ingredients?: unknown;
  certifications?: string[];
  variations?: { id: string; name: string }[];
  /** Tồn bán được của mọi phân loại, chỉ để xem. Chỉ GET trả; API cũ không trả. */
  webStock?: { id: string; name: string; sku: string; stock: number; isActive: boolean }[];
}
export interface ProductPatch {
  images?: string[];
  description?: string;
  shortDesc?: string | null;
  isActive?: boolean;
  isFeatured?: boolean;
  categoryIds?: string[];
  /** null = xoá cấu hình (quay về bản viết sẵn, không có thì ẩn khối). */
  storyConfig?: ProductStoryConfig | null;
  youtubeVideos?: string[];
}
/** Ảnh của món trong câu chuyện giữ ở dạng đường dẫn đã lưu (`apiFetch` ghép địa chỉ API vào): Studio nhận ra ô ảnh và lưu lại đúng dạng API đóng mã được. */
export async function getAdminProduct(id: string): Promise<ProductDetail> {
  const p = await apiFetch<ProductDetail>(`/admin/catalog-products/${encodeURIComponent(id)}`);
  for (const scene of p.storyConfig?.scenes ?? []) {
    if (scene.kind !== 'ingredient_assembly') continue;
    for (const step of scene.steps) if (step.photoUrl) step.photoUrl = servedMediaPath(step.photoUrl);
  }
  return p;
}
export const patchAdminProduct = (id: string, body: ProductPatch) =>
  apiFetch<ProductDetail>(`/admin/catalog-products/${encodeURIComponent(id)}`, { method: 'PATCH', body });

export interface StoryAssetsResult {
  images: { url: string; width: number; height: number }[];
  /** `dataUrl` WebP đã tách nền, chỉ để xem trước hoặc thêm vào ảnh sản phẩm; không lưu vào cấu hình câu chuyện. */
  cutouts: { sourceUrl: string; dataUrl: string }[];
}
export const extractStoryAssets = (id: string, body: { pageUrl?: string; imageUrls?: string[] }) =>
  apiFetch<StoryAssetsResult>(`/admin/products/${encodeURIComponent(id)}/story-assets/extract`, { method: 'POST', body });

export type StoryDraftProvider = 'antigravity' | 'anthropic' | 'deepseek' | 'gemini';
/** Bản nháp AI soạn: chỉ có cảnh lắp ghép và điểm chỉ; chưa lưu gì ở API. `warnings` là chỗ admin phải đọc trước khi Lưu. */
export interface StoryDraftResult {
  config: ProductStoryConfig;
  provider: StoryDraftProvider;
  warnings: string[];
}
/** Dài hơn ngân sách 55 giây của API (story-ai.service.ts) để nhận được bản nháp hoặc lời báo lỗi của API thay vì tự ngắt trước. */
export const STORY_DRAFT_TIMEOUT_MS = 65_000;
export const generateStoryDraft = (id: string, note: string) =>
  apiFetch<StoryDraftResult>(`/admin/products/${encodeURIComponent(id)}/story-config/generate`, {
    method: 'POST',
    body: note.trim() === '' ? {} : { note: note.trim() },
    timeoutMs: STORY_DRAFT_TIMEOUT_MS,
  });
