'use client';

import { STAFF_PERMISSION_SHORT, type InboxKey, type StaffPermission } from '@/lib/admin-client';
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
  | 'noel'
  | 'catalogQuality'
  | 'merchShelves'
  | 'refillPairs'
  | 'reports'
  | 'reportFunnel'
  | 'analytics'
  | 'reportSources'
  | 'reportWeekly';

const SWITCH_KEYWORDS = 'game công tắc game ghép cặp đoán xuất xứ giỏ đúng việc chọn chuẩn xanh căn bếp xanh điểm danh hộ chiếu xanh mời bạn giờ xanh mss giao diện theo mùa';
const POINT_KEYWORDS = 'trần điểm xanh miễn phí giao quà tặng 0đ kinh tế đơn hàng';
/** Từ khoá của mục Cấu hình: chủ gõ theo cách gọi hằng ngày ("bật tắt", "cờ", "win-back"...) cũng ra mục này. */
const CONFIG_KEYWORDS = `cài đặt bật tắt tính năng bật/tắt tính năng cờ flag win-back winback zalo đăng nhập điểm xanh thông tin cửa hàng chính sách luật đối tác hoa hồng cầu nối zalo nhóm nhận tin bật chat báo đơn mới tham số json kỹ thuật cấu hình ${SWITCH_KEYWORDS} ${POINT_KEYWORDS}`;

const CONFIG_SECTION_KEYWORDS: readonly (readonly [ConfigSectionId, string])[] = [
  ['bat-tat-tinh-nang', 'bật tắt bật/tắt tính năng'],
  ['diem-xanh', 'điểm xanh'],
  ['thong-tin-cua-hang', 'thông tin cửa hàng'],
  ['chinh-sach', 'chính sách'],
  ['luat-doi-tac', 'luật đối tác hoa hồng'],
  ['noi-zalo', 'cầu nối zalo nhóm nhận tin bật chat báo đơn mới'],
  ['cai-dat-ky-thuat', 'tham số json kỹ thuật'],
  ['bat-tat-tinh-nang', SWITCH_KEYWORDS],
  ['diem-xanh', POINT_KEYWORDS],
];

/** Phần sau dấu # của tab "Xem trước" trong Mẫu thông báo (`/admin?tab=notificationTemplates#xem-truoc`). */
export const TEMPLATE_PREVIEW_HASH = 'xem-truoc';
const TEMPLATE_PREVIEW_KEYWORDS = 'xem trước tin nhắc khách quay lại giỏ bỏ quên mua lại refill báo giá món đã xem số khách nhận';

const REFILL_KEYWORDS = 'cặp refill túi can đổi chai ghép cặp mua lại món quen giỏ dung tích 10L';
const CATEGORY_TREE_KEYWORDS = 'cây danh mục thêm danh mục nhóm hàng pancake';
const IMAGE_KEYWORDS = 'bổ sung ảnh hàng loạt ảnh sản phẩm thiếu ảnh kéo thả dán ảnh duyệt ảnh wordpress tubutree.com tải ảnh đại diện';
const PRICE_KEYWORDS = 'bảng giá sku pancake giá 0đ';
const CATEGORY_BULK_KEYWORDS = 'gán danh mục hàng loạt gợi ý danh mục';
/** Từ khoá của hai mục đã gộp: có cả từ khoá của từng tab con để gõ tên cũ vẫn ra mục. */
const PRODUCT_KEYWORDS = `ảnh mô tả sửa sản phẩm danh mục ẩn hiện nổi bật ${CATEGORY_TREE_KEYWORDS} ${REFILL_KEYWORDS}`;
const PRODUCT_CHECK_KEYWORDS = `kiểm tra catalog dán danh sách sửa nhiều món thẻ dịp ẩn hiện hoàn tác chất lượng catalog quét dữ liệu ảnh vỡ thiếu phân loại mô tả ngắn thực phẩm hoa ảnh lệch tên mô tả trống kiểm tra csv tồn kho giả biến thể giá 0 mô tả AI ${IMAGE_KEYWORDS} ${PRICE_KEYWORDS} ${CATEGORY_BULK_KEYWORDS}`;

