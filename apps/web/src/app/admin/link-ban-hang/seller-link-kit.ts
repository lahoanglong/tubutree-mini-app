import { FUNNEL_OTHER_KEY } from '@tubutree/shared-types';
import { formatVnd } from '@/lib/format-vnd';
import { isSellerLink } from '@/lib/seller-link';

/**
 * Bộ tạo link và mẫu tin cho người bán gửi tay. Chỉ tạo chữ để người bán tự chép; không có lệnh gửi nào.
 *
 * Mẫu tin chưa được chủ duyệt: nút chép khoá tới khi đổi hằng này thành `true` sau khi chủ duyệt chữ.
 */
export const SELLER_MESSAGES_APPROVED: boolean = false;

export type ChannelKey = 'zalo' | 'nhom' | 'the' | 'fb';
export const CHANNELS: readonly { key: ChannelKey; label: string; src: string }[] = [
  { key: 'zalo', label: 'Zalo cá nhân', src: 'zalo' },
  { key: 'nhom', label: 'Nhóm khách quen', src: 'zalo-nhom' },
  { key: 'the', label: 'Thẻ trong hộp hàng', src: 'the-hop-hang' },
  { key: 'fb', label: 'Facebook', src: 'facebook' },
];

export interface Situation {
  key: string;
  label: string;
  channel: ChannelKey;
  /** Tên link điền sẵn. */
  name: string;
  target: string;
  /** `{link}` = link đang tạo, `{ship}` = câu miễn phí giao theo cấu hình (bỏ khi chưa biết mức). */
  text: string;
  /** Hết thời điểm này thì ẩn: ưu đãi trong mẫu đã kết thúc. */
  until?: string;
}

export const SITUATIONS: readonly Situation[] = [
  {
    key: 'san',
    label: 'Khách cũ trên sàn',
    channel: 'zalo',
    name: 'khach-san',
    target: '/',
    text: 'Chào bạn, mình là người của Tubu Tree. Cảm ơn bạn đã từng mua hàng của Tubu trên sàn. Giờ bạn đặt thẳng trên web được rồi, xem món ở đây: {link}. {ship} Cần tư vấn món nào bạn nhắn lại mình nhé.',
  },
  {
    key: 'refill',
    label: 'Khách quen mua Refill',
    channel: 'nhom',
    name: 'refill',
    target: '/tiet-kiem-refill',
    text: 'Chào bạn, chai ở nhà sắp hết chưa? Bạn giữ lại chai cũ và mua túi Refill để châm thêm là được, bớt một chai nhựa. Các gói Refill đang bán ở đây: {link}. {ship}',
  },
  {
    key: 'nguoi-quen',
    label: 'Người quen',
    channel: 'zalo',
    name: 'nguoi-quen',
    target: '/quay-qua',
    text: 'Mình đang làm web bán đồ sạch cho nhà cửa, Tubu Tree. Đến hết 31/12, đăng nhập Zalo bằng tài khoản có số điện thoại thì có 3 lượt quay quà miễn phí, trúng thì quà giao kèm đơn với giá 0đ. Bạn ghé xem, thấy chỗ nào khó dùng thì nhắn mình nhé: {link}',
    until: '2027-01-01T00:00:00+07:00',
  },
  {
    key: 'cuoi-nam',
    label: 'Quà cuối năm',
    channel: 'zalo',
    name: 'qua-cuoi-nam',
    target: '/bo-qua-tang',
    text: 'Chào bạn, cuối năm bạn cần quà cho người thân hay đồng nghiệp thì xem thử mấy bộ quà của Tubu Tree: {link}. Bạn nhắn mình số người nhận và khoảng tiền, mình gợi ý món phù hợp. {ship}',
    until: '2027-01-01T00:00:00+07:00',
  },
  {
    key: 'tet',
    label: 'Quà Tết',
    channel: 'zalo',
    name: 'qua-tet',
    target: '/bo-qua-tang',
    text: 'Chào bạn, Tết này bạn định biếu quà nhà ai chưa? Tubu Tree có bộ quà đồ dùng trong nhà, xem ở đây: {link}. Bạn đặt sớm để kịp giao trước Tết; ngày giao mình xác nhận khi bạn chốt đơn. {ship}',
    until: '2027-02-06T00:00:00+07:00',
  },
  {
    key: 'bo-gio',
    label: 'Khách bỏ giỏ',
    channel: 'zalo',
    name: 'bo-gio',
    target: '/gio-hang',
    text: 'Chào bạn, hôm trước bạn chọn món ở Tubu Tree mà chưa đặt. Mở link này bằng đúng trình duyệt bạn đã chọn món thì giỏ vẫn còn: {link}. Vướng phí giao hay cách trả tiền, bạn nhắn mình giúp ngay. {ship}',
  },
];

