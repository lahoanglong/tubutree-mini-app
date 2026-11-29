import type { PublicConfig } from '../api/config';

/** Trang "Kênh chính thức" chỉ có trên web: chính sách Zalo không cho Mini App dẫn khách ra sàn hay mạng xã hội khác. */
export const CHANNELS_PATH = '/channels';

/**
 * Chữ của trang Kênh chính thức. Tách khỏi `shop-copy.ts` như `refill-landing.ts`: chỉ trang này nạp.
 * Mục đích trang: khách biết Tubu có gian hàng trên sàn (để tin là hàng thật), nhưng thấy rõ lý do mua thẳng trên tubutree.com.
 */
export const CHANNELS_COPY = {
  title: 'Kênh chính thức Tubu Tree',
  /** Tiêu đề thẻ trang: khuôn của layout tự thêm " — Tubu Tree". */
  seoTitle: 'Kênh chính thức',
  intro: 'Mua ở đâu cũng là hàng chính hãng. Mua thẳng trên tubutree.com, bạn có thêm những quyền lợi sàn không có.',
  metaDescription: 'Gian hàng Shopee, Lazada và trang mạng xã hội chính thức của Tubu Tree. So sánh quyền lợi khi mua trên sàn và mua thẳng trên tubutree.com.',
  heroTitle: 'Mua thẳng trên tubutree.com',
  heroBody: 'Tubu chăm sóc đơn của bạn từ lúc đặt tới lúc dùng hết, không qua trung gian.',
  heroWelcome: 'Khách mới: giảm {amount} cho đơn từ {min}',
  heroWelcomeFreeShip: 'Khách mới: giảm {amount} và miễn phí giao đơn đầu từ {min}',
  heroCta: 'Mua sắm ngay',
  compareTitle: 'Sàn và tubutree.com khác nhau ở đâu',
  compareCaption: 'So sánh quyền lợi khi mua trên sàn và trên tubutree.com',
  colBenefit: 'Quyền lợi',
  colMarketplace: 'Sàn',
  colWeb: 'tubutree.com',
  supportTitle: 'Hỗ trợ trực tiếp là thế nào',
  supportPeople: 'Bạn nói chuyện thẳng với người đóng gói đơn của bạn, không qua tổng đài trung gian.',
  supportReturn: 'Sản phẩm lỗi, thiếu: báo Tubu kèm ảnh trong {days} ngày sau khi nhận, Tubu xét đổi trả trực tiếp, không qua bên thứ ba.',
  supportReturnNoDays: 'Sản phẩm lỗi, thiếu: báo Tubu kèm ảnh, Tubu xét đổi trả trực tiếp, không qua bên thứ ba.',
  supportAdvice: 'Hỏi cách dùng, cách pha, chọn mùi: người hiểu sản phẩm trả lời bạn.',
  supportChat: 'Chat với Tubu',
  supportCall: 'Gọi {phone}',
  supportZalo: 'Nhắn Zalo',
  claimTitle: 'Đã mua Tubu trên sàn?',
  claimBody: 'Quét mã trên đơn Shopee, Lazada trong {days} ngày kể từ ngày đặt để được cộng Điểm Xanh.',
  claimCta: 'Quét đơn nhận điểm',
  marketplacesTitle: 'Tubu Tree trên sàn',
  marketplacesSub: 'Tiện khi bạn đang có mã giảm giá của sàn',
  socialsTitle: 'Theo dõi Tubu',
  socialsSub: 'Mẹo sống xanh, video cách dùng, ưu đãi mới',
  bottomCta: 'Xem sản phẩm trên tubutree.com',
  opensNewTab: '(mở thẻ mới)',
} as const;

export type ChannelsCopyKey = keyof typeof CHANNELS_COPY;