const FRAUD_KEYWORDS = 'chống gian lận quà 0đ gắn đơn sđt chưa xác thực';
const WEBHOOK_KEYWORDS = 'webhook bị từ chối';

/** Tab con ứng với chữ gõ ở ô "Tìm mục": tên các mục menu cũ đã gộp vẫn mở đúng chỗ. */
const SECTION_KEYWORDS: Partial<Record<Tab, readonly (readonly [target: { tab: Tab; section: string | null }, words: string])[]>> = {
  config: CONFIG_SECTION_KEYWORDS.map(([section, words]) => [{ tab: 'config', section }, words] as const),
  productCategories: [
    [{ tab: 'refillPairs', section: null }, REFILL_KEYWORDS],
    [{ tab: 'productCategories', section: 'danh-muc' }, CATEGORY_TREE_KEYWORDS],
  ],
  catalogQuality: [
    [{ tab: 'catalogQuality', section: 'thieu-anh' }, IMAGE_KEYWORDS],
    [{ tab: 'catalogQuality', section: 'gia' }, PRICE_KEYWORDS],
    [{ tab: 'catalogQuality', section: 'danh-muc' }, CATEGORY_BULK_KEYWORDS],
  ],
  notificationTemplates: [[{ tab: 'notificationTemplates', section: TEMPLATE_PREVIEW_HASH }, TEMPLATE_PREVIEW_KEYWORDS]],
  opsHealth: [
    [{ tab: 'opsHealth', section: 'gian-lan' }, FRAUD_KEYWORDS],
    [{ tab: 'opsHealth', section: 'ket-noi' }, WEBHOOK_KEYWORDS],
  ],
};

/** Chỗ mở khi chọn mục `tab` từ kết quả tìm `query`; chữ gõ nằm trong tên mục hoặc không khớp tab con nào thì mở mục như thường. Dưới 4 ký tự khớp quá rộng nên không dò tab con theo dấu #. */
export function searchTarget(tab: Tab, query: string, allowed: ReadonlySet<Tab> = TAB_KEYS): { tab: Tab; section: string | null } {
  const q = fold(query.trim());
  const isName = NAV_GROUPS.some((g) => g.items.some((i) => i.k === tab && fold(i.label).includes(q)));
  const hit = q.length < 4 || isName ? undefined : SECTION_KEYWORDS[tab]?.find(([, words]) => fold(words).includes(q));
  return hit?.[0] ?? { tab: tabForQuery(tab, query, allowed), section: null };
}

/**
 * `under`: tab nằm chung mục menu với tab kia (hàng tab ở đầu màn). Người xem không có quyền tab kia thì mục menu dẫn vào tab đầu tiên họ mở được.
 * `menu`: tên mục chung trên menu, khi khác tên màn của tab gốc. `solo`: ai chỉ mở được một tab trong mục thì thấy tên riêng của tab đó.
 */
