import { Gift, Home, LayoutGrid, ScanLine, User, type LucideIcon } from 'lucide-react';
import { NAV_DISCOVERY_PATHS, NAV_TAB_SPECS, type NavTabId, type NavTabSpec } from '@tubutree/app-core/home-layout';
import { isWebRouteReady } from '@/lib/route-map';

/**
 * 5 mục gốc của web, cùng nhãn, thứ tự và huy hiệu với `apps/miniapp/src/components/nav-config.ts` (cả hai đọc `NAV_TAB_SPECS`
 * ở app-core); ở đây chỉ gắn biểu tượng và route web (route-map.json). Phương án A: "Ưu đãi" thay "Đơn hàng", đơn nằm ở hàng
 * trạng thái đầu trang Cá nhân. Tab giữa "Quét mã" (W42) mở `/quet-ma`; Vườn Xanh vẫn ở hàng điều hướng máy tính (`WEB_DESKTOP_NAV`).
 * Thanh đáy điện thoại và thanh đầu máy tính cùng đọc từ đây.
 */
export interface WebNavTab extends NavTabSpec {
  path: string;
  Icon: LucideIcon;
}

const WEB_VISUALS: Record<NavTabId, { path: string; Icon: LucideIcon }> = {
  home: { path: '/', Icon: Home },
  browse: { path: '/san-pham', Icon: LayoutGrid },
  scan: { path: '/quet-ma', Icon: ScanLine },
  offers: { path: '/uu-dai', Icon: Gift },
  profile: { path: '/tai-khoan', Icon: User },
};

export const WEB_NAV_TABS: readonly WebNavTab[] = NAV_TAB_SPECS.map((t) => ({ ...t, ...WEB_VISUALS[t.id] }));

export const WEB_ROOT_PATHS: readonly string[] = WEB_NAV_TABS.map((t) => t.path);

export const isWebRootPath = (pathname: string | null | undefined): boolean => !!pathname && WEB_ROOT_PATHS.includes(pathname);

/** Thanh đáy điện thoại: 5 route gốc và các trang khám phá (`NAV_DISCOVERY_PATHS`, cùng bộ với Mini App); trang khám phá vẫn giữ nút lùi nổi. */
export const showsWebBottomNav = (pathname: string | null | undefined): boolean =>
  isWebRootPath(pathname) || (!!pathname && (NAV_DISCOVERY_PATHS.web as readonly string[]).includes(pathname));

/** Mục có route web đã xong; route còn `pending` trong route-map thì ẩn để khách không bấm vào trang chưa có. */
export const readyNavTabs = (): WebNavTab[] => WEB_NAV_TABS.filter((t) => isWebRouteReady(t.path));

/**
 * Chức năng không nằm trên thanh đáy điện thoại nhưng khách máy tính cần thấy ngay ở thanh đầu và chân trang (trước đây bị giấu).
 * Cũng lọc theo route-map: route web chưa xong thì ẩn.
 */
export const WEB_PROGRAM_LINKS: readonly { path: string; label: string }[] = [
  { path: '/gio-vang', label: 'Giờ vàng' },
  { path: '/uu-dai?codes=all', label: 'Mã giảm giá' },
  { path: '/doi-rac', label: 'Đổi rác lấy quà' },
  { path: '/uu-dai?tab=rewards', label: 'Đổi quà' },
  { path: '/mua-chung', label: 'Mua chung' },
  { path: '/cong-dong', label: 'Cộng đồng' },
];

export interface ProgramLinkOptions {
  /** Chương trình Đổi rác đang bật, hoặc khách còn yêu cầu đang mở khi đã tạm dừng. Chưa biết (cấu hình chưa tải) thì false. */
  wasteVisible: boolean;
}

export const readyProgramLinks = ({ wasteVisible }: ProgramLinkOptions) =>
  WEB_PROGRAM_LINKS.filter((l) => isWebRouteReady(l.path) && (l.path !== '/doi-rac' || wasteVisible));

/**
 * Lối vào chức năng ở cột "Khám phá" của chân trang máy tính (chuyển từ `site-footer.tsx`, giữ nguyên thứ tự và chữ). Dữ liệu thuần chuỗi, KHÔNG nhập mô-đun chữ của Refill/Kênh/Cẩm nang:
 * tệp này nằm trong JS tải đầu của thanh đầu và thanh đáy, nên các chuỗi ghi thẳng ở đây và spec `web-nav.spec.ts` đối chiếu từng chuỗi với nguồn chữ (`refillLandingCopy`, `channelsCopy`,
 * `fillCopy('guide.title')`, `GUIDE_PATH`) để không lệch. `webOnly`: trang chỉ có trên web (không có dòng trong route-map), luôn hiện. Bản Refill chỉ hiện khi cờ Refill bật (chân trang lọc).
 */
export interface DiscoverLink {
  to: string;
  label: string;
  external?: boolean;
  webOnly?: boolean;
}

export const REFILL_DISCOVER_PATH = '/tiet-kiem-refill';

