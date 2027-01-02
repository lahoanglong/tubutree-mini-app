import type { CheckInStatusResponse, CouponDTO, LoyaltyOverview } from './api/loyalty';
import { decimalVi, tierProgressPercent } from './loyalty-copy';
import { fillBootCopy } from './shop-copy-boot';

/**
 * Bố cục Trang chủ, thanh đáy, Ưu đãi và hàng trạng thái đơn của trang Cá nhân. Một nguồn cho Mini App và web khổ điện thoại:
 * thứ tự khối, nhãn, mục nào ẩn theo cờ. Mỗi app chỉ gắn biểu tượng và đường dẫn của nền tảng mình.
 */

export type HomeCustomerKind = 'returning' | 'new';
/** Lần mở đầu của khách đã đăng nhập mà app chưa nhớ loại và danh sách đã mua còn đang tải: chưa biết cũ hay mới. */
export type HomeKindState = HomeCustomerKind | 'unknown';

/**
 * Khối của Trang chủ. `context` là MỘT dải ngữ cảnh cao cố định (Quà khách mới, Việc cần làm hay thẻ thành viên, xem `homeContextVariant`); `promo` là MỘT ô
 * khuyến mãi (Giờ vàng đang chạy, banner chiến dịch hay combo, xem `homePromoPick`). Chẩn đoán tổ ấm và Cộng đồng không còn là khối: chúng là thẻ chen trong
 * lưới Gợi ý (`homeInterleaveCard`).
 */
export type HomeBlockId = 'search' | 'context' | 'categories' | 'bestSellers' | 'promo' | 'purchased' | 'shortcuts' | 'stories' | 'suggest';

/** Header dính của Trang chủ (logo, ô tìm, chuông, giỏ): thay hàng logo 68px và ô tìm 54px cũ. */
export const HOME_HEADER_HEIGHT = 56;

/**
 * Trần số khối Trang chủ ở mọi tổ hợp (loại khách, có/không Giờ vàng, banner, combo): 9 cho Mini App (và hiện cả web). Khối mùa lễ (`data-home-block="season"`, thẻ Noel Xanh
 * khi `theme.seasonal` = christmas) nằm ngoài trần này: chỉ hiện theo mùa do Admin bật, ngay dưới dải ngữ cảnh.
 */
export const HOME_MAX_BLOCKS = 9;

/** Trần riêng của web: chủ duyệt nâng 9 → 10 (09/12) cho Trang chủ Super-App (khối Khám phá gộp Game + kệ theo mảng + Cẩm nang). Mini App KHÔNG dùng hằng này, vẫn giữ `HOME_MAX_BLOCKS`. */
export const HOME_MAX_BLOCKS_WEB = 10;

// Món hàng lên màn đầu: header, dải ngữ cảnh 64px, Danh mục một hàng, rồi kệ Bán chạy nhất (thẻ đầu lộ ở 360×640 và 390×844). Mua lại (khách cũ) ngay dưới kệ
// đầu, rồi hai thẻ trụ cột + bốn ô phụ (W177) và dải Story. Ô khuyến mãi đứng ngay trên lưới Gợi ý: nó chỉ biết có hay không khi Giờ vàng, banner và combo đã về
// (trễ hơn các khối khác), nên phải nằm dưới màn đầu để lúc hiện ra chỉ đẩy lưới Gợi ý, không đẩy nội dung khách đang nhìn.
const NEW: readonly HomeBlockId[] = ['search', 'context', 'categories', 'bestSellers', 'shortcuts', 'stories', 'promo', 'suggest'];
const RETURNING: readonly HomeBlockId[] = ['search', 'context', 'categories', 'bestSellers', 'purchased', 'shortcuts', 'stories', 'promo', 'suggest'];

/**
 * Chiều cao cố định của dải ngữ cảnh ở mọi biến thể (Quà khách mới, Việc cần làm một dòng, thẻ thành viên gọn, khung chờ): dữ liệu về muộn chỉ đổi nội dung
 * trong dải, không đẩy các khối dưới.
 */
export const HOME_CONTEXT_HEIGHT = 64;
/** Dải Quà khách mới thu gọn. */
export const HOME_GIFT_HEIGHT = HOME_CONTEXT_HEIGHT;
/** Thẻ thành viên gọn và khung chờ của nó. */
export const HOME_HERO_HEIGHT = HOME_CONTEXT_HEIGHT;

/** Chưa biết loại khách thì dùng thứ tự khách mới: dải ngữ cảnh hiện khung chờ, Mua lại chỉ chen vào khi biết là khách cũ. */
export function homeBlockOrder(kind: HomeKindState): readonly HomeBlockId[] {
  return kind === 'returning' ? RETURNING : NEW;
}

/** Khoảng trống giữ chỗ cho mọi khối dưới dải ngữ cảnh trong lúc loại khách và dữ liệu quyết định chúng chưa về. */
export type HomeRenderBlock = HomeBlockId | 'settling';

/**
 * Thứ tự dựng thật. Khi `settling`, mọi khối dưới dải ngữ cảnh được thay bằng MỘT khung chờ và chỉ hiện cùng lúc khi dữ liệu đã chốt:
 * dựng từng khối ngay khi dữ liệu của nó về thì khối nào chen vào cũng đẩy các khối đã vẽ xuống (loại khách đổi, Giờ vàng, Mua lại).
 */
export function homeRenderOrder(kind: HomeKindState, settling: boolean): readonly HomeRenderBlock[] {
  const order = homeBlockOrder(kind);
  if (!settling) return order;
  return [...order.slice(0, order.indexOf('context') + 1), 'settling'];
}

/**
 * Thứ tự dựng khi máy chủ đã dựng bố cục khách mới (web: HTML đầu luôn là khách vãng lai) rồi khôi phục phiên mới cho biết đây là khách có tài khoản mà
 * máy chưa nhớ loại. Giữ các khối đã vẽ thay vì thay hết bằng khung chờ: dải ngữ cảnh đổi nội dung tại chỗ (cùng chiều cao). Biết là khách cũ thì Mua lại
 * chen ngay trên ô khuyến mãi và lưới Gợi ý, dưới màn đầu: chen dưới kệ Bán chạy nhất như `RETURNING` đẩy lối vào đang nằm trong màn đầu 390×844 xuống. Chỉ
 * lần mở đầu trên máy chưa nhớ loại khách; lần sau máy đã nhớ, dựng đúng `RETURNING`.
 */
export function homeKeptOrder(kind: HomeKindState): readonly HomeBlockId[] {
  if (kind !== 'returning') return NEW;
  const at = NEW.indexOf('promo');
  return [...NEW.slice(0, at), 'purchased', ...NEW.slice(at)];
}

// ---- Dải ngữ cảnh ----

export type HomeContextVariant = 'skeleton' | 'todo' | 'gift' | 'member';