export const activeSituations = (now: number): Situation[] => SITUATIONS.filter((s) => !s.until || now < Date.parse(s.until));

export function sellerMessage(s: Situation, url: string, freeShipFrom: number | null): string {
  const ship = freeShipFrom ? `Hàng Tubu Tree từ ${formatVnd(freeShipFrom)} được miễn phí giao.` : '';
  return s.text.replace('{ship}', () => ship).replace(/ {2,}/g, ' ').trim().replace('{link}', () => url);
}

export const LINK_NAME_MAX = 30;

const slugOf = (raw: string): string =>
  raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '');

/** "Nhóm Q.7" thành "nhom-q-7". */
export const linkName = (raw: string): string => slugOf(raw).slice(0, LINK_NAME_MAX).replace(/-+$/, '');

/** Xét tên CHƯA cắt: số điện thoại nằm vắt qua chỗ cắt vẫn để lại gần trọn số trong link. */
const hasLongNumber = (raw: string): boolean => /\d{9}/.test(slugOf(raw).replace(/-/g, ''));

const ORIGIN = 'https://tubutree.com';
const SOURCE_PARAMS = ['src', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'card', 'l', 'ref'];

/** Đường dẫn trong web Tubu (đã bỏ mã nguồn cũ), hoặc null khi là trang ngoài, trang nội bộ hay gõ sai. */
export function cleanTarget(raw: string): string | null {
  const v = raw.trim();
  if (!/^(?:https:\/\/|\/)/i.test(v) || /\s/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v, ORIGIN);
  } catch {
    return null;
  }
  if (u.origin !== ORIGIN && u.origin !== 'https://www.tubutree.com') return null;
  if (u.username || /^\/(?:admin|merchant)(?:\/|$)/.test(u.pathname)) return null;
  for (const p of SOURCE_PARAMS) u.searchParams.delete(p);
  return `${u.pathname}${u.search}${u.hash}`;
}

export type SellerLinkResult = { ok: true; link: string; url: string } | { ok: false; problem: string };

export function buildSellerLink({ channel, name, target }: { channel: ChannelKey; name: string; target: string }): SellerLinkResult {
  const slug = linkName(name);
  if (!slug) return { ok: false, problem: 'Đặt tên cho link, ví dụ khach-quen.' };
  const link = `ban-${channel}-${slug}`;
  if (hasLongNumber(name) || !isSellerLink(link)) return { ok: false, problem: 'Tên link có dãy số dài như số điện thoại. Bớt số đi.' };
  const path = cleanTarget(target);
  if (!path) return { ok: false, problem: 'Trang mở ra phải là trang của tubutree.com, ví dụ /san-pham/…' };
  const u = new URL(path, ORIGIN);
  u.searchParams.set('src', CHANNELS.find((c) => c.key === channel)!.src);
  u.searchParams.set('utm_campaign', link);
  return { ok: true, link, url: u.toString() };
}

export function sellerLinkLabel(key: string): { channel: string; name: string } {
  if (key === FUNNEL_OTHER_KEY) return { channel: '', name: 'Các link còn lại' };
  const [, channel, name] = /^ban-([a-z]+)-(.+)$/.exec(key) ?? [];
  return { channel: CHANNELS.find((c) => c.key === channel)?.label ?? '', name: name ?? key };
}
