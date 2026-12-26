'use client';

import { type InboxKey, type StaffPermission } from '@/lib/admin-client';
import { CASHBACK_ENABLED } from '@tubutree/app-core/features';
import { fold, words, type NavGroup, type NavItem } from '@/components/admin/admin-nav';
import type { ConfigSectionId } from '@/components/admin/config-section-tabs';
import type { WasteSeed } from '@/components/admin/waste-tab';

export type Tab =
  | 'inbox'
  | 'opsHealth'
  | 'waste'
  | 'attendance'
  | 'staffRoster'
  | 'shiftApproval'
  | 'payroll'
  | 'dashboard'
  | 'dealers'
  | 'b2bInquiries'
  | 'dealerClaims'
  | 'dealerAccounts'
  | 'dealerPrices'
  | 'commissionRates'
  | 'productCategories'
  | 'engagement'
  | 'community'
  | 'supportChat'
  | 'payouts'
  | 'customerRefunds'
  | 'orders'
  | 'externalOrders'
  | 'externalClaims'
  | 'returns'
  | 'users'
  | 'config'
  | 'coupons'
  | 'brands'
  | 'flashSales'
  | 'campaigns'
  | 'bundles'
  | 'faqs'
  | 'contentKit'
  | 'academy'
  | 'quickReplies'
  | 'notificationTemplates'
  | 'merchantProducts'
  | 'storefronts'
  | 'merchantFulfilment'
  | 'cashback'
  | 'posCredits'
  | 'reviews'
  | 'subscriptions'
  | 'analytics'
  | 'launchWatch'
  | 'noel'
  | 'growth'
  | 'catalogQuality'
  | 'merchShelves'
  | 'refillPairs'
  | 'reports';

/** Từ khoá của mục Cấu hình: chủ gõ theo cách gọi hằng ngày ("bật tắt", "cờ", "win-back"...) cũng ra mục này. */
const CONFIG_KEYWORDS = 'cài đặt bật tắt tính năng bật/tắt tính năng cờ flag win-back winback zalo đăng nhập điểm xanh thông tin cửa hàng chính sách luật đối tác hoa hồng tham số json kỹ thuật cấu hình';

const CONFIG_SECTION_KEYWORDS: readonly (readonly [ConfigSectionId, string])[] = [
  ['bat-tat-tinh-nang', 'bật tắt bật/tắt tính năng'],
  ['diem-xanh', 'điểm xanh'],
  ['thong-tin-cua-hang', 'thông tin cửa hàng'],
  ['chinh-sach', 'chính sách'],
  ['luat-doi-tac', 'luật đối tác hoa hồng'],
  ['cai-dat-ky-thuat', 'tham số json kỹ thuật'],
];

/** Tab con của Cấu hình ứng với chữ gõ ở ô "Tìm mục"; null thì mở Cấu hình như thường. Dưới 4 ký tự khớp quá rộng nên bỏ qua. */
export function configSectionForQuery(query: string): ConfigSectionId | null {
  const q = fold(query.trim());
  if (q.length < 4) return null;
  return CONFIG_SECTION_KEYWORDS.find(([, words]) => fold(words).includes(q))?.[0] ?? null;
}

/** `under`: tab nằm chung mục menu với tab kia (hàng tab ở đầu màn). Người xem không có quyền tab kia thì mục menu dẫn vào tab đầu tiên họ mở được. */
type TabItem = NavItem<Tab> & { under?: Tab };

/**
 * Mục quản trị theo nhóm việc (ADMINOPS-13): trước đây là một dải 24 tab cuộn ngang. Khoá `k` giữ nguyên để link cũ
 * (`/admin?tab=orders&pancake=attention`...) vẫn mở đúng chỗ. Mỗi mục chỉ nằm ở một nhóm: "Hay dùng" không chép mục của nhóm khác.
 */
