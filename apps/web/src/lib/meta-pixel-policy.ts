/**
 * Luật riêng tư của Meta Pixel (web). Pixel chỉ chạy ở các trang công khai bên dưới và chỉ khi địa chỉ không mang tham số nào ngoài tham số chiến dịch:
 * Meta tự đọc địa chỉ trang (`dl`) và trang giới thiệu (`rl`), nên mã đơn, mã mời, từ khoá tìm kiếm, `?ref=` không được lọt vào đó.
 */
export const PIXEL_PATHS: readonly string[] = [
  '/',
  '/san-pham',
  '/product',
  '/hub-san-pham',
  '/danh-muc',
  '/brand',
  '/gio-hang',
  '/thanh-toan',
  '/ban-chay',
  '/uu-dai',
  '/gio-vang',
  '/thuc-pham',
  '/hoa-tuoi',
  '/tet',
  '/mua-le',
  '/cam-nang',
  '/chien-dich',
  '/gioi-thieu',
  '/cau-chuyen',
  '/ma-giam-gia',
  '/tiet-kiem-refill',
  '/hop-xanh',
  '/ho-tro',
  '/chinh-sach',
  '/channels',
];

/** `/thanh-toan/chuyen-khoan/<mã đơn>` và các trang con của /thanh-toan mang mã đơn: chỉ chính /thanh-toan được phép. */
const EXACT_ONLY = new Set(['/', '/thanh-toan']);

const CAMPAIGN_PARAM = /^(utm_[a-z_]+|fbclid|gclid)$/;

export function pixelPathAllowed(pathname: string): boolean {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return PIXEL_PATHS.some((base) => (EXACT_ONLY.has(base) ? p === base : p === base || p.startsWith(`${base}/`)));
}

/** Địa chỉ không mang tham số nào ngoài tham số chiến dịch (rỗng cũng được). */
export function campaignOnlyQuery(search: string): boolean {
  for (const k of new URLSearchParams(search).keys()) if (!CAMPAIGN_PARAM.test(k)) return false;
  return true;
}

/** Trang này được gửi cho Meta: đường dẫn công khai + chỉ tham số chiến dịch. */
export function pixelAllowedHere(pathname: string, search: string): boolean {
  return pixelPathAllowed(pathname) && campaignOnlyQuery(search);
}

/** Trang giới thiệu (`document.referrer`) cũng được Meta đọc: bỏ khi nó là trang cùng web mang dữ liệu riêng hay có tham số lạ. Trống hoặc khác web thì chỉ xét tham số. */
export function referrerAllowed(referrer: string, siteOrigin: string): boolean {
  if (!referrer) return true;
  try {
    const u = new URL(referrer);
    if (!campaignOnlyQuery(u.search)) return false;
    return u.origin !== siteOrigin || pixelPathAllowed(u.pathname);
  } catch {
    return false;
  }
}
