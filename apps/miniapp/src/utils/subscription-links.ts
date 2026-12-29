import { SUBSCRIPTIONS_IN_MINIAPP } from './features';

/** Đường dẫn Mini App trỏ tới trang Mua xoay vòng đang ẩn: nơi vẽ lối vào từ dữ liệu (thông báo, bài Cẩm nang) bỏ nút thay vì đưa khách vòng về Trang chủ. */
export function isHiddenSubscriptionPath(path: string): boolean {
  if (SUBSCRIPTIONS_IN_MINIAPP) return false;
  const [pathname = '', query = ''] = path.split('#', 1)[0]!.split('?', 2);
  return /^\/subscriptions\/?$/.test(pathname) || (pathname === '/browse' && new URLSearchParams(query).get('filter') === 'subscription');
}