const NAV_GROUPS: { label: string; items: TabItem[] }[] = [
  {
    label: 'Hay dùng',
    items: [
      { k: 'inbox', label: 'Hôm nay', total: true },
      { k: 'orders', label: 'Đơn hàng' },
      { k: 'productCategories', label: 'Sản phẩm', keywords: 'ảnh mô tả sửa sản phẩm danh mục ẩn hiện nổi bật' },
      { k: 'config', label: 'Cấu hình', keywords: CONFIG_KEYWORDS },
    ],
  },
  {
    label: 'Tổng quan',
    items: [
      { k: 'dashboard', label: 'Tổng quan chỉ số' },
      { k: 'growth', label: 'Trung tâm tăng trưởng', keywords: 'phễu chuyển đổi quay lại mua lần 2 game công tắc game ghép cặp đoán xuất xứ giỏ đúng việc chọn chuẩn xanh căn bếp không nhựa điểm danh trần điểm xanh hộ chiếu xanh mời bạn mss zalo banner miễn phí giao quà tặng 0đ' },
      { k: 'analytics', label: 'Giữ chân khách & chỉ số chính' },
      { k: 'launchWatch', label: 'Theo dõi 72h sau launch', keywords: 'launch phễu đổi rác gian lận đơn thứ hai 72 giờ' },
      { k: 'noel', label: 'Noel', keywords: 'noel giáng sinh cây thông tuyết lịch quà trang trí thiệp quay lại hôm sau game thưởng' },
      { k: 'reports', label: 'Báo cáo' },
    ],
  },
  {
    label: 'Bán hàng',
    items: [
      { k: 'catalogQuality', label: 'Kiểm tra catalog', keywords: 'dán danh sách sửa nhiều món thẻ dịp ẩn hiện hoàn tác chất lượng catalog quét dữ liệu ảnh vỡ thiếu phân loại mô tả ngắn thực phẩm hoa thiếu ảnh ảnh lệch tên mô tả trống pancake kiểm tra csv tồn kho giả biến thể giá 0 mô tả AI thống kê AI tư vấn' },
      { k: 'merchShelves', label: 'Xếp kệ', keywords: 'ghim món đầu kệ trang chủ bán chạy danh mục gợi ý hôm nay tubu chọn cho bạn sắp xếp nổi bật lối vào trống' },
      { k: 'refillPairs', label: 'Cặp Refill', keywords: 'refill túi can đổi chai ghép cặp mua lại món quen giỏ dung tích 10L' },
      { k: 'externalOrders', label: 'Đơn ngoài app' },
      { k: 'returns', label: 'Đổi / Trả' },
      { k: 'customerRefunds', label: 'Hoàn tiền khách' },
      ...(CASHBACK_ENABLED ? [{ k: 'cashback' as const, label: 'Hoàn tiền sàn ngoài' }] : []),
      { k: 'subscriptions', label: 'Gói định kỳ' },
    ],
  },
  {
    label: 'Khách hàng',
    items: [
      { k: 'users', label: 'Người dùng' },
      { k: 'reviews', label: 'Đánh giá' },
      { k: 'community', label: 'Cộng đồng' },
      { k: 'supportChat', label: 'Chat CSKH' },
      { k: 'quickReplies', label: 'CSKH mẫu tin nhanh' },
    ],
  },
  {
    label: 'Khuyến mãi và điểm',
    items: [
      { k: 'coupons', label: 'Mã giảm giá' },
      { k: 'flashSales', label: 'Giờ vàng' },
      { k: 'posCredits', label: 'Tích điểm tại quầy', keywords: 'điểm xanh sổ quầy thu ngân cộng điểm cửa hàng pos' },
      { k: 'externalClaims', label: 'Tích điểm đơn sàn', keywords: 'điểm xanh shopee lazada tiktok sàn ảnh đơn khách gửi duyệt ảnh đơn' },
      { k: 'campaigns', label: 'Chiến dịch' },
      { k: 'bundles', label: 'Combo và mua kèm' },
    ],
  },
  {
    label: 'Đổi rác và game',
    items: [
      { k: 'waste', label: 'Đổi rác' },
      { k: 'engagement', label: 'Nhiệm vụ' },
    ],
  },
  {
    label: 'Đại lý và đối tác',
    items: [
      { k: 'dealers', label: 'Đại lý', keywords: 'hồ sơ đại lý duyệt hồ sơ giấy tờ bậc đại lý chiết khấu' },
      { k: 'dealerAccounts', label: 'Công nợ đại lý', under: 'dealers', keywords: 'đại lý & công nợ đại lý dư nợ hạn mức ghi nhận thanh toán trả nợ báo đã chuyển' },
      { k: 'dealerClaims', label: 'Thưởng đại lý', under: 'dealers', keywords: 'thưởng đại lý yêu cầu nhận thưởng trao thưởng mốc doanh số' },
      { k: 'dealerPrices', label: 'Lịch sử giá đại lý', under: 'dealers', keywords: 'lịch sử giá đại lý đổi giá sỉ' },
      { k: 'b2bInquiries', label: 'Quà doanh nghiệp', keywords: 'báo giá quà tặng doanh nghiệp b2b công ty hộp quà tết hoa sự kiện' },
      { k: 'commissionRates', label: 'Hoa hồng & giá sỉ' },
      { k: 'payouts', label: 'Thuế TNCN hoa hồng' },
      { k: 'merchantProducts', label: 'Duyệt SP đối tác' },
      { k: 'merchantFulfilment', label: 'Đơn đối tác & đối soát' },
      { k: 'storefronts', label: 'Gian hàng' },
      { k: 'brands', label: 'Nhãn hàng' },
    ],
  },
  {
    label: 'Nội dung',
    items: [
      { k: 'faqs', label: 'Câu hỏi thường gặp' },
      { k: 'contentKit', label: 'Bộ nội dung CTV' },
      { k: 'academy', label: 'Học viện CTV' },
      { k: 'notificationTemplates', label: 'Mẫu thông báo', keywords: 'zns zalo mã mẫu tin nhắn thông báo template' },
    ],
  },
  {
    label: 'Nhân sự',
    items: [
      { k: 'staffRoster', label: 'Nhân sự & quyền', keywords: 'nhân viên phân quyền nhóm quyền cskh kho marketing kế toán gán quyền vai trò' },
      { k: 'shiftApproval', label: 'Duyệt ca' },
      { k: 'payroll', label: 'Lương' },
      { k: 'attendance', label: 'Chấm công' },
    ],
  },
  {
    label: 'Cài đặt',
    items: [
      { k: 'opsHealth', label: 'Sức khoẻ hệ thống', keywords: 'sức khoẻ hệ thống lỗi cron zalo mss pancake kết nối chậm cảnh báo giám sát trạng thái' },
    ],
  },
];
export const TABS = NAV_GROUPS.flatMap((g) => g.items);
export const DEFAULT_TAB: Tab = 'inbox';