/**
 * Biến thể của dải ngữ cảnh. Chưa biết loại khách: khung chờ. Có việc (đơn chờ chuyển khoản, đang giao, đang chuẩn bị): Việc cần làm, kể cả khách mới (đơn chờ
 * tiền gấp hơn quà). Việc còn đang tải mà lần mở trước của tài khoản này có việc (`todoRemembered`): khung chờ thay vì vẽ quà hay thẻ rồi đổi. Còn lại: khách
 * mới thấy Quà khách mới, khách cũ thấy thẻ thành viên gọn. Biến thể nào cũng cao `HOME_CONTEXT_HEIGHT`.
 */
export function homeContextVariant(o: { kind: HomeKindState; todoCount: number; todoPending: boolean; todoRemembered: boolean }): HomeContextVariant {
  if (o.kind === 'unknown') return 'skeleton';
  if (o.todoCount > 0) return 'todo';
  if (o.todoPending && o.todoRemembered) return 'skeleton';
  return o.kind === 'new' ? 'gift' : 'member';
}

/** Tên khối ghi ở `data-home-block` (đo xem khối, chọn trong test): giữ tên cũ của ba khối đã gộp để số đo trước và sau so được với nhau. */
export function homeContextBlockName(variant: HomeContextVariant): 'welcome' | 'todo' | 'member' {
  return variant === 'gift' ? 'welcome' : variant === 'todo' ? 'todo' : 'member';
}

interface HomeTodoData {
  pending?: { order: unknown } | null;
  shipping?: { order: unknown; total?: number } | null;
  processing?: { order: unknown; total?: number } | null;
}

/** Số loại việc đang có (chờ chuyển khoản, đang giao, đang chuẩn bị). Chưa có dữ liệu → 0. */
export function homeTodoCount(data: HomeTodoData | null | undefined): number {
  if (!data) return 0;
  return (data.pending?.order ? 1 : 0) + (data.shipping?.order ? 1 : 0) + (data.processing?.order ? 1 : 0);
}

/**
 * Việc hiện ở dải (một dòng): chờ chuyển khoản trước, rồi đang giao, rồi đang chuẩn bị. `more` = còn bao nhiêu việc khác (mỗi loại tính một, cộng đơn thứ hai
 * trở đi cùng loại), để dòng nói "và N việc khác" và mũi tên mở danh sách đơn.
 */
export function homeTodoLead(data: HomeTodoData | null | undefined): { kind: 'pending' | 'shipping' | 'processing'; more: number } | null {
  if (!data) return null;
  const extra = (s: { total?: number } | null | undefined) => Math.max(0, (s?.total ?? 1) - 1);
  const kinds = [
    data.pending?.order ? { kind: 'pending' as const, extra: 0 } : null,
    data.shipping?.order ? { kind: 'shipping' as const, extra: extra(data.shipping) } : null,
    data.processing?.order ? { kind: 'processing' as const, extra: extra(data.processing) } : null,
  ].filter((x): x is NonNullable<typeof x> => x !== null);
  const lead = kinds[0];
  if (!lead) return null;
  return { kind: lead.kind, more: kinds.length - 1 + kinds.reduce((n, k) => n + k.extra, 0) };
}

// ---- Ô khuyến mãi ----

export type HomePromoKind = 'flash' | 'banner' | 'combos';

/**
 * MỘT ô khuyến mãi ngay trên lưới Gợi ý, ưu tiên: Giờ vàng đang chạy (có hạn giờ) > banner chiến dịch > combo. Nguồn ưu tiên cao hơn còn đang tải thì không chọn
 * nguồn thấp hơn (chọn rồi đổi là đổi khối, đổi chiều cao): lần mở trước có nó (gợi ý nhớ) thì giữ chỗ cho đúng khối đó, không nhớ thì chờ im lặng. Không có gì
 * thì ô ẩn hẳn, không giữ chỗ.
 */
export function homePromoPick(o: {
  flashItems: number;
  flashPending: boolean;
  flashRemembered: boolean;
  bannerSlides: number;
  bannerPending: boolean;
  bannerRemembered: boolean;
  combos: number;
}): HomePromoKind | null {
  if (o.flashItems > 0) return 'flash';
  if (o.flashPending) return o.flashRemembered ? 'flash' : null;
  if (o.bannerSlides > 0) return 'banner';
  if (o.bannerPending) return o.bannerRemembered ? 'banner' : null;
  if (o.combos > 0) return 'combos';
  return null;
}

// ---- Thẻ chen trong lưới Gợi ý ----

/** Thẻ chen đứng sau chừng này thẻ đầu của lưới Gợi ý (hai hàng hai cột, lưới Gợi ý có trần `SUGGEST_HOME_CAP`). */
export const HOME_INTERLEAVE_AFTER = 4;

/** Khối Cẩm nang Sống Xanh dưới lưới Gợi ý (Mini App và web): số bài mới nhất, điện thoại lưới 2 cột nên chẵn. */
export const HOME_GUIDES_COUNT = 4;

export type HomeInterleaveCard = 'quiz' | 'community';

/** Chẩn đoán tổ ấm và Cộng đồng luân phiên theo ngày (hạt giống ngày Việt Nam `YYYY-MM-DD` của lưới Gợi ý): ngày chẵn Chẩn đoán, ngày lẻ Cộng đồng. */
export function homeInterleaveCard(daySeed: string): HomeInterleaveCard {
  const day = Number(daySeed.slice(-2));
  return Number.isFinite(day) && day % 2 === 1 ? 'community' : 'quiz';
}

/** Giữ khung chờ tối đa chừng này: mạng chậm hay API lỗi không được giữ trắng cả trang. */
export const HOME_SETTLE_MAX_MS = 4500;

/**
 * Còn phải giữ khung chờ không. Chỉ lần mở mà ngay khung hình đầu chưa biết loại khách (`startedUnknown`: khách mới vào, đổi máy) mới giữ;
 * máy đã nhớ loại khách dựng đúng ngay bằng khung chờ theo từng khối. Giữ tới khi biết loại khách VÀ dữ liệu quyết định hình dạng
 * (`dataPending` = Việc cần làm, Giờ vàng, Danh mục còn tải) đã về. Bán chạy không chờ: khối có khung chờ cao đúng thẻ thật, và tải sớm
 * thì thêm một lời gọi `/products` cho khách cũ.
 */
export function homeSettling(opts: { startedUnknown: boolean; kind: HomeKindState; dataPending: boolean }): boolean {
  return opts.startedUnknown && (opts.kind === 'unknown' || opts.dataPending);
}

/**
 * Loại khách để chọn thứ tự khối. Chưa đăng nhập hẳn là khách mới. Đang khôi phục phiên (`authPending`) chưa biết là ai: dùng loại đã nhớ của
 * tài khoản dùng gần nhất trên máy (`stored`); chưa nhớ thì "chưa biết" khi `unknownWhenUnremembered` (cả Mini và web đều truyền true,
 * để thẻ thành viên giữ chỗ thay vì dựng bố cục khách mới rồi đổi), còn không là khách mới. Đã đăng nhập: có số liệu đã mua (kể cả cũ, sau một
 * lần tải lại lỗi) thì theo số liệu, chưa có thì theo loại đã nhớ của chính tài khoản này, kể cả khi tải lỗi: khách cũ không bị đẩy về
 * bố cục khách mới vì một lần API chập chờn. Chưa nhớ gì: đang tải là "chưa biết", lỗi là khách mới.
 */