export const DISCOVER_LINKS: readonly DiscoverLink[] = [
  { to: '/san-pham', label: 'Danh mục sản phẩm' },
  { to: '/ban-chay', label: 'Bán chạy nhất' },
  { to: REFILL_DISCOVER_PATH, label: 'Tiết kiệm với Refill' },
  { to: '/uu-dai', label: 'Ưu đãi' },
  { to: '/gio-vang', label: 'Giờ vàng' },
  // Mã giảm giá nằm trong hub Ưu đãi; `?codes=all` mở sẵn cả danh sách mã nhận được (đích cũ /ma-giam-gia chỉ còn là chuyển hướng).
  { to: '/uu-dai?codes=all', label: 'Mã giảm giá' },
  { to: '/bo-qua-tang', label: 'Bộ quà tặng' },
  { to: '/mua-chung', label: 'Mua chung' },
  { to: '/cong-dong', label: 'Cộng đồng' },
  { to: '/cau-chuyen', label: 'Câu chuyện thương hiệu' },
  { to: '/cam-nang', label: 'Cẩm nang', webOnly: true },
  { to: 'https://blog.tubutree.com', label: 'Blog', external: true },
  { to: '/gioi-thieu', label: 'Về Tubu Tree' },
  { to: '/channels', label: 'Kênh chính thức Tubu Tree', webOnly: true },
];

export interface WebDesktopNavItem {
  path: string;
  label: string;
  matchPrefixes: readonly string[];
  /** Chỉ hiện từ `lg` (1024px): ở 768px–1023px hàng 5 mục chính đã gần kín, mục thêm sẽ đẩy mục cuối ra ngoài màn. */
  wideOnly?: boolean;
}

/**
 * 5 mục điều hướng ổn định trên thanh đầu máy tính (W171): không cuộn ngang ở 768px–1440px,
 * không chờ `useWasteVisible()` chèn muộn gây nhảy bố cục sau hydrate. "Bộ quà tặng" là mục thứ 6, chỉ hiện từ `lg`
 * (dưới `lg` vẫn vào được từ chân trang và "Xem tất cả" của Combo tiết kiệm ở Trang chủ); mục có trong HTML từ khung đầu, ẩn bằng CSS.
 */
export const WEB_DESKTOP_NAV: readonly WebDesktopNavItem[] = [
  { path: '/san-pham', label: 'Sản phẩm', matchPrefixes: ['/san-pham'] },
  { path: '/bo-qua-tang', label: 'Bộ quà tặng', matchPrefixes: ['/bo-qua-tang'], wideOnly: true },
  { path: '/vuon-xanh', label: 'Vườn Xanh', matchPrefixes: ['/vuon-xanh'] },
  { path: '/doi-rac', label: 'Đổi rác & Kho quà', matchPrefixes: ['/doi-rac', '/kho-qua'] },
  { path: '/mua-chung', label: 'Mua chung & Xoay vòng', matchPrefixes: ['/mua-chung', '/uu-dai', '/gio-vang'] },
  { path: '/cau-chuyen', label: 'Hành trình nguyên liệu', matchPrefixes: ['/cau-chuyen'] },
];

export const isDesktopNavActive = (pathname: string | null | undefined, item: WebDesktopNavItem): boolean =>
  !!pathname && item.matchPrefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * Bộ nhãn đơn (cờ `web.nav_labels_v2_enabled`, mặc định TẮT): bỏ dấu "&" ở hai nhãn ghép của thanh đầu máy tính. Chỉ đổi CHỮ; đường dẫn, thứ tự và mục nào hiện không đổi
 * (kể cả `matchPrefixes`, nên "Kho quà", "Ưu đãi", "Giờ vàng" vẫn làm sáng đúng mục). Khoá là `path` của mục.
 */
export const NAV_LABELS_V2: Readonly<Record<string, string>> = {
  '/doi-rac': 'Đổi rác lấy quà',
  '/mua-chung': 'Mua chung và ưu đãi',
};

export interface DesktopNavOptions {
  /** Cờ `webNavLabelsV2Enabled` của cấu hình công khai; chỉ `true` mới đổi nhãn. */
  labelsV2?: boolean;
}

export const webNavLabelsV2On = (cfg: { webNavLabelsV2Enabled?: unknown } | null | undefined): boolean => cfg?.webNavLabelsV2Enabled === true;

/** Hàng điều hướng của thanh đầu máy tính: 5 trụ cột ổn định, không lặp "Trang chủ" (logo) và "Cá nhân" (nút tài khoản). Cờ tắt trả đúng các mục gốc. */
export const readyDesktopNav = (opts: DesktopNavOptions = {}): WebDesktopNavItem[] =>
  WEB_DESKTOP_NAV.filter((t) => isWebRouteReady(t.path)).map((t) => (opts.labelsV2 && NAV_LABELS_V2[t.path] ? { ...t, label: NAV_LABELS_V2[t.path]! } : t));

export type WebNavSnapshot = {
  tabs: { href: string; label: string }[];
  desktop: { href: string; label: string }[];
  program: { href: string; label: string }[];
  discover: { href: string; label: string }[];
};

/**
 * Ảnh chụp (href, nhãn) của mọi danh sách điều hướng, theo thứ tự khai báo và KHÔNG lọc theo route-map (để so sánh ổn định). Cờ tắt phải ra đúng ảnh chụp đã khoá ở spec;
 * cờ bật chỉ đổi nhãn nên tập href không giảm.
 */
export function webNavSnapshot(opts: DesktopNavOptions = {}): WebNavSnapshot {
  return {
    tabs: WEB_NAV_TABS.map((t) => ({ href: t.path, label: t.label })),
    desktop: WEB_DESKTOP_NAV.map((t) => ({ href: t.path, label: opts.labelsV2 && NAV_LABELS_V2[t.path] ? NAV_LABELS_V2[t.path]! : t.label })),
    program: WEB_PROGRAM_LINKS.map((l) => ({ href: l.path, label: l.label })),
    discover: DISCOVER_LINKS.map((l) => ({ href: l.to, label: l.label })),
  };
}