const tabItem = (k: string) => TABS.find((t) => t.k === k);

/** Các tab người xem mở được trong cùng mục menu với `k`, đúng thứ tự hàng tab; tab đứng riêng thì chỉ có chính nó. */
export function tabsOf(k: string, allowed: ReadonlySet<Tab>): Tab[] {
  const root = tabItem(k)?.under ?? k;
  return TABS.filter((t) => (t.k === root || t.under === root) && allowed.has(t.k)).map((t) => t.k);
}

/** Mục menu của tab: các tab gộp dùng chung mục mang khoá của tab đầu tiên người xem mở được. */
export const navItemOf = (tab: Tab, allowed: ReadonlySet<Tab>): Tab => tabsOf(tab, allowed)[0] ?? tab;

/** Tab cần mở khi chọn mục `k` từ ô "Tìm mục": chữ gõ chỉ có trong từ khoá của một tab gộp thì vào thẳng tab đó. Dưới 4 ký tự khớp bỏ dấu quá rộng nên chỉ nhận nguyên từ có dấu ("nợ"). */
export function tabForQuery(k: Tab, query: string): Tab {
  const q = fold(query.trim());
  const text = (t: TabItem) => `${t.label} ${t.keywords ?? ''}`;
  const has = (t: TabItem | undefined) => !!t && (q.length < 4 ? words(text(t)).includes(words(query)) : fold(text(t)).includes(q));
  if (!q || has(tabItem(k))) return k;
  const root = tabItem(k)?.under ?? k;
  return TABS.filter((t) => t.under === root).find(has)?.k ?? k;
}