export function resolveHomeKind(opts: {
  authed: boolean;
  /** Đang khôi phục phiên (chưa biết đăng nhập hay chưa). */
  authPending?: boolean;
  /** Đang khôi phục phiên và máy chưa nhớ loại: true = "chưa biết" (giữ chỗ thẻ thành viên), mặc định = khách mới. */
  unknownWhenUnremembered?: boolean;
  /** Loại đã nhớ: của chính tài khoản khi đã đăng nhập, của tài khoản dùng gần nhất khi đang khôi phục phiên. */
  stored: HomeCustomerKind | null;
  /** Số sản phẩm đã mua trong dữ liệu đang có; undefined = chưa có dữ liệu. */
  purchasedCount: number | undefined;
  pending: boolean;
}): HomeKindState {
  if (opts.authPending && !opts.authed) return opts.stored ?? (opts.unknownWhenUnremembered ? 'unknown' : 'new');
  if (!opts.authed) return 'new';
  if (opts.purchasedCount !== undefined) return customerKind(opts.purchasedCount);
  if (opts.stored) return opts.stored;
  return opts.pending ? 'unknown' : 'new';
}

/** Khách cũ = đã nhận ít nhất một sản phẩm (kệ Mua lại có hàng). Đang tải hoặc API cũ 404 thì coi là khách mới. */
export function customerKind(purchasedCount: number | undefined): HomeCustomerKind {
  return (purchasedCount ?? 0) > 0 ? 'returning' : 'new';
}

// ---- Lưới lối tắt (W47): MỘT lưới biểu tượng 4 cột × 2 hàng ----

/**
 * Lối tắt phụ: chỉ những đích chưa có lối vào nào khác ở Trang chủ. Giờ vàng, Đổi rác, Mua chung và Đổi quà đã là ô trụ cột của lưới (một đích một nút trên
 * một màn); Đơn hàng nằm ở tab Cá nhân và dải "Việc cần làm"; Vườn Xanh là ô trụ cột; Tích điểm đơn sàn là tab giữa "Quét mã" của thanh đáy.
 */
export type HomeShortcutId = 'coupons' | 'gifts' | 'earn' | 'community' | 'guides';
export type ShortcutTint = 'forest' | 'sage' | 'clay' | 'amber' | 'sky' | 'rose';

export interface HomeShortcutSpec {
  id: HomeShortcutId;
  label: string;
  /** Câu đọc đầy đủ cho trình đọc màn hình. */
  ariaLabel: string;
  tint: ShortcutTint;
}

export const RECYCLE_REQUESTS_LABEL = 'Yêu cầu của tôi';
/** Nhãn ô lưới lối tắt (ô 4 cột, tối đa hai dòng): ngắn hơn tên đầy đủ, câu đọc vẫn là tên đầy đủ. */
export const RECYCLE_REQUESTS_SHORTCUT_LABEL = 'Yêu cầu';

/** Thứ tự = thứ tự ưu tiên lấp ô còn trống của lưới; phần không lên lưới nằm trong sheet "Thêm". */
export const HOME_SHORTCUTS: readonly HomeShortcutSpec[] = [
  { id: 'coupons', label: 'Mã giảm giá', ariaLabel: 'Mã giảm giá của tôi và mã đang phát', tint: 'rose' },
  { id: 'community', label: 'Cộng đồng', ariaLabel: 'Cộng đồng hỏi đáp', tint: 'sky' },
  { id: 'gifts', label: 'Bộ quà tặng', ariaLabel: 'Bộ quà tặng và combo khởi đầu', tint: 'rose' },
  { id: 'earn', label: 'Kiếm tiền', ariaLabel: 'Kiếm tiền cùng Tubu', tint: 'amber' },
  { id: 'guides', label: 'Cẩm nang', ariaLabel: 'Cẩm nang sống khoẻ', tint: 'sage' },
];

export type HomePillarId = 'retail' | 'recycle' | 'groupBuy' | 'subscription' | 'garden' | 'rewards';

export interface HomeEcosystemPillarSpec {
  id: HomePillarId;
  /** Tên đầy đủ, đứng đầu câu đọc của ô. */
  title: string;
  /** Nhãn ô lưới: một hai chữ, tối đa hai dòng ở ô 4 cột 320px. */
  short: string;
  subtitle: string;
  tint: ShortcutTint;
  webHref: string;
  miniRoute: string;
}

/**
 * Sáu lối vào hệ sinh thái, thứ tự = thứ tự ô trong lưới. Cả sáu giữ nguyên lối vào và `data-pillar` của W171 để số đo trước và sau so được với nhau.
 * Vườn Xanh mang chấm "có việc hôm nay" từ khi tab giữa thanh đáy thành "Quét mã" (W42).
 */
export const HOME_ECOSYSTEM_PILLARS: readonly HomeEcosystemPillarSpec[] = [
  { id: 'retail', title: 'Mua lẻ · Giờ vàng', short: 'Giờ vàng', subtitle: 'Giá tốt theo giờ', tint: 'amber', webHref: '/gio-vang', miniRoute: '/flash-sale' },
  { id: 'garden', title: 'Vườn Xanh', short: 'Vườn Xanh', subtitle: 'Tưới cây mỗi ngày nhận quà thật', tint: 'forest', webHref: '/vuon-xanh', miniRoute: '/game' },
  { id: 'recycle', title: 'Đổi rác', short: 'Đổi rác', subtitle: 'Miễn ship đơn sau, nhận Điểm Xanh', tint: 'sage', webHref: '/doi-rac', miniRoute: '/recycle' },
  { id: 'groupBuy', title: 'Mua chung', short: 'Mua chung', subtitle: 'Rủ bạn đủ nhóm giảm sâu', tint: 'sky', webHref: '/mua-chung', miniRoute: '/group-buy' },
  {
    id: 'subscription',
    title: 'Mua xoay vòng',
    short: 'Định kỳ',
    // /*#__PURE__*/: lời gọi ở đầu mô-đun không được giữ cả bảng chữ khởi động (shop-copy-boot) khi bundle web chỉ cần vài hằng của mô-đun này.
    subtitle: /*#__PURE__*/ fillBootCopy('home.pillar.subscribe.subtitle'),
    tint: 'forest',
    webHref: '/san-pham?filter=subscription',
    miniRoute: '/subscriptions',
  },
  { id: 'rewards', title: 'Kho quà 0đ', short: 'Kho quà', subtitle: 'Đổi Điểm Xanh lấy quà & mã giảm giá', tint: 'clay', webHref: '/uu-dai?tab=rewards', miniRoute: '/offers?tab=rewards' },
];