/** Số ký tự tối đa sau khi điền giá trị xấu nhất; null = đoạn văn tự xuống dòng. Chỉ spec đọc. */
export const CHANNELS_COPY_MAX: Record<ChannelsCopyKey, number | null> = {
  title: 30,
  seoTitle: 20,
  intro: null,
  metaDescription: 160,
  heroTitle: 30,
  heroBody: null,
  heroWelcome: null,
  heroWelcomeFreeShip: null,
  heroCta: 20,
  compareTitle: 40,
  compareCaption: null,
  colBenefit: 12,
  colMarketplace: 12,
  colWeb: 14,
  supportTitle: 30,
  supportPeople: null,
  supportReturn: null,
  supportReturnNoDays: null,
  supportAdvice: null,
  supportChat: 20,
  supportCall: 20,
  supportZalo: 20,
  claimTitle: 30,
  claimBody: null,
  claimCta: 22,
  marketplacesTitle: 30,
  marketplacesSub: 44,
  socialsTitle: 30,
  socialsSub: 44,
  bottomCta: 34,
  opensNewTab: 14,
};

export function channelsCopy(key: ChannelsCopyKey, vars: Record<string, string | number> = {}): string {
  return CHANNELS_COPY[key].replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export type ChannelKind = 'shopee' | 'lazada' | 'facebook' | 'tiktok' | 'youtube' | 'instagram';

export interface OfficialChannel {
  kind: ChannelKind;
  /** Tên khách thấy trên sàn hay trên mạng xã hội. */
  name: string;
  /** Dòng phụ: tên sàn hoặc tên tài khoản. */
  handle: string;
  /** Link gốc, không kèm tham số tiếp thị liên kết. */
  url: string;
  /** Mang tên Tubu Tree: chỉ những kênh này vào `sameAs` của Organization Tubu Tree (kênh Fuwa3e là thương hiệu khác). */
  tubuBrand: boolean;
}

/**
 * Gian hàng sàn chính thức. Link rút gọn s.shopee.vn, s.lazada.vn của hello.tubutree.com dẫn tới đúng các gian hàng này nhưng kèm
 * tham số tiếp thị liên kết, nên ở đây dùng link gốc. Thêm, bớt gian hàng chỉ sửa ở đây.
 */
export const OFFICIAL_MARKETPLACES: readonly OfficialChannel[] = [
  { kind: 'shopee', name: 'Tubu Tree', handle: 'Shopee', url: 'https://shopee.vn/tubu.tree', tubuBrand: true },
  { kind: 'shopee', name: 'Fuwa3e Official', handle: 'Shopee', url: 'https://shopee.vn/fuwa3e_official', tubuBrand: false },
  { kind: 'lazada', name: 'Tubu Tree', handle: 'Lazada', url: 'https://www.lazada.vn/shop/tubu-tree', tubuBrand: true },
  { kind: 'lazada', name: 'Fuwa3e Vietnam', handle: 'Lazada', url: 'https://www.lazada.vn/shop/fuwa3e-vietnam', tubuBrand: false },
];

/** Trang mạng xã hội chính thức (cùng nguồn với `sameAs` của Organization ở trang chủ). */
export const OFFICIAL_SOCIALS: readonly OfficialChannel[] = [
  { kind: 'facebook', name: 'Facebook', handle: 'Tubu Tree', url: 'https://www.facebook.com/tubutree', tubuBrand: true },
  { kind: 'tiktok', name: 'TikTok', handle: '@tubutree.com', url: 'https://www.tiktok.com/@tubutree.com', tubuBrand: true },
  { kind: 'tiktok', name: 'TikTok', handle: '@fuwa3e.com', url: 'https://www.tiktok.com/@fuwa3e.com', tubuBrand: false },
  { kind: 'youtube', name: 'YouTube', handle: '@tubu_tree', url: 'https://www.youtube.com/@tubu_tree', tubuBrand: true },
  { kind: 'instagram', name: 'Instagram', handle: '@tubutree', url: 'https://www.instagram.com/tubutree', tubuBrand: true },
];

/** Mọi link chính thức (sàn + mạng xã hội). */
export const OFFICIAL_CHANNEL_URLS: readonly string[] = [...OFFICIAL_MARKETPLACES, ...OFFICIAL_SOCIALS].map((c) => c.url);

/** Link mang tên Tubu Tree, cho `sameAs` của Organization Tubu Tree. */
export const TUBU_SAME_AS_URLS: readonly string[] = [...OFFICIAL_MARKETPLACES, ...OFFICIAL_SOCIALS].filter((c) => c.tubuBrand).map((c) => c.url);

/** Khoá so trùng link: bỏ giao thức, `www.`, `/` cuối, không phân biệt hoa thường. */
export function channelUrlKey(url: string): string {
  return url.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
}

export type CompareMark = 'yes' | 'partial' | 'no';

export interface CompareCell {
  mark: CompareMark;
  text: string;
}

export interface CompareRow {
  key: 'authentic' | 'price' | 'recycle' | 'support' | 'points' | 'welcome' | 'subscribe' | 'groupBuy';
  label: string;
  marketplace: CompareCell;
  web: CompareCell;
}

export type ChannelsConfig = Pick<
  PublicConfig,
  'loyalty' | 'chat' | 'waste' | 'newCustomer' | 'subscribeDiscountPct' | 'groupBuy' | 'returnWindowDays'
>;

const vndText = (n: number) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
const pctText = (n: number) => `${Number.isInteger(n) ? n : Number(n.toFixed(1))}%`;


const NOT_AVAILABLE: CompareCell = { mark: 'no', text: 'Không có' };

function pointsRow(loyalty: ChannelsConfig['loyalty']): CompareRow {
  const webPct = loyalty?.earnPct;
  const marketPct = loyalty?.marketplaceEarnPct;
  const claimOn = loyalty?.marketplaceClaimEnabled === true;
  const maxMult = Math.max(1, ...Object.values(loyalty?.tierMultipliers ?? {}));
  // Chỉ ghi số khi web cộng nhiều hơn sàn: ghi số lúc web thấp hơn thì chính bảng kéo khách về sàn.
  const webHigher =
    typeof webPct === 'number' && webPct > 0 && (!claimOn || (typeof marketPct === 'number' && webPct > marketPct));
  const multText = maxMult > 1 ? `, lên hạng nhân tới x${Number(maxMult.toFixed(1))}` : '';
  const marketplace: CompareCell = !claimOn
    ? NOT_AVAILABLE
    : webHigher && typeof marketPct === 'number'
      ? { mark: 'partial', text: `Tự quét đơn, nhận ${pctText(marketPct)}` }
      : { mark: 'partial', text: 'Phải tự quét đơn sau khi nhận' };
  return {
    key: 'points',
    label: 'Điểm Xanh',
    marketplace,
    web: { mark: 'yes', text: webHigher ? `Tự cộng ${pctText(webPct)} mỗi đơn${multText}` : `Tự cộng sau mỗi đơn${multText}` },
  };
}

function supportRow(chat: ChannelsConfig['chat']): CompareRow {
  return {
    key: 'support',
    label: 'Hỗ trợ',
    marketplace: { mark: 'partial', text: 'Qua quy trình khiếu nại của sàn' },
    web: {
      mark: 'yes',
      text: chat?.enabled === true ? `Chat thẳng với Tubu ${chat.hours.start}–${chat.hours.end}` : 'Gọi, nhắn Zalo thẳng cho Tubu',
    },
  };
}

/**
 * Bảng so sánh sàn và tubutree.com, dựng từ cấu hình công khai: dòng của một chương trình chỉ hiện khi chương trình đó bật,
 * và mọi con số đọc từ cấu hình (không ghi số cứng). Không đọc được cấu hình thì còn các dòng không cần số.
 */
export function channelCompareRows(cfg?: Partial<ChannelsConfig>): CompareRow[] {
  const rows: CompareRow[] = [
    {
      key: 'authentic',
      label: 'Hàng chính hãng',
      marketplace: { mark: 'yes', text: 'Gian hàng chính thức' },
      web: { mark: 'yes', text: 'Tubu phân phối chính hãng' },
    },
    { key: 'price', label: 'Giá tốt', marketplace: { mark: 'yes', text: 'Có' }, web: { mark: 'yes', text: 'Có' } },
  ];
  const waste = cfg?.waste;
  if (waste?.enabled && (waste.pickup || waste.dropoff)) {
    // Không hứa người giao đơn thu mọi món: vỏ chai, hộp sữa chỉ nhận ở kho, pin chỉ nhận ở điểm nhận hoặc lấy tận nơi TP.HCM.
    rows.push({ key: 'recycle', label: 'Đổi rác lấy quà', marketplace: NOT_AVAILABLE, web: { mark: 'yes', text: 'Đổi bao bì, vỏ chai, pin cũ lấy Điểm Xanh' } });
  }
  rows.push(supportRow(cfg?.chat));
  // Chưa đọc được cấu hình điểm thì bỏ dòng: không biết chương trình quét đơn sàn bật hay tắt, ghi gì cũng có thể sai.
  if (cfg?.loyalty) rows.push(pointsRow(cfg.loyalty));
  const welcome = cfg?.newCustomer?.welcomeVoucher;
  if (welcome && welcome.amount > 0) {
    rows.push({
      key: 'welcome',
      label: 'Quà khách mới',
      marketplace: { mark: 'partial', text: 'Theo chương trình của sàn' },
      web: { mark: 'yes', text: `Giảm ${vndText(welcome.amount)} đơn đầu` },
    });
  }
  const sub = cfg?.subscribeDiscountPct;
  if (typeof sub === 'number' && sub > 0) {
    rows.push({ key: 'subscribe', label: 'Giao định kỳ', marketplace: NOT_AVAILABLE, web: { mark: 'yes', text: `Giảm ${pctText(sub < 1 ? sub * 100 : sub)} mỗi kỳ cho món Tubu` } });
  }
  const group = cfg?.groupBuy;
  if (group && group.discountPct > 0 && group.targetSize > 1) {
    rows.push({
      key: 'groupBuy',
      label: 'Mua chung',
      marketplace: NOT_AVAILABLE,
      web: { mark: 'yes', text: `Rủ ${group.targetSize} người, giảm ${pctText(group.discountPct)} cho món Tubu` },
    });
  }
  return rows;
}

/** Dòng ưu đãi khách mới ở thẻ đầu trang; null khi chương trình tắt hoặc chưa đọc được cấu hình. */
export function channelsWelcomeLine(cfg?: Partial<ChannelsConfig>): string | null {
  const nc = cfg?.newCustomer;
  const v = nc?.welcomeVoucher;
  if (!v || v.amount <= 0) return null;
  const vars = { amount: vndText(v.amount), min: vndText(v.minOrder) };
  const freeShip = nc?.firstOrderFreeShip?.enabled === true && nc.firstOrderFreeShip.minSubtotal === v.minOrder;
  return channelsCopy(freeShip ? 'heroWelcomeFreeShip' : 'heroWelcome', vars);
}

/** Câu đổi trả của khối Hỗ trợ trực tiếp: ghi số ngày khi cấu hình có. */
export function channelsReturnLine(cfg?: Partial<ChannelsConfig>): string {
  const days = cfg?.returnWindowDays;
  return typeof days === 'number' && days > 0 ? channelsCopy('supportReturn', { days }) : channelsCopy('supportReturnNoDays');
}

/** Thẻ "Đã mua Tubu trên sàn?": chỉ khi chương trình quét đơn sàn bật và cấu hình có hạn ngày. */
export function channelsClaimLine(cfg?: Partial<ChannelsConfig>): string | null {
  const l = cfg?.loyalty;
  const days = l?.marketplaceClaimMaxAgeDays;
  if (l?.marketplaceClaimEnabled !== true || typeof days !== 'number' || days <= 0) return null;
  return channelsCopy('claimBody', { days });
}