/** Mục menu dẫn sang trang riêng, không phải tab: nên không nằm trong `Tab`, `NAV_GROUPS` hay `STAFF_TABS` mà chỉ gắn vào menu của ADMIN (xem `adminNavGroups`). */
type AdminPageKey = 'catalogWpImages' | 'ecoFacts' | 'searchTerms' | 'guide' | 'goLive' | 'stockReconcile' | 'restockPlan' | 'packingDesk' | 'sellerLinks' | 'shortLinks' | 'eventWheel' | 'wheelCampaign' | 'promoRoi' | 'reminderPreview' | 'campaignWatch' | 'weeklyReport' | 'repurchaseCalls';
type NavKey = Tab | AdminPageKey;
const ADMIN_PAGE_KEYS: ReadonlySet<NavKey> = new Set<AdminPageKey>(['catalogWpImages', 'ecoFacts', 'searchTerms', 'guide', 'goLive', 'stockReconcile', 'restockPlan', 'packingDesk', 'sellerLinks', 'shortLinks', 'eventWheel', 'wheelCampaign', 'promoRoi', 'reminderPreview', 'campaignWatch', 'weeklyReport', 'repurchaseCalls']);
/** Trang riêng có API mở thêm cho một nhóm nhân viên (`@AllowStaff`): nhân viên có nhóm đó cũng thấy lối vào, miễn mục neo nằm trong menu của họ. */
type AdminPageLink = NavItem<NavKey> & { staff?: StaffPermission };
export const isTabKey = (k: NavKey): k is Tab => !ADMIN_PAGE_KEYS.has(k);

/**
 * Trang riêng chỉ ADMIN mở được (API của chúng chỉ nhận ADMIN), xếp ngay sau mục tab neo: bổ sung ảnh dưới "Kiểm tra catalog" (API ảnh WordPress),
 * Sự thật xanh, Từ khoá tìm kiếm và Cẩm nang cuối nhóm Nội dung (`admin/eco-facts`, `admin/search-synonyms`, `admin/articles`), Bảng kiểm Giờ G ngay sau "Sức khoẻ hệ thống" (`admin/golive`).
 * Cẩm nang có `staff: 'MARKETING'`: nhân viên nhóm đó soạn và gửi duyệt, chỉ ADMIN đăng.
 */