export interface HomePillarOptions {
  wastePausedWithOpenRequests?: boolean;
  /** Tỉ lệ giảm của đơn định kỳ do máy chủ cấu hình (0,12 = 12%). Chưa có cấu hình thật thì không hứa con số nào. */
  subscribeDiscountPct?: number | null;
  /** `false` = đã biết không có suất Giờ vàng nào có món: bỏ ô Giờ vàng, lối tắt kế tiếp lấp chỗ (lưới vẫn đủ hai hàng, không làm trang nhảy). */
  flashLive?: boolean;
  /** Khoá tạm ngưng đặt hàng: dòng Đổi rác không hứa miễn ship đơn sau. */
  orderingPaused?: boolean;
  /** `false` = nền này không đặt định kỳ được (Mini App, cờ `SUBSCRIPTIONS_IN_MINIAPP`): bỏ ô Mua xoay vòng. Mặc định là có. */
  subscriptionReady?: boolean;
}

/**
 * Lối vào vẽ ngay từ khung hình đầu. Khi chương trình Đổi rác tạm dừng mà khách còn yêu cầu mở, ô Đổi rác đổi sang theo dõi yêu cầu đang mở. Câu đọc của
 * ô Mua xoay vòng chỉ nói con số tiết kiệm lấy từ cấu hình.
 */
export function resolveHomeEcosystemPillars(opts: HomePillarOptions = {}): HomeEcosystemPillarSpec[] {
  const pct = opts.subscribeDiscountPct != null && opts.subscribeDiscountPct > 0 ? Math.round(opts.subscribeDiscountPct * 100) : null;
  return HOME_ECOSYSTEM_PILLARS.flatMap((p): HomeEcosystemPillarSpec[] => {
    if (p.id === 'retail' && opts.flashLive === false) return [];
    if (p.id === 'subscription' && opts.subscriptionReady === false) return [];
    if (p.id === 'recycle' && opts.wastePausedWithOpenRequests) {
      return [
        {
          ...p,
          title: RECYCLE_REQUESTS_LABEL,
          short: RECYCLE_REQUESTS_SHORTCUT_LABEL,
          subtitle: 'Theo dõi yêu cầu đổi rác đang mở',
          webHref: '/doi-rac/yeu-cau',
          miniRoute: '/recycle/requests',
        },
      ];
    }
    if (p.id === 'subscription' && pct !== null) return [{ ...p, subtitle: fillBootCopy('home.pillar.subscribe.subtitlePct', { pct }) }];
    return [p];
  });
}

/** Lưới lối tắt: MỘT hàng 4 ô (tubu-w68-03), ô cuối là "Thêm" khi còn lối vào chưa lên lưới. */
export const HOME_GRID_COLUMNS = 4;
export const HOME_GRID_CELLS = 4;

export type HomeGridCell =
  | { kind: 'pillar'; id: HomePillarId; label: string; ariaLabel: string; tint: ShortcutTint; webHref: string; miniRoute: string; dot?: boolean }
  | { kind: 'shortcut'; id: HomeShortcutId; label: string; ariaLabel: string; tint: ShortcutTint };

export interface HomeShortcutGridOptions extends HomePillarOptions {
  /** Lối tắt phụ có đích dùng được trên nền này không (web bỏ đích chưa có trang). Mặc định là có. */
  shortcutReady?: (s: HomeShortcutSpec) => boolean;
  /** Vườn Xanh có việc hôm nay (chưa điểm danh hoặc chưa làm Đố Xanh): ô mang chấm và câu đọc nói điều đó. */
  gardenDot?: boolean;
}

function pillarCell(p: HomeEcosystemPillarSpec, gardenDot: boolean | undefined): Extract<HomeGridCell, { kind: 'pillar' }> {
  const dot = p.id === 'garden' && gardenDot === true;
  // Câu đọc bắt đầu bằng đúng nhãn nhìn thấy (WCAG 2.5.3), tên đầy đủ trong ngoặc khi khác nhãn.
  const label = p.title === p.short ? p.short : `${p.short} (${p.title})`;
  const name = dot ? fillBootCopy('home.pillar.garden.dot', { name: label }) : label;
  return { kind: 'pillar', id: p.id, label: p.short, ariaLabel: `${name}. ${p.subtitle}`, tint: p.tint, webHref: p.webHref, miniRoute: p.miniRoute, ...(dot ? { dot } : {}) };
}

/**
 * Trang chủ Mini App và web: MỘT hàng biểu tượng 4 ô, mọi ô cùng cỡ. Lối vào hệ sinh thái lên trước (trừ Đổi rác, đã có dòng nhắc riêng
 * `homeRecycleRow` ngay trên lưới), lối tắt phụ theo sau; quá `HOME_GRID_CELLS` thì ô cuối là "Thêm" và `more` là các lối vào còn lại theo đúng thứ
 * tự (sheet không lặp lại đích đã có trên lưới). Bỏ ô Giờ vàng (`flashLive === false`) thì lối kế tiếp lên lưới: lưới luôn đủ một hàng nên khối dưới
 * không nhảy.
 */
export function homeShortcutGrid(opts: HomeShortcutGridOptions = {}): { cells: HomeGridCell[]; more: HomeGridCell[] } {
  const pillars: HomeGridCell[] = resolveHomeEcosystemPillars(opts)
    .filter((p) => p.id !== 'recycle')
    .map((p) => pillarCell(p, opts.gardenDot));
  const extras: HomeGridCell[] = HOME_SHORTCUTS.filter((s) => opts.shortcutReady?.(s) ?? true).map((s) => ({ kind: 'shortcut', id: s.id, label: s.label, ariaLabel: s.ariaLabel, tint: s.tint }));
  const all = [...pillars, ...extras];
  if (all.length <= HOME_GRID_CELLS) return { cells: all, more: [] };
  return { cells: all.slice(0, HOME_GRID_CELLS - 1), more: all.slice(HOME_GRID_CELLS - 1) };
}

/**
 * Dòng nhắc "Đổi rác lấy quà" ngay trên lưới lối tắt (thay ô Đổi rác cũ trong lưới): luôn có một dòng nên khối không đổi chiều cao khi cấu hình về.
 * Chương trình tạm dừng mà khách còn yêu cầu mở thì dòng đổi sang theo dõi yêu cầu, như ô cũ.
 */
export function homeRecycleRow(opts: HomePillarOptions = {}): { title: string; line: string; webHref: string; miniRoute: string; requests: boolean } {
  const p = resolveHomeEcosystemPillars({ ...opts, flashLive: true }).find((x) => x.id === 'recycle')!;
  const requests = opts.wastePausedWithOpenRequests === true;
  return { title: requests ? p.title : fillBootCopy('home.recycle.title'), line: opts.orderingPaused && !requests ? '' : p.subtitle, webHref: p.webHref, miniRoute: p.miniRoute, requests };
}

// ---- Thanh đáy ----

export type NavTabId = 'home' | 'browse' | 'scan' | 'offers' | 'profile';

export interface NavTabSpec {
  id: NavTabId;
  label: string;
  center?: boolean;
  /** 'offers-dot': chấm đỏ khi có việc ở Ưu đãi. 'active-orders': số đơn đang xử lý. */
  badge?: 'offers-dot' | 'active-orders';
}