type TabItem = NavItem<Tab> & { under?: Tab; menu?: string; solo?: boolean };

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
      { k: 'productCategories', label: 'Sản phẩm', keywords: PRODUCT_KEYWORDS },
      { k: 'config', label: 'Cấu hình', keywords: CONFIG_KEYWORDS },
    ],
  },
  {
    label: 'Tổng quan',
    items: [
      { k: 'reports', label: 'Báo cáo: Doanh thu', menu: 'Báo cáo', keywords: 'tổng quan chỉ số doanh thu đã thu sẵn sàng mở bán chiến dịch' },
      { k: 'reportFunnel', label: 'Báo cáo: Phễu mua', under: 'reports', keywords: 'phễu mua theo khu phễu đơn theo mảng hàng trung tâm tăng trưởng phễu chuyển đổi mua lần 2 game dẫn tới đơn tin nào ra đơn theo dõi 72h sau launch 72 giờ phễu mua theo kênh phễu đổi rác' },
      { k: 'analytics', label: 'Báo cáo: Khách quay lại', under: 'reports', keywords: 'giữ chân khách & chỉ số chính khách quay lại khách cũ voucher cohort khách lâu không mua nhận mã khách đặt đơn thứ hai đơn thứ 2' },
      { k: 'reportSources', label: 'Báo cáo: Nguồn khách', under: 'reports', keywords: 'nguồn khách thống kê AI tư vấn khách' },
      { k: 'reportWeekly', label: 'Báo cáo: Tuần', under: 'reports', keywords: 'báo cáo tuần tăng trưởng tuần này tuần trước khách từ đâu phễu rơi bài ra đơn tìm không ra chép tóm tắt' },
      { k: 'noel', label: 'Báo cáo: Theo mùa', under: 'reports', keywords: 'noel giáng sinh cây thông tuyết lịch quà trang trí thiệp quay lại hôm sau game thưởng' },
    ],
  },
  {
    label: 'Bán hàng',
    items: [
      { k: 'catalogQuality', label: 'Kiểm tra sản phẩm', keywords: PRODUCT_CHECK_KEYWORDS },
      { k: 'merchShelves', label: 'Xếp kệ', keywords: 'ghim món đầu kệ trang chủ bán chạy danh mục gợi ý hôm nay tubu chọn cho bạn sắp xếp nổi bật lối vào trống' },
      { k: 'refillPairs', label: 'Cặp Refill', keywords: REFILL_KEYWORDS },
      { k: 'externalOrders', label: 'Đơn ngoài app' },
      { k: 'returns', label: 'Đổi / Trả', menu: 'Đổi trả và hoàn tiền', solo: true, keywords: 'đổi / trả đổi trả hàng' },
      { k: 'customerRefunds', label: 'Hoàn tiền khách', under: 'returns', keywords: 'hoàn tiền khách chuyển khoản tiền dư tiền về muộn COD đối soát' },
      ...(CASHBACK_ENABLED ? [{ k: 'cashback' as const, label: 'Hoàn tiền sàn ngoài' }] : []),
      { k: 'subscriptions', label: 'Gói định kỳ' },
    ],
  },
  {
    label: 'Khách hàng',
    items: [
      { k: 'users', label: 'Người dùng', keywords: 'khách khoá tài khoản cấp vai trò yêu cầu xoá tài khoản gộp tài khoản xuất csv' },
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
      { k: 'campaigns', label: 'Chiến dịch', keywords: 'banner khuyến mãi' },
      { k: 'bundles', label: 'Combo và mua kèm' },
    ],
  },
  {
    label: 'Đổi rác và game',
    items: [
      { k: 'waste', label: 'Đổi rác' },
      { k: 'engagement', label: 'Nhiệm vụ', keywords: 'vườn xanh điểm thưởng mùa câu đố hằng ngày' },
    ],
  },
  {
    label: 'Đại lý và đối tác',
    items: [
      { k: 'dealers', label: 'Đại lý', keywords: 'hồ sơ đại lý duyệt hồ sơ giấy tờ bậc đại lý chiết khấu' },
      { k: 'dealerAccounts', label: 'Công nợ đại lý', under: 'dealers', keywords: 'đại lý & công nợ đại lý dư nợ hạn mức ghi nhận thanh toán trả nợ báo đã chuyển' },
      { k: 'dealerClaims', label: 'Thưởng đại lý', under: 'dealers', keywords: 'thưởng đại lý yêu cầu nhận thưởng trao thưởng mốc doanh số' },
      // Không có "giá sỉ": chữ đó mở Mức hoa hồng (nơi nhập giá sỉ), đứng sau mục này trong menu.
      { k: 'dealerPrices', label: 'Lịch sử giá đại lý', under: 'dealers', keywords: 'lịch sử giá đại lý đổi giá' },
      { k: 'b2bInquiries', label: 'Quà doanh nghiệp', keywords: 'báo giá quà tặng doanh nghiệp b2b công ty hộp quà tết hoa sự kiện' },
      { k: 'commissionRates', label: 'Hoa hồng', keywords: 'mức hoa hồng & giá sỉ đại lý phần trăm cộng tác viên ctv nhập excel csv' },
      { k: 'payouts', label: 'Thuế hoa hồng', under: 'commissionRates', keywords: 'thuế hoa hồng thuế tncn hoa hồng thuế thu nhập cá nhân khấu trừ mã số thuế mst cccd lệnh rút ngân hàng cũ lịch sử chi hoa hồng' },
      { k: 'merchantProducts', label: 'Đối tác: Chờ duyệt', menu: 'Đối tác', keywords: 'duyệt sp đối tác, chờ duyệt, sản phẩm đối tác, ký gửi, liên kết mã pancake' },
      { k: 'storefronts', label: 'Đối tác: Gian hàng', under: 'merchantProducts', keywords: 'gian hàng đối tác, gian hàng ctv, giao gian hàng, gỡ đăng' },
      { k: 'merchantFulfilment', label: 'Đối tác: Đơn và đối soát', under: 'merchantProducts', keywords: 'đơn đối tác & đối soát, đơn đối tác và đối soát, phiếu đối soát, phí sàn' },
      { k: 'brands', label: 'Đối tác: Nhãn hàng', under: 'merchantProducts', keywords: 'nhãn hàng, thêm nhãn, chủ nhãn, chính hãng' },
    ],
  },
  {
    label: 'Nội dung',
    items: [
      { k: 'faqs', label: 'Câu hỏi thường gặp' },
      { k: 'contentKit', label: 'Bộ nội dung CTV' },
      { k: 'academy', label: 'Học viện CTV' },
      { k: 'notificationTemplates', label: 'Mẫu thông báo', keywords: 'zns zalo mã mẫu tin nhắn thông báo template xem trước tin nhắc khách quay lại giỏ bỏ quên mua lại refill báo giá món đã xem số khách nhận' },
    ],
  },
  {
    label: 'Nhân sự',
    items: [
      { k: 'staffRoster', label: 'Nhân sự', keywords: 'nhân sự & quyền nhân viên phân quyền nhóm quyền cskh kho marketing kế toán gán quyền vai trò' },
      { k: 'shiftApproval', label: 'Duyệt ca', under: 'staffRoster', keywords: 'duyệt ca ca làm đăng ký ca ca chuẩn từ chối ca' },
      { k: 'attendance', label: 'Đang trong ca', under: 'staffRoster', keywords: 'chấm công đang trong ca chốt ra ca đi trễ' },
      // Có "luong" không dấu vì khớp nguyên từ mới hơn được "chất lượng" của mục Kiểm tra sản phẩm đứng trước trong menu.
      { k: 'payroll', label: 'Lương', under: 'staffRoster', keywords: 'bảng lương chốt lương trả lương tính lại lương luong' },
    ],
  },
  {
    label: 'Cài đặt',
    items: [
      { k: 'opsHealth', label: 'Sức khoẻ hệ thống', keywords: `sức khoẻ hệ thống lỗi cron zalo mss pancake kết nối chậm cảnh báo giám sát trạng thái ${FRAUD_KEYWORDS} ${WEBHOOK_KEYWORDS}` },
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

export interface PartnerTab {
  k: Tab;
  label: string;
}
/** Hàng tab theo quyền của mục có tên màn dạng "Đối tác: Gian hàng"; tên tab bỏ phần trước dấu hai chấm. */
const prefixedTabs = (root: Tab, allowed: ReadonlySet<Tab>): PartnerTab[] =>
  tabsOf(root, allowed).map((k) => ({ k, label: tabItem(k)?.label.replace(/^[^:]+: /, '') ?? '' }));
export const partnerTabsFor = (allowed: ReadonlySet<Tab>) => prefixedTabs('merchantProducts', allowed);
export const reportTabsFor = (allowed: ReadonlySet<Tab>) => prefixedTabs('reports', allowed);

export type ReportTab = Extract<Tab, 'reports' | 'reportFunnel' | 'analytics' | 'reportSources' | 'reportWeekly' | 'noel'>;
export const isReportTab = (k: Tab): k is ReportTab => k === 'reports' || tabItem(k)?.under === 'reports';

/** Tab cần mở khi chọn mục `k` từ ô "Tìm mục": chữ gõ chỉ có trong từ khoá của một tab gộp thì vào thẳng tab đó. Dưới 4 ký tự khớp bỏ dấu quá rộng nên chỉ nhận nguyên từ có dấu ("nợ"). */
function tabForQuery(k: Tab, query: string, allowed: ReadonlySet<Tab>): Tab {
  const q = fold(query.trim());
  const has = (tab: Tab) => {
    const t = tabItem(tab);
    const text = `${t?.label ?? ''} ${t?.keywords ?? ''}`;
    return q.length < 4 ? words(text).includes(words(query)) : fold(text).includes(q);
  };
  return !q || has(k) ? k : (tabsOf(k, allowed).find(has) ?? k);
}

/** Mục menu dẫn sang trang riêng, không phải tab: nên không nằm trong `Tab`, `NAV_GROUPS` hay `STAFF_TABS` mà chỉ gắn vào menu của ADMIN (xem `adminNavGroups`). */
type AdminPageKey = 'ecoFacts' | 'searchTerms' | 'guide' | 'goLive' | 'stockReconcile' | 'restockPlan' | 'packingDesk' | 'sellerLinks' | 'eventWheel' | 'repurchaseCalls';
type NavKey = Tab | AdminPageKey;
const ADMIN_PAGE_KEYS: ReadonlySet<NavKey> = new Set<AdminPageKey>(['ecoFacts', 'searchTerms', 'guide', 'goLive', 'stockReconcile', 'restockPlan', 'packingDesk', 'sellerLinks', 'eventWheel', 'repurchaseCalls']);
/** Trang riêng có API mở thêm cho một nhóm nhân viên (`@AllowStaff`): nhân viên có nhóm đó cũng thấy lối vào, miễn mục neo nằm trong menu của họ. */
type AdminPageLink = NavItem<NavKey> & { staff?: StaffPermission };
export const isTabKey = (k: NavKey): k is Tab => !ADMIN_PAGE_KEYS.has(k);

/**
 * Trang riêng chỉ ADMIN mở được (API của chúng chỉ nhận ADMIN), xếp ngay sau mục tab neo:
 * Sự thật xanh, Từ khoá tìm kiếm và Cẩm nang cuối nhóm Nội dung (`admin/eco-facts`, `admin/search-synonyms`, `admin/articles`), Bảng kiểm Giờ G ngay sau "Sức khoẻ hệ thống" (`admin/golive`).
 * Cẩm nang có `staff: 'MARKETING'`: nhân viên nhóm đó soạn và gửi duyệt, chỉ ADMIN đăng.
 */
const ADMIN_PAGE_LINKS: Partial<Record<Tab, AdminPageLink[]>> = {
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
      keywords:
        'sự kiện quay quà chiến dịch vòng quay giáng sinh noel tết 8/3 20/10 túi quà nhiệm vụ follow lượt quay thêm đố vui tỉ lệ trúng thống kê lượt quay nâng đơn 199k hiệu quả khuyến mãi roi lãi lỗ chi phí quà freeship miễn phí giao doanh thu tăng thêm biên lãi nhật ký lịch sử thay đổi',
    },
    {
      k: 'sellerLinks',
      label: 'Link',
      href: '/admin/link-ban-hang',
      keywords:
        'link bán hàng gửi tay zalo nhóm khách quen facebook thẻ hộp hàng mã qr mẫu tin nguồn đơn kết quả theo link link rút gọn tubutree.com/t mã qr rút gọn đường dẫn gửi tin thu hồi link utm',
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
  ],
};

const SCREENS = [
  ...TABS.map((t) => ({ key: t.k as string, label: t.label })),
  ...Object.values(ADMIN_PAGE_LINKS).flatMap((links) => links.map((l) => ({ key: l.href?.split(/[/?#]/)[2] ?? l.k, label: l.label }))),
  { key: 'pos', label: 'Màn thu ngân' },
];
/** Mọi màn quản trị được đếm lượt mở: tab theo khoá, trang riêng theo đoạn đường dẫn (`screenOfPath`). Hai lối vào cùng một trang chỉ tính một màn. */
export const ADMIN_SCREENS: readonly { key: string; label: string }[] = SCREENS.filter((s, i) => SCREENS.findIndex((x) => x.key === s.key) === i);

/**
 * Mục menu của tab: các tab gộp dùng chung mục mang khoá của tab đầu tiên người xem mở được. Cặp Refill không khai `under`: ai không mở được
 * Sản phẩm (nhân viên nhóm MARKETING) vẫn có mục mang đúng tên Cặp Refill.
 */
export function navItemOf(tab: Tab, allowed: ReadonlySet<Tab>): Tab {
  if (tab === 'refillPairs' && allowed.has('productCategories')) return 'productCategories';
  return tabsOf(tab, allowed)[0] ?? tab;
}

/** Menu theo quyền: chỉ mục `allowed` mở được; ADMIN (và nhân viên có nhóm `staff` của link) có thêm lối vào các trang riêng của `ADMIN_PAGE_LINKS` ngay sau mục neo. */
export function adminNavGroups(allowed: ReadonlySet<Tab>, isAdmin: boolean, perms: readonly string[] = []): NavGroup<NavKey>[] {
  const pageLinks = (k: Tab): NavItem<NavKey>[] =>
    (ADMIN_PAGE_LINKS[k] ?? []).filter((l) => isAdmin || (l.staff !== undefined && perms.includes(l.staff)));
  // Mục chung mang tên của tab gốc và từ khoá của mọi tab người xem mở được, để ô "Tìm mục" vẫn ra khi gõ tên cũ.
  const menuItem = ({ k, label, total, under }: TabItem): NavItem<Tab> => {
    const root = tabItem(under ?? k);
    const tabs = tabsOf(k, allowed);
    const keywords = tabs.map((t) => tabItem(t)?.keywords).filter(Boolean).join(' ') || undefined;
    return { k, label: root?.solo && tabs.length === 1 ? label : (root?.menu ?? root?.label ?? label), total, keywords };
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
  MARKETING: ['inbox', 'reportFunnel', 'reportSources', 'community', 'coupons', 'flashSales', 'campaigns', 'bundles', 'merchShelves', 'refillPairs', 'faqs', 'contentKit', 'academy', 'notificationTemplates'],
  KE_TOAN: ['inbox', 'orders', 'externalClaims', 'reports', 'merchantFulfilment', 'customerRefunds', 'cashback', 'dealerClaims', 'dealerAccounts', 'payouts'],
};
/** Câu báo khi nhân viên mở link của mục không đủ quyền: tên mục và nhóm việc cần có, để biết phải xin quản trị viên nhóm nào. */
export function deniedTabText(tab: Tab, isAdmin = false, seasonUnread = false): string {
  // Quản trị viên đủ mọi quyền: tab duy nhất họ không mở được là tab mùa, khi mùa đó đang tắt hoặc chưa đọc được cấu hình.
  if (isAdmin && seasonUnread) return 'Chưa đọc được cài đặt mùa nên chưa mở được Theo mùa. Bạn tải lại trang nhé.';
  if (isAdmin) return 'Mùa Noel đang tắt nên chưa mở được Theo mùa. Bật ở Cấu hình → Bật/tắt.';
  const groups = (Object.keys(STAFF_PERMISSION_SHORT) as StaffPermission[]).filter((p) => STAFF_TABS[p].includes(tab)).map((p) => STAFF_PERMISSION_SHORT[p]);
  const need = groups.length > 0 ? `Cần nhóm ${groups.join(' hoặc ')}.` : 'Chỉ quản trị viên mở được.';
  return `Bạn chưa có quyền mở ${TABS.find((t) => t.k === tab)?.label ?? 'mục này'}. ${need}`;
}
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
 * Tab Noel chỉ có khi giao diện mùa đang là Noel (`theme.seasonal`, cùng khoá nhóm "Giao diện theo mùa" ở Cấu hình). Đọc
 * `seasonalTheme` của cấu hình công khai (vài trăm byte, Trang chủ đã tải sẵn) chứ không tải cả bảng cấu hình admin chỉ để biết một khoá.
 */
type NoelTabState = 'on' | 'off' | 'loading' | 'unread';
/** `unread` = tải cấu hình lỗi: không mở tab nhưng cũng không được nói là mùa đang tắt. */
export function noelTabState(isAdmin: boolean, cfg: { isPending: boolean; isLoaded: boolean; seasonalTheme?: string }): NoelTabState {
  if (!isAdmin) return 'off';
  if (cfg.isPending) return 'loading';
  if (!cfg.isLoaded) return 'unread';
  return cfg.seasonalTheme === 'christmas' ? 'on' : 'off';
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