const ADMIN_PAGE_LINKS: Partial<Record<Tab, AdminPageLink[]>> = {
  growth: [
    {
      k: 'weeklyReport',
      label: 'Báo cáo tuần',
      href: '/admin/bao-cao-tuan',
      keywords: 'báo cáo tuần tăng trưởng tuần này tuần trước khách từ đâu nguồn khách phễu rơi bài ra đơn tìm không ra chép tóm tắt',
    },
  ],
  catalogQuality: [
    {
      k: 'catalogWpImages',
      label: 'Bổ sung ảnh hàng loạt',
      href: '/admin/catalog-wp-images',
      keywords: 'ảnh sản phẩm thiếu ảnh kéo thả dán ảnh duyệt ảnh wordpress tubutree.com tải ảnh đại diện',
    },
  ],
  notificationTemplates: [
    {
      k: 'ecoFacts',
      label: 'Sự thật xanh',
      href: '/admin/su-that-xanh',
      keywords: 'sự thật xanh nhãn xanh bao bì nhựa gram can refill trả vỏ nguồn giấy tờ hộ chiếu xanh eco facts điểm cộng xanh',
    },
    {
      k: 'searchTerms',
      label: 'Từ khoá tìm kiếm',
      href: '/admin/tu-khoa-tim',
      keywords: 'từ khoá tìm kiếm từ đồng nghĩa ô tìm gõ sai tìm phổ biến cụm dự phòng synonym',
    },
    {
      k: 'guide',
      label: 'Cẩm nang',
      href: '/admin/cam-nang',
      staff: 'MARKETING',
      keywords: 'cẩm nang bài viết blog seo mẹo hướng dẫn quà tết đăng bài nháp tubutree.com/cam-nang',
    },
    {
      k: 'eventWheel',
      label: 'Sự kiện quay quà',
      href: '/admin/su-kien-quay-qua',
      keywords: 'sự kiện quay quà vòng quay giáng sinh noel tết 8/3 20/10 túi quà nhiệm vụ follow',
    },
    {
      k: 'wheelCampaign',
      label: 'Chiến dịch vòng quay',
      href: '/admin/chien-dich-vong-quay',
      keywords: 'chiến dịch vòng quay tỉ lệ trúng nhiệm vụ follow thống kê lượt quay nâng đơn 199k giáng sinh tết 8/3',
    },
    {
      k: 'promoRoi',
      label: 'Hiệu quả khuyến mãi',
      href: '/admin/hieu-qua-khuyen-mai',
      keywords: 'hiệu quả khuyến mãi roi lãi lỗ chi phí quà freeship miễn phí giao doanh thu tăng thêm vòng quay đơn 199k biên lãi giáng sinh tết',
    },
    {
      k: 'reminderPreview',
      label: 'Xem trước tin nhắc',
      href: '/admin/xem-truoc-tin-nhac',
      keywords: 'xem trước tin nhắc khách quay lại giỏ bỏ quên mua lại refill zalo zns báo giá món đã xem số khách nhận',
    },
    {
      k: 'sellerLinks',
      label: 'Link bán hàng',
      href: '/admin/link-ban-hang',
      keywords: 'link bán hàng gửi tay zalo nhóm khách quen facebook thẻ hộp hàng mã qr mẫu tin nguồn đơn kết quả theo link',
    },
    {
      k: 'shortLinks',
      label: 'Link rút gọn',
      href: '/admin/link-ngan',
      keywords: 'link rút gọn tubutree.com/t mã qr rút gọn đường dẫn gửi tin thu hồi link utm',
    },
  ],
  quickReplies: [
    {
      k: 'repurchaseCalls',
      label: 'Khách tới lúc mua lại',
      href: '/admin/goi-mua-lai',
      staff: 'CSKH',
      keywords: 'gọi mua lại khách tới lúc mua lại gọi điện khách cũ sắp hết hàng chu kỳ dùng hết khách vãng lai số điện thoại',
    },
  ],
  returns: [
    {
      k: 'stockReconcile',
      label: 'Đối soát tồn Pancake',
      href: '/admin/doi-soat-kho',
      staff: 'KHO',
      keywords: 'đối soát tồn kho pancake lệch tồn âm tồn chưa gắn pancake biến thể sku đồng bộ kho',
    },
    {
      k: 'restockPlan',
      label: 'Kế hoạch nhập hàng',
      href: '/admin/doi-soat-kho?tab=nhap-hang',
      staff: 'KHO',
      keywords: 'kế hoạch nhập hàng đặt hàng nhà cung cấp ncc sắp hết hàng tốc độ bán đủ bán báo hàng về chuông khách chờ file csv',
    },
    {
      k: 'packingDesk',
      label: 'Quét đóng gói',
      href: '/admin/dong-goi',
      staff: 'KHO',
      keywords: 'quét đóng gói quét mã đơn mã vận đơn chụp ảnh gói hàng kho đóng hàng tra mã',
    },
  ],
  opsHealth: [
    {
      k: 'goLive',
      label: 'Bảng kiểm Giờ G',
      href: '/admin/gio-g',
      keywords: 'giờ g go-live mở bán sẵn sàng đơn thử pilot dọn đơn thử kịch bản migration hmac zns pancake gomdon bộ công thương',
    },
    {
      k: 'campaignWatch',
      label: 'Theo dõi 12.12',
      href: '/admin/theo-doi-1212',
      keywords: 'theo dõi 12.12 chiến dịch đơn theo giờ thanh toán lỗi món bán nhiều hàng sắp hết lỗi khách người trực',
    },
  ],
};