export const NAV_TAB_SPECS: readonly NavTabSpec[] = [
  { id: 'home', label: 'Trang chủ' },
  { id: 'browse', label: 'Danh mục' },
  { id: 'scan', label: 'Quét mã', center: true },
  { id: 'offers', label: 'Ưu đãi', badge: 'offers-dot' },
  { id: 'profile', label: 'Cá nhân', badge: 'active-orders' },
];

/**
 * Trang khám phá không phải tab gốc nhưng vẫn giữ thanh đáy, để khách không bị kẹt ở trang con (UAT iPhone 28/11): Cộng đồng, Đổi rác, Vườn Xanh.
 * Trang con của chúng (chi tiết bài, tạo yêu cầu, màn chơi) và trang có thanh mua dính đáy (sản phẩm, giỏ, thanh toán) vẫn ẩn thanh.
 */
export const NAV_DISCOVERY_PATHS = {
  miniapp: ['/feed', '/recycle', '/game'],
  web: ['/cong-dong', '/doi-rac', '/vuon-xanh'],
} as const satisfies Record<'miniapp' | 'web', readonly string[]>;

/** Mã còn dưới số ngày này thì tính là sắp hết hạn. */
export const COUPON_EXPIRING_DAYS = 3;

export type OffersDotReason = 'check-in' | 'coupon-expiring';

/**
 * Mã còn hạn và hết hạn trong vòng `COUPON_EXPIRING_DAYS` ngày LỊCH giờ VN (cùng cách đếm chữ "Còn N ngày" của thẻ mã):
 * mã hết 23:59:59 ngày D phải sáng cờ suốt từ 00:00 ngày D-3, không phải từ 72 giờ trước lúc hết.
 */
export function isCouponExpiring(c: Pick<CouponDTO, 'endAt'>, now: number): boolean {
  const end = Date.parse(c.endAt);
  if (!Number.isFinite(end) || end < now) return false;
  const vnDay = (ms: number) => Math.floor((ms + 7 * 3_600_000) / 86_400_000);
  return vnDay(end - 1) - vnDay(now) <= COUPON_EXPIRING_DAYS;
}

/** Khoá `code@endAt` của các phiếu sắp hết hạn, để nhớ khách đã xem trang Ưu đãi với những mã nào; gia hạn (endAt đổi) là một khoá mới. */
export function expiringCouponIds(coupons: readonly Pick<CouponDTO, 'code' | 'endAt'>[] | null | undefined, now: number): string[] {
  return (coupons ?? []).filter((c) => isCouponExpiring(c, now)).map((c) => `${c.code}@${c.endAt}`);
}

/** Danh sách đã xem sau khi khách mở Ưu đãi: giữ cái cũ, thêm cái mới, bỏ trùng, chỉ nhớ 50 mã gần nhất. */
export function mergeSeenCouponIds(seen: readonly string[], current: readonly string[]): string[] {
  return [...new Set([...seen, ...current])].slice(-50);
}

export const OFFERS_SEEN_KEY = 'tubu_offers_seen_coupons';

