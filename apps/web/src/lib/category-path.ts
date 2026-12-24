/** Địa chỉ của một danh mục trên web: `/danh-muc/<slug>`. Mini App vẫn dùng `/browse?category=<id>`. */
export const CATEGORY_PATH = '/danh-muc';

/** Cùng khuôn với luật slug của middleware: slug ngoài khuôn bị trả 404 trước khi tới trang, nên không được sinh liên kết tới nó. */
export const CATEGORY_SLUG_MAX = 120;
const SLUG = /^[A-Za-z0-9_-]+$/;
const CATEGORY_PAGE = /^\/danh-muc\/([^/]+)$/;

export interface CategoryRef {
  id: string;
  slug?: string | null;
}

export const isCategorySlug = (slug: string | null | undefined): slug is string => !!slug && slug.length <= CATEGORY_SLUG_MAX && SLUG.test(slug);

/** Danh mục chưa có slug dùng được (dữ liệu cũ) giữ địa chỉ theo id: vẫn mở đúng danh mục, thay vì dẫn tới trang 404. */
export const categoryPath = (c: CategoryRef): string => (isCategorySlug(c.slug) ? `${CATEGORY_PATH}/${c.slug}` : `/san-pham?category=${encodeURIComponent(c.id)}`);

/** Slug của trang danh mục đang mở; đường dẫn khác thì null. */
export const categorySlugOf = (pathname: string | null | undefined): string | null => CATEGORY_PAGE.exec(pathname ?? '')?.[1] ?? null;