const SCREENS = [
  ...TABS.map((t) => ({ key: t.k as string, label: t.label })),
  ...Object.values(ADMIN_PAGE_LINKS).flatMap((links) => links.map((l) => ({ key: l.href?.split(/[/?#]/)[2] ?? l.k, label: l.label }))),
  { key: 'pos', label: 'Màn thu ngân' },
];
/** Mọi màn quản trị được đếm lượt mở: tab theo khoá, trang riêng theo đoạn đường dẫn (`screenOfPath`). Hai lối vào cùng một trang chỉ tính một màn. */
export const ADMIN_SCREENS: readonly { key: string; label: string }[] = SCREENS.filter((s, i) => SCREENS.findIndex((x) => x.key === s.key) === i);

/** Menu theo quyền: chỉ mục `allowed` mở được; ADMIN (và nhân viên có nhóm `staff` của link) có thêm lối vào các trang riêng của `ADMIN_PAGE_LINKS` ngay sau mục neo. */
export function adminNavGroups(allowed: ReadonlySet<Tab>, isAdmin: boolean, perms: readonly string[] = []): NavGroup<NavKey>[] {
  const pageLinks = (k: Tab): NavItem<NavKey>[] =>
    (ADMIN_PAGE_LINKS[k] ?? []).filter((l) => isAdmin || (l.staff !== undefined && perms.includes(l.staff)));
  // Mục chung mang tên của tab gốc và từ khoá của mọi tab người xem mở được, để ô "Tìm mục" vẫn ra khi gõ tên cũ.
  const menuItem = ({ under, ...i }: TabItem): NavItem<Tab> => {
    const keywords = tabsOf(i.k, allowed).map((k) => tabItem(k)?.keywords).filter(Boolean).join(' ');
    return { ...i, label: tabItem(under ?? i.k)?.label ?? i.label, ...(keywords ? { keywords } : {}) };
  };
  return NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => allowed.has(i.k) && navItemOf(i.k, allowed) === i.k).flatMap((i): NavItem<NavKey>[] => [menuItem(i), ...pageLinks(i.k)]),
  })).filter((g) => g.items.length > 0);
}

/**
 * Mục nhân viên (STAFF) mở được theo nhóm việc — khớp các route @AllowStaff ở API (staff-permissions.matrix.spec.ts);
 * mọi nhân viên đều mở được tab Đổi rác (hàng đợi kho, màn đếm và quà chờ nhận; route /admin/waste/requests và /admin/waste/gift-redemptions mở cho STAFF, spec 16.2).
 */
const STAFF_TABS: Record<'BASE' | StaffPermission, Tab[]> = {
  BASE: ['waste'],
  CSKH: ['inbox', 'orders', 'externalOrders', 'externalClaims', 'returns', 'users', 'quickReplies', 'community', 'supportChat'],
  KHO: ['inbox', 'orders', 'returns'],
  MARKETING: ['inbox', 'reports', 'community', 'coupons', 'flashSales', 'campaigns', 'bundles', 'merchShelves', 'refillPairs', 'faqs', 'contentKit', 'academy', 'notificationTemplates'],
  KE_TOAN: ['inbox', 'orders', 'externalClaims', 'reports', 'merchantFulfilment', 'customerRefunds', 'cashback', 'dealerClaims', 'dealerAccounts', 'payouts'],
};
export type WasteInboxKey =
  | 'wasteToCount'
  | 'wasteUnmatched'
  | 'wasteBlockedPending'
  | 'wastePointsPending'
  | 'wastePerksPending'
  | 'wasteTransitOverdue'
  | 'wasteGiftOverdue'
  | 'wasteOrderMismatch';
export const WASTE_INBOX_SEEDS: Record<WasteInboxKey, Omit<WasteSeed, 'n'>> = {
  wasteToCount: { section: 'requests', preset: 'toCount' },
  wasteUnmatched: { section: 'requests', preset: 'unmatched' },
  wasteBlockedPending: { section: 'requests', preset: 'customerBlocked' },
  wastePointsPending: { section: 'points', preset: 'pending' },
  wastePerksPending: { section: 'points', preset: 'perk' },
  wasteTransitOverdue: { section: 'requests', preset: 'transitOverdue' },
  wasteGiftOverdue: { section: 'gifts', preset: 'overdue' },
  wasteOrderMismatch: { section: 'requests', preset: 'orderMismatch' },
};
export const isWasteInboxKey = (k: InboxKey): k is WasteInboxKey => k in WASTE_INBOX_SEEDS;

export function staffTabs(perms: readonly string[]): Set<Tab> {
  const out = new Set<Tab>(STAFF_TABS.BASE);
  for (const p of perms) for (const t of STAFF_TABS[p as StaffPermission] ?? []) out.add(t);
  return out;
}

export const TAB_KEYS = new Set<Tab>(TABS.map((t) => t.k));
const ALL_TABS: ReadonlySet<Tab> = TAB_KEYS;
const ALL_TABS_WITHOUT_NOEL: ReadonlySet<Tab> = new Set([...TAB_KEYS].filter((k) => k !== 'noel'));

/**
 * Tab Noel chỉ có khi giao diện mùa đang là Noel (`theme.seasonal`, cùng khoá nhóm "Giao diện theo mùa" ở Trung tâm tăng trưởng). Đọc
 * `seasonalTheme` của cấu hình công khai (vài trăm byte, Trang chủ đã tải sẵn) chứ không tải cả bảng cấu hình admin chỉ để biết một khoá.
 */
type NoelTabState = 'on' | 'off' | 'loading';
export function noelTabState(isAdmin: boolean, loading: boolean, seasonalTheme: string | undefined): NoelTabState {
  if (!isAdmin) return 'off';
  if (loading) return 'loading';
  return seasonalTheme === 'christmas' ? 'on' : 'off';
}
/**
 * Tab ADMIN được mở. Đang tải cấu hình thì Noel vẫn được mở (link `?tab=noel` không bị đá về tab đầu và ghi đè URL) nhưng chưa vào menu (`forMenu`):
 * tải xong mà mùa không phải Noel thì tab biến mất.
 */
export function adminTabs(noel: NoelTabState, forMenu = false): ReadonlySet<Tab> {
  return noel === 'on' || (noel === 'loading' && !forMenu) ? ALL_TABS : ALL_TABS_WITHOUT_NOEL;
}

/** Nơi mở khi URL xin tab bị cấm: tab chung mục mà người xem mở được (kế toán nhận link Hồ sơ đại lý thì vào Công nợ), không có thì tab đầu tiên theo thứ tự thanh bên. */
export function fallbackTab(tab: Tab, allowed: ReadonlySet<Tab>): Tab {
  return tabsOf(tab, allowed)[0] ?? TABS.find((t) => allowed.has(t.k))?.k ?? DEFAULT_TAB;
}