/** Khoá mã sắp hết hạn đã xem của CHÍNH tài khoản này (`{ userId, items }`). Sai dạng, định dạng cũ hay khác tài khoản → rỗng. */
export function readSeenCoupons(storage: MemoryStorage | null, userId: string | null | undefined): string[] {
  if (!storage || !userId) return [];
  try {
    const v = JSON.parse(storage.getItem(OFFERS_SEEN_KEY) ?? 'null') as { userId?: unknown; items?: unknown } | null;
    if (!v || v.userId !== userId || !Array.isArray(v.items)) return [];
    return v.items.filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

export function writeSeenCoupons(storage: MemoryStorage | null, userId: string, items: readonly string[]): void {
  try {
    storage?.setItem(OFFERS_SEEN_KEY, JSON.stringify({ userId, items }));
  } catch {
    /* kho bị chặn: chấm tắt trong phiên này, lần mở sau có thể bật lại */
  }
}

/**
 * Chấm đỏ trên tab Ưu đãi. Lý do 1: chưa điểm danh hôm nay, giữ đến khi điểm danh. Lý do 2: có mã sắp hết hạn mà khách chưa thấy
 * khi mở trang Ưu đãi (`seenExpiringIds`); đã xem rồi thì tắt, chỉ bật lại khi có mã mới sắp hết hạn. Dữ liệu chưa về (undefined)
 * thì không chấm, để chấm không nháy lên rồi tắt.
 */
export function offersDotReason(
  input: {
    checkIn?: Pick<CheckInStatusResponse, 'checkedInToday'> | null;
    coupons?: readonly Pick<CouponDTO, 'code' | 'endAt'>[] | null;
    seenExpiringIds?: readonly string[] | null;
  },
  now: number,
): OffersDotReason | null {
  if (input.checkIn && !input.checkIn.checkedInToday) return 'check-in';
  const seen = new Set(input.seenExpiringIds ?? []);
  return expiringCouponIds(input.coupons, now).some((id) => !seen.has(id)) ? 'coupon-expiring' : null;
}

// ---- Hàng trạng thái đơn ở trang Cá nhân ----

export type OrderStatusKey = 'pending_payment' | 'processing' | 'shipping' | 'delivered' | 'subscriptions';

export interface OrderStatusSpec {
  key: OrderStatusKey;
  label: string;
  /** Có số đếm trên biểu tượng. "Đã giao" là lịch sử nên không đếm. */
  counted: boolean;
}

/** Khoá trùng `OrdersTabKey` để mở trang đơn đã lọc bằng `?tab=`. */
export const ORDER_STATUS_ROW: readonly OrderStatusSpec[] = [
  { key: 'pending_payment', label: 'Chờ thanh toán', counted: true },
  { key: 'processing', label: 'Đang xử lý', counted: true },
  { key: 'shipping', label: 'Đang giao', counted: true },
  { key: 'delivered', label: 'Đã giao', counted: false },
  { key: 'subscriptions', label: 'Định kỳ', counted: true },
];

// ---- Thẻ thành viên ----

const num = (n: number) => n.toLocaleString('vi-VN');

export interface MemberCardView {
  tierName: string | null;
  pointsLabel: string;
  /** "≈ 45.400đ"; null khi chưa biết giá trị một điểm. */
  valueLabel: string | null;
  progressPct: number;
  /** "Còn 18,3 triệu mua hàng lên Đại Thụ"; null khi đã hạng cao nhất hoặc chưa có số. */
  toGoLine: string | null;
}

export const moneyShort = (n: number) => (n >= 1_000_000 ? `${decimalVi(n / 1_000_000)} triệu` : `${num(n)}đ`);

export function memberCardView(opts: {
  overview: LoyaltyOverview | undefined;
  /** Tổng điểm hiển thị cho khách (hai lô cộng lại). */
  pointsTotal: number;
  /** Số đồng giảm khi dùng một điểm (cấu hình công khai). */
  vndPerPointRedeem: number | undefined;
}): MemberCardView {
  const { overview, pointsTotal, vndPerPointRedeem } = opts;
  const next = overview?.nextTier ?? null;
  let toGoLine: string | null = null;
  if (next) {
    if (next.spendingToGo != null) toGoLine = `Còn ${moneyShort(next.spendingToGo)} mua hàng lên ${next.name}`;
    else toGoLine = `Còn ${num(next.pointsToGo)} điểm lên ${next.name}`;
  }
  return {
    tierName: overview?.tier?.name ?? null,
    pointsLabel: `${num(pointsTotal)} điểm`,
    valueLabel: vndPerPointRedeem && vndPerPointRedeem > 0 ? `≈ ${num(Math.round(pointsTotal * vndPerPointRedeem))}đ` : null,
    progressPct: overview ? tierProgressPercent(overview) : 0,
    toGoLine,
  };
}

/**
 * Tên đọc cho vùng chạm của thẻ thành viên / thẻ Điểm Xanh. Chứa đủ chữ đang hiển thị (tên, hạng, điểm, giá trị quy đổi) rồi mới tới
 * hành động, để trình đọc màn hình và lệnh giọng nói khớp với những gì khách thấy.
 */
export function memberCardAriaLabel(card: Pick<MemberCardView, 'tierName' | 'pointsLabel' | 'valueLabel'>, action: string, greeting?: string, failedText?: string): string {
  const who = [greeting, card.tierName].filter(Boolean).join(' · ');
  // Tổng quan lỗi: dòng điểm trên thẻ đổi thành câu báo lỗi, nên tên đọc cũng thế (không còn số điểm không hiển thị).
  if (failedText) return [who, failedText].filter(Boolean).join(', ') + `. ${action}`;
  return [who, card.pointsLabel, card.valueLabel].filter(Boolean).join(', ') + `. ${action}`;
}

/**
 * Tên đọc của dải Điểm Xanh ở Ưu đãi: theo ĐÚNG thứ tự chữ nhìn thấy (hạng, "Hạng và lịch sử điểm", điểm, giá trị quy đổi) để tên bắt đầu bằng chữ nhìn thấy (WCAG 2.5.3);
 * axe bỏ dấu câu khi so, dấu phẩy chỉ giữ nhịp ngắt cho trình đọc màn hình.
 */
export function offersPointsAriaLabel(card: Pick<MemberCardView, 'tierName' | 'pointsLabel' | 'valueLabel'>, detail: string): string {
  return [card.tierName, detail, card.pointsLabel, card.valueLabel].filter(Boolean).join(', ');
}

// ---- Gợi ý cuộn vô tận ----

/** Số sản phẩm mỗi trang của lưới gợi ý. */
export const SUGGEST_PAGE_SIZE = 20;

/**
 * Lưới gợi ý web dựng dần: lần mở đầu ở điện thoại (2 cột) chỉ vẽ chừng này thẻ, đúng bằng số thẻ trước thẻ chen (`HOME_INTERLEAVE_AFTER`); phần đã tải còn lại
 * hiện khi khách sắp cuộn tới đáy lưới. Trang chủ ở điện thoại không dài quá 4,5 khung nhìn và không quá 1.200 nút DOM trước khi khách cuộn.
 */
export const SUGGEST_FIRST_RENDER = HOME_INTERLEAVE_AFTER;

/** Từ md (3–6 cột): 12 thẻ đầu chia đều 3/4/6 cột, hàng trước thẻ chen được lấp bằng xếp dày. */
export const SUGGEST_FIRST_RENDER_WIDE = 12;

/** Gộp gợi ý cá nhân hoá lên đầu rồi tới các trang danh mục, bỏ trùng theo id và giữ thứ tự. */
export function mergeSuggestions<T extends { id: string }>(personal: readonly T[], pages: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const p of [...personal, ...pages.flat()]) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

/** Màu nền và màu biểu tượng của ô lối tắt, theo biến thiết kế dùng chung. */
export const SHORTCUT_TINT_VARS: Record<ShortcutTint, { bg: string; fg: string }> = {
  forest: { bg: 'var(--forest-50)', fg: 'var(--forest-600)' },
  sage: { bg: 'var(--sage-100)', fg: 'var(--sage-700)' },
  clay: { bg: 'var(--clay-50)', fg: 'var(--clay-600)' },
  amber: { bg: 'var(--amber-50)', fg: 'var(--amber-600)' },
  sky: { bg: 'var(--blue-50)', fg: 'var(--blue-600)' },
  rose: { bg: 'var(--red-50)', fg: 'var(--red-600)' },
};

// ---- Nhớ số dòng "Việc cần làm" ----

export interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const TODO_ROWS_KEY = 'tubu_home_todo_rows';

/** Số dòng "Việc cần làm" lần mở trước của CHÍNH tài khoản này (0, 1 hoặc 2). Sai dạng, khác tài khoản hay không có kho → 0. */
export function readTodoRows(storage: MemoryStorage | null, userId: string | null | undefined): number {
  if (!storage || !userId) return 0;
  try {
    const v = JSON.parse(storage.getItem(TODO_ROWS_KEY) ?? 'null') as { userId?: unknown; rows?: unknown } | null;
    return v && v.userId === userId && (v.rows === 1 || v.rows === 2) ? v.rows : 0;
  } catch {
    return 0;
  }
}

export function writeTodoRows(storage: MemoryStorage | null, userId: string, rows: number): void {
  try {
    storage?.setItem(TODO_ROWS_KEY, JSON.stringify({ userId, rows: Math.min(2, Math.max(0, rows)) }));
  } catch {
    /* hết quota / bị chặn: lần sau không có khung chờ, khối vẫn đúng */
  }
}

/** Số dòng đã nhớ của tài khoản dùng gần nhất (bất kể là ai): để dựng khung chờ trong lúc còn khôi phục phiên. */
export function readLastTodoRows(storage: MemoryStorage | null): number {
  if (!storage) return 0;
  try {
    const v = JSON.parse(storage.getItem(TODO_ROWS_KEY) ?? 'null') as { rows?: unknown } | null;
    return v && (v.rows === 1 || v.rows === 2) ? v.rows : 0;
  } catch {
    return 0;
  }
}

/** Khoá loại khách (`{ userId, kind }`) mà cả hai app nhớ cho khung chờ Trang chủ. */
export const HOME_KIND_KEY = 'tubu_home_kind';

export interface RemovableStorage extends MemoryStorage {
  removeItem(key: string): void;
}

/** Đăng xuất: không còn tài khoản nào dùng gợi ý khung chờ, bỏ cả hai khoá. */
export function clearHomeHints(storage: RemovableStorage | null): void {
  if (!storage) return;
  for (const key of [HOME_KIND_KEY, TODO_ROWS_KEY]) {
    try {
      storage.removeItem(key);
    } catch {
      /* kho bị chặn: không có gì để bỏ */
    }
  }
}

/**
 * Gợi ý khung chờ (loại khách, số dòng Việc cần làm) là của tài khoản dùng gần nhất trên máy và được đọc cả khi chưa biết đang là ai
 * (lúc khôi phục phiên). Khi đăng nhập hay khôi phục ra một tài khoản KHÁC thì phải bỏ gợi ý của người trước ngay, kẻo khung chờ
 * lần mở sau dựng theo loại khách của họ. Trả true khi đã bỏ ít nhất một khoá (web dùng để xoá luôn cookie gợi ý).
 * Giá trị không đọc được hoặc không ghi chủ tài khoản cũng bỏ: không biết là của ai thì không được dùng cho ai.
 */
export function dropForeignHomeHints(storage: RemovableStorage | null, userId: string | null | undefined): boolean {
  if (!storage || !userId) return false;
  let dropped = false;
  for (const key of [HOME_KIND_KEY, TODO_ROWS_KEY]) {
    try {
      const raw = storage.getItem(key);
      if (raw === null) continue;
      let owner: unknown;
      try {
        owner = (JSON.parse(raw) as { userId?: unknown } | null)?.userId;
      } catch {
        owner = undefined;
      }
      if (owner !== userId) {
        storage.removeItem(key);
        dropped = true;
      }
    } catch {
      /* kho bị chặn: không có gì để bỏ */
    }
  }
  return dropped;
}

/** Chiều cao khung chờ của "Việc cần làm" cho số dòng đã nhớ: mỗi việc một dòng 64px; khoảng cách giữa khối do vỏ khối giữ. */
export const todoSkeletonHeight = (rows: number): number => rows * 64;

/**
 * Kệ Bán chạy nhất lấy dư so với tối đa 10 món của kệ để đủ sau khi bỏ món đã nằm ở kệ trên: dư 2 món, cộng chỗ cho bốn combo (`home.combos` tối đa 4) mỗi combo 3 món
 * (combo chiếm slug các món của nó); lấy 12 món thì 3–4 combo dựng từ món bán chạy làm kệ tụt dưới 3 món và ẩn. Theo lượt bán 30 ngày. Khớp HOME_BEST_SELLER_LIMIT phía API.
 */
export const HOME_BEST_SELLER_LIMIT = 24;

/** Khoá nhớ "lần mở trước có Giờ vàng" để dựng khung chờ đúng chỗ; chỉ ghi '1' hoặc '0'. */
export const FLASH_HINT_KEY = 'tubu_home_flash';
/** Dòng "suất kế" dưới kệ Giờ vàng. */
export const FLASH_NEXT_SLOT_HEIGHT = 44;

// '0' không có, '1' có Giờ vàng, '2' có Giờ vàng và dòng suất kế (khung chờ phải cao thêm `FLASH_NEXT_SLOT_HEIGHT`).
function readFlashHintValue(storage: MemoryStorage | null): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(FLASH_HINT_KEY);
  } catch {
    return null;
  }
}

/** Lần mở trước có suất Giờ vàng đang chạy không. Chưa nhớ hay không có kho → false (chờ im lặng, không giữ chỗ). */
export function readFlashHint(storage: MemoryStorage | null): boolean {
  const v = readFlashHintValue(storage);
  return v === '1' || v === '2';
}

/** Lần mở trước Giờ vàng có kèm dòng suất kế không (chỉ có nghĩa khi `readFlashHint` đúng). */
export function readFlashSlotHint(storage: MemoryStorage | null): boolean {
  return readFlashHintValue(storage) === '2';
}

export function writeFlashHint(storage: MemoryStorage | null, hasFlash: boolean, hasNextSlot = false): void {
  try {
    storage?.setItem(FLASH_HINT_KEY, hasFlash ? (hasNextSlot ? '2' : '1') : '0');
  } catch {
    /* kho bị chặn: lần sau không giữ chỗ, khối vẫn đúng */
  }
}

/** Khoá nhớ "lần mở trước có banner chiến dịch" để dựng khung chờ đúng chỗ; chỉ ghi '1' hoặc '0'. */
export const BANNER_HINT_KEY = 'tubu_home_banner';
/** Banner đầu trang Ưu đãi có vị trí đặt riêng (OFFERS_TOP): dùng chung khoá với Trang chủ thì khung chờ hiện rồi biến mất khi chỉ Trang chủ có banner. */
export const OFFERS_BANNER_HINT_KEY = 'tubu_offers_banner';

/** Chưa nhớ, giá trị lạ hay không có kho → false (chờ im lặng, không giữ chỗ). */
export function readBannerHint(storage: MemoryStorage | null, key: string = BANNER_HINT_KEY): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function writeBannerHint(storage: MemoryStorage | null, hasBanner: boolean, key: string = BANNER_HINT_KEY): void {
  try {
    storage?.setItem(key, hasBanner ? '1' : '0');
  } catch {
    /* kho bị chặn: lần sau không giữ chỗ, khối vẫn đúng */
  }
}

/** Số thẻ tối đa của khối Nhận mã ở Ưu đãi (3 thẻ đầu); gợi ý không nhớ quá số này. */
export const COLLECT_HINT_MAX = 3;
export const COLLECT_HINT_KEY = 'tubu_offers_collect';
const COLLECT_TICKET_HEIGHT = 88;
const COLLECT_TICKET_GAP = 12;

/** Số thẻ lần mở trước đã vẽ ở khối Nhận mã; chưa nhớ, giá trị lạ hay không có kho → 0 (chờ im lặng, không giữ chỗ). */
export function readCollectHint(storage: MemoryStorage | null): number {
  if (!storage) return 0;
  try {
    const n = Number(storage.getItem(COLLECT_HINT_KEY));
    return Number.isInteger(n) && n > 0 ? Math.min(n, COLLECT_HINT_MAX) : 0;
  } catch {
    return 0;
  }
}

export function writeCollectHint(storage: MemoryStorage | null, count: number): void {
  try {
    storage?.setItem(COLLECT_HINT_KEY, String(Math.min(Math.max(Math.floor(count), 0), COLLECT_HINT_MAX)));
  } catch {
    /* kho bị chặn: lần sau không giữ chỗ, khối vẫn đúng */
  }
}

/** Chiều cao `n` thẻ mã xếp dọc (thẻ `ticket` cao tối thiểu 88px, cách 12px); 0 thẻ thì không giữ chỗ. */
export function collectSkeletonHeight(n: number): number {
  return n <= 0 ? 0 : n * COLLECT_TICKET_HEIGHT + (n - 1) * COLLECT_TICKET_GAP;
}

/** Khoá nhớ số món Mua lại lần mở trước ('one' | 'many'), để khung chờ có đúng chiều cao dòng 88px hay kệ nhiều món. */
export const PURCHASED_HINT_KEY = 'tubu_home_purchased';
export type PurchasedHint = 'none' | 'one' | 'many';

/** Chưa nhớ, kho bị chặn hay giá trị lạ → 'none' (không giữ chỗ, chờ im lặng). */
export function readPurchasedHint(storage: MemoryStorage | null): PurchasedHint {
  if (!storage) return 'none';
  try {
    const v = storage.getItem(PURCHASED_HINT_KEY);
    return v === 'one' || v === 'many' ? v : 'none';
  } catch {
    return 'none';
  }
}

export function writePurchasedHint(storage: MemoryStorage | null, count: number): void {
  try {
    storage?.setItem(PURCHASED_HINT_KEY, count >= 2 ? 'many' : count === 1 ? 'one' : 'none');
  } catch {
    /* kho bị chặn: lần sau không giữ chỗ, khối vẫn đúng */
  }
}

/** Chiều cao dòng Mua lại (1 món) và hàng tiêu đề khối (`--section-header-h`). */
export const PURCHASED_LINE_HEIGHT = 88;
export const SECTION_HEADER_HEIGHT = 44;
/** Đệm trên và dưới của kệ ngang (`--rail-pad-block` = 8). */
const RAIL_PAD = 8;

/**
 * Thẻ của dải "Mua lại món quen" (QuickReorderStrip): ảnh vuông 128 (= `--tile-w-sm`), tên một dòng, giá, nút "+ Thêm" 44. Khung chờ và dải thật cùng đọc số này
 * (`apps/e2e` đo dải thật so với khung chờ để trang không nhảy).
 */
export const QUICK_REORDER_CARD_HEIGHT = 232;

/** Chiều cao khung chờ của khối Mua lại theo gợi ý nhớ: tiêu đề + một dòng 88, hay tiêu đề + dải thẻ "Mua lại món quen". */
export function purchasedSkeletonHeight(hint: PurchasedHint): number {
  if (hint === 'one') return SECTION_HEADER_HEIGHT + PURCHASED_LINE_HEIGHT;
  if (hint === 'many') return SECTION_HEADER_HEIGHT + RAIL_PAD * 2 + QUICK_REORDER_CARD_HEIGHT;
  return 0;
}

/** Chiều cao khối Giờ vàng chưa có dòng suất kế (đo thật Mini 375px: tiêu đề + một hàng thẻ). Khoảng cách tới khối kế do vỏ khối lo nên khung chờ cao đúng bằng số này. */
export const FLASH_SKELETON_HEIGHT = 316;

/** Lưới Danh mục ở Trang chủ: ô vuông 56 + cách 4 + nhãn hai dòng 32; MỘT hàng 5 cột, đệm trên 4 và dưới 8. Không xếp hai hàng, không cuộn ngang: danh mục còn lại ở tab Danh mục. */
export const CATEGORY_TILE_SIZE = 56;
export const CATEGORY_LABEL_HEIGHT = 32;
export const CATEGORY_CELL_HEIGHT = CATEGORY_TILE_SIZE + 4 + CATEGORY_LABEL_HEIGHT;
/**
 * Khổ rất hẹp (320–359px): cột 20% chỉ ~58–62px nên ô 56px còn khe 2–6px với ô kề. Ô vuông co lại để luôn chừa ít nhất `CATEGORY_TILE_GUTTER` px mỗi bên cột;
 * từ 375px cột rộng ≥ 68,6px nên ô vẫn đúng `CATEGORY_TILE_SIZE` (bằng Mini App).
 */
export const CATEGORY_TILE_GUTTER = 3;
export const CATEGORY_GRID_COLUMNS = 5;
/** Số ô tối đa của hàng Danh mục ở Trang chủ, kể cả ô "Tất cả" (4 danh mục đầu + "Tất cả"). */
export const CATEGORY_GRID_MAX_CELLS = CATEGORY_GRID_COLUMNS;

/** Danh mục Trang chủ thật sự vẽ: cắt theo thứ tự có sẵn cho vừa một hàng; có ô "Tất cả" (`withSeeAll`) thì nhường cho nó một ô. */
export function homeCategoryEntries<T>(entries: readonly T[], withSeeAll: boolean): T[] {
  return entries.slice(0, CATEGORY_GRID_MAX_CELLS - (withSeeAll ? 1 : 0));
}

/** Số ô khung chờ của Danh mục: số danh mục lần tải trước cộng ô "Tất cả", không quá một hàng (5). */
export function categorySkeletonCells(placeholderCount: number): number {
  return Math.min(placeholderCount + 1, CATEGORY_GRID_MAX_CELLS);
}

/**
 * Chiều cao khối Danh mục (tiêu đề + lưới) với `cells` ô kể cả "Tất cả": một hàng khi ≤5 ô, hai hàng từ 6 ô. Trang chủ không bao giờ vẽ quá
 * `CATEGORY_GRID_MAX_CELLS` ô nên chỉ dùng nhánh một hàng; khung chờ cắt `cells` về mức đó trước khi gọi.
 */
export function categoriesBlockHeight(cells: number): number {
  const rows = cells <= CATEGORY_GRID_COLUMNS ? 1 : 2;
  return SECTION_HEADER_HEIGHT + 4 + rows * CATEGORY_CELL_HEIGHT + (rows - 1) * 8 + 8;
}

/**
 * Chiều cao khối Danh mục của Trang chủ: đúng một hàng lưới (`categoriesBlockHeight`). tubu-w68-03 bỏ hàng chip Thương hiệu khỏi Trang chủ (hai hàng điều
 * hướng chồng nhau ở màn đầu); chip Thương hiệu còn ở tab Danh mục.
 */
export function homeCategoriesBlockHeight(cells: number): number {
  return categoriesBlockHeight(cells);
}

/** Dòng nhắc "Đổi rác lấy quà" (`homeRecycleRow`) ngay trên lưới lối tắt: biểu tượng 40, tiêu đề + một dòng phụ, chạm cả dòng. */
export const HOME_RECYCLE_ROW_HEIGHT = 64;

/**
 * Chiều cao các ô của khung chờ chung Trang chủ (`HomeSettlingSkeleton`), theo thứ tự khối dưới dải ngữ cảnh: danh mục một hàng 5 ô, kệ Bán chạy nhất, lối vào, dải Story.
 * Mini App và web dùng chung để khung chờ thay bằng khối thật không làm trang nhảy; đổi chiều cao khối thật thì sửa ở đây (số đo Mini 375px).
 */
export const HOME_SETTLING_HEIGHTS = {
  // Banner tỉ lệ 5:2 (`--banner-ratio`) ở 375px trừ đệm 16 mỗi bên.
  banner: Math.round((375 - 32) / 2.5),
  // Khối lối tắt: dòng Đổi rác 64 + khe 8 + MỘT hàng 4 ô (`homeShortcutGrid`), ô 80 (biểu tượng 44 + 4 + nhãn hai dòng 32) = 152.
  shortcuts: HOME_RECYCLE_ROW_HEIGHT + 8 + 80,
  // Dải Story: tiêu đề 24 + 8, vòng 72 (ảnh 64 + viền 4 mỗi bên), 6, nhãn hai dòng 32 = 142, làm tròn 144. Khối thật đặt đúng chiều cao này.
  stories: 144,
  flash: FLASH_SKELETON_HEIGHT,
  categories: homeCategoriesBlockHeight(CATEGORY_GRID_MAX_CELLS),
  products: 298,
} as const;
