import type { EventQuest } from '../api/event-quests';
import type { WheelMission, WheelMissionGroup, WheelPrizeType, WheelState } from '../api/event-wheel';
import { missionNow } from './event-wheel';

/** Nhiệm vụ và lưới quà của trang quay, dùng chung cho web và Mini App: tên ngắn, logo kênh, thứ tự, tiến độ. Dữ liệu sự kiện giữ nguyên, chỉ đổi cách hiện. */

export type WheelChannel = 'shopee' | 'tiktok' | 'facebook' | 'zalo' | 'youtube' | 'lazada' | 'instagram' | 'x' | 'maps';
/** Việc làm trong Tubu Tree: app vẽ biểu tượng nét của mình. */
export type WheelOwnTask = 'checkin' | 'view' | 'invite' | 'order' | 'share' | 'other';

interface ChannelShape {
  d: string;
  fill?: string;
  /** Nét vẽ thay cho mảng màu. */
  stroke?: string;
  width?: number;
}

/** Logo kênh trong khung 24x24: nền bo góc và các nét trên nền. */
export const WHEEL_CHANNELS: Record<WheelChannel, { label: string; bg: string; shapes: readonly ChannelShape[] }> = {
  shopee: {
    label: 'Shopee',
    bg: '#EE4D2D',
    shapes: [
      { d: 'M5 8.5H19L18.2 19A1.6 1.6 0 0 1 16.6 20.5H7.4A1.6 1.6 0 0 1 5.8 19Z', fill: '#FFFFFF' },
      { d: 'M8.8 8.5C8.8 5.6 10.2 3.7 12 3.7S15.2 5.6 15.2 8.5', stroke: '#FFFFFF', width: 1.5 },
      { d: 'M14.2 11.7C13.5 11.1 12.8 10.9 12 10.9C10.8 10.9 9.9 11.6 9.9 12.6C9.9 14.9 14.3 13.9 14.3 16.2C14.3 17.3 13.3 18 12 18C11 18 10.2 17.7 9.5 17.1', stroke: '#EE4D2D', width: 1.5 },
    ],
  },
  tiktok: {
    label: 'TikTok',
    bg: '#010101',
    shapes: [
      { d: 'M12.6 4H15.1C15.3 6 16.5 7.4 18.6 7.6V10.1C17.3 10.1 16.1 9.7 15.1 9V14.8C15.1 17.8 13 19.8 10.3 19.8C7.6 19.8 5.6 17.7 5.6 15.1C5.6 12.3 7.9 10.2 10.9 10.5V13.1C9.4 12.8 8.2 13.7 8.2 15.1C8.2 16.4 9.1 17.2 10.3 17.2C11.7 17.2 12.6 16.3 12.6 14.7Z', fill: '#FFFFFF' },
    ],
  },
  facebook: {
    label: 'Facebook',
    bg: '#1877F2',
    shapes: [{ d: 'M13.6 21V13.6H16.1L16.5 10.7H13.6V8.9C13.6 8 13.9 7.5 15 7.5H16.6V4.9C16.3 4.9 15.4 4.8 14.3 4.8C12 4.8 10.6 6.2 10.6 8.6V10.7H8V13.6H10.6V21Z', fill: '#FFFFFF' }],
  },
  zalo: {
    label: 'Zalo',
    bg: '#0068FF',
    shapes: [
      { d: 'M12 4.2C7.3 4.2 3.8 7.2 3.8 11.1C3.8 13.4 5 15.4 6.9 16.7L6.2 19.6L9.5 17.8C10.3 18 11.1 18.1 12 18.1C16.7 18.1 20.2 15 20.2 11.1S16.7 4.2 12 4.2Z', fill: '#FFFFFF' },
      { d: 'M9.2 8.4H14.6L9.2 13.9H14.8', stroke: '#0068FF', width: 1.7 },
    ],
  },
  youtube: {
    label: 'YouTube',
    bg: '#FF0000',
    shapes: [{ d: 'M9.2 6.9V17.1L17.8 12Z', fill: '#FFFFFF' }],
  },
  lazada: {
    label: 'Lazada',
    bg: '#0F136D',
    shapes: [
      { d: 'M12 19.6L4.6 15.2V8.4L8.3 6.3L12 8.5Z', fill: '#FF9900' },
      { d: 'M12 19.6L19.4 15.2V8.4L15.7 6.3L12 8.5Z', fill: '#F5006F' },
    ],
  },
  instagram: {
    label: 'Instagram',
    bg: '#D6336C',
    shapes: [
      { d: 'M8.5 4.8H15.5A3.7 3.7 0 0 1 19.2 8.5V15.5A3.7 3.7 0 0 1 15.5 19.2H8.5A3.7 3.7 0 0 1 4.8 15.5V8.5A3.7 3.7 0 0 1 8.5 4.8Z', stroke: '#FFFFFF', width: 1.6 },
      { d: 'M12 8.6A3.4 3.4 0 1 1 12 15.4A3.4 3.4 0 1 1 12 8.6Z', stroke: '#FFFFFF', width: 1.6 },
      { d: 'M16.2 6.9A.9.9 0 1 1 16.2 8.7A.9.9 0 1 1 16.2 6.9Z', fill: '#FFFFFF' },
    ],
  },
  x: {
    label: 'X',
    bg: '#0F0F0F',
    shapes: [
      { d: 'M5.5 5.5H9L18.5 18.5H15Z', stroke: '#FFFFFF', width: 1.4 },
      { d: 'M18 5.5L13 11.2M10.8 13.2L6 18.5', stroke: '#FFFFFF', width: 1.4 },
    ],
  },
  maps: {
    label: 'Google Maps',
    bg: '#E8F0FE',
    shapes: [
      { d: 'M12 9.5L16.95 4.55A7 7 0 0 1 17.5 13.8C15.6 16.3 13 18.3 12 22Z', fill: '#34A853' },
      { d: 'M12 9.5V22C11 18.3 8.4 16.3 6.5 13.8Z', fill: '#FBBC04' },
      { d: 'M12 9.5L6.5 13.8A7 7 0 0 1 7.05 4.55Z', fill: '#EA4335' },
      { d: 'M12 9.5L7.05 4.55A7 7 0 0 1 16.95 4.55Z', fill: '#4285F4' },
      { d: 'M12 6.9A2.6 2.6 0 1 1 12 12.1A2.6 2.6 0 1 1 12 6.9Z', fill: '#FFFFFF' },
    ],
  },
};

const CODE_CHANNEL: Record<string, WheelChannel> = {
  SHOPEE: 'shopee',
  TIKTOK: 'tiktok',
  FACEBOOK: 'facebook',
  ZALO: 'zalo',
  YOUTUBE: 'youtube',
  LAZADA: 'lazada',
  INSTAGRAM: 'instagram',
  X: 'x',
  GOOGLEMAPS: 'maps',
};

const SHOPS: Record<string, string> = {
  TUBUTREE: 'Tubu Tree',
  FUWA3E: 'Fuwa3e',
  FUWA3E_TQ: 'Fuwa3e',
  FUWA3E_HCM: 'Fuwa3e HCM',
  PINEBOO: 'Pineboo',
  SOKFARM: 'Sokfarm',
};

const OWN: Record<string, { channel: WheelOwnTask; name?: string; hint?: string; button: string }> = {
  DAILY_CHECKIN: { channel: 'checkin', name: 'Mỗi ngày', button: 'Điểm danh' },
  VIEW_PRODUCTS_3: { channel: 'view', name: 'Xem 3 món', hint: 'hoặc đọc 1 bài', button: 'Xem' },
  REFER_FRIEND: { channel: 'invite', name: 'Mời bạn mới', button: 'Mời' },
  FRIEND_FIRST_ORDER: { channel: 'invite', name: 'Bạn bè đặt đơn đầu', button: 'Mời' },
  ORDER_199K: { channel: 'order', button: 'Mua' },
};

export const wheelTaskCopy = {
  title: 'Nhiệm vụ',
  prizes: 'Giải thưởng',
  follow: 'Theo dõi',
  visit: 'Ghé xem',
  claim: 'Nhận lượt',
  /** Nút của kênh ngoài Zalo trên Mini App, thay cho "Theo dõi" và "Ghé xem": ở đó chỉ chép được link. */
  copyLink: 'Chép link',
  copyNote: 'Chép link, dán vào trình duyệt để theo dõi, rồi quay lại nhận lượt.',
  copyNoteMaps: 'Chép link, dán vào trình duyệt để ghé Google Maps, rồi quay lại nhận lượt.',
  followOn: (channel: string) => `Theo dõi ${channel}`,
  visitMaps: 'Ghé Google Maps',
  backMaps: 'Xem xong, bạn quay lại đây để nhận lượt nhé.',
  // Google cấm đổi quà lấy đánh giá: chữ nói lượt tính cho việc mở trang, không xin đánh giá hay số sao.
  mapsTitle: 'Tubu Tree trên Google Maps',
  mapsNote: 'Mở trang rồi quay lại đây là nhận được lượt, không phụ thuộc bạn có viết đánh giá hay chấm mấy sao.',
  mapsStore: 'Xem trang cửa hàng',
  mapsStoreCopy: 'Chép link trang cửa hàng',
  progress: (done: number, total: number) => `Đã làm ${done}/${total}`,
  more: (n: number) => `Xem thêm ${n} nhiệm vụ`,
  allDone: 'Bạn đã làm hết nhiệm vụ.',
  giftBadge: 'Quà vòng quay',
  dropGift: 'Bỏ quà',
  giftWithOrder: 'Quà giao cùng đơn hàng',
};

export const isMapsMission = (code: string): boolean => code.startsWith('FOLLOW_GOOGLEMAPS_');

/** "Follow Shopee Nhà Mộc" → "Nhà Mộc". Rút hết chữ thì giữ nguyên tên. */
function shorten(title: string, channel: string): string {
  let name = title.replace(/^(?:Follow|Subscribe|Quan tâm|Theo dõi)\s+/i, '').replace(/^Fanpage\s+/i, '');
  if (channel && `${name} `.toLowerCase().startsWith(`${channel.toLowerCase()} `)) name = name.slice(channel.length);
  return name.replace(/^\s*(?:OA|\(Twitter\))\s+/i, '').trim() || title;
}

export interface WheelTask {
  code: string;
  channel: WheelChannel | WheelOwnTask;
  name: string;
  /** Dòng phụ nói phải làm gì khi tên chỉ là tên kênh hay còn đường làm khác. */
  hint?: string;
  /** "+1": số lượt nhận được. */
  reward: string;
  kind: ReturnType<typeof missionNow>['kind'];
  button: string;
  /** Tên nút cho trình đọc màn hình: nói rõ kênh, vì trên màn kênh chỉ là logo. */
  aria: string;
  mission: WheelMission;
}

export function wheelTask(m: WheelMission, elapsedMs = 0): WheelTask {
  const now = missionNow(m, elapsedMs);
  const [, key = '', shop = ''] = /^FOLLOW_([A-Z0-9]+)_(.+)$/.exec(m.code) ?? [];
  const channel = CODE_CHANNEL[key];
  const own = OWN[m.code];
  const label = channel ? WHEEL_CHANNELS[channel].label : '';
  const maps = channel === 'maps';
  const step = /(\d+\/\d+)/.exec(m.sub)?.[1];
  const base = maps ? (SHOPS[shop] ?? label) : (own?.name ?? (channel && SHOPS[shop]) ?? shorten(m.title, label));
  const name = step ? `${base} · ${step}` : base;
  const go = maps ? wheelTaskCopy.visit : m.code.startsWith('FOLLOW_') ? wheelTaskCopy.follow : (own?.button ?? now.label);
  const button = now.kind === 'open' || now.kind === 'go' ? go : now.kind === 'claim' ? wheelTaskCopy.claim : now.label;
  const where = label ? `${name} trên ${label}` : name;
  return {
    code: m.code,
    channel: channel ?? own?.channel ?? 'other',
    name,
    hint: maps ? wheelTaskCopy.visitMaps : channel ? wheelTaskCopy.followOn(label) : own?.hint,
    reward: /^\+\d+/.exec(m.sub)?.[0] ?? '',
    kind: now.kind,
    button,
    // Tên đã mở đầu bằng chính động từ của nút thì không đọc lặp.
    aria: where.startsWith(`${button} `) ? where : `${button} ${where}`,
    mission: m,
  };
}

/** Mọi nhiệm vụ trong một danh sách, giữ thứ tự máy chủ. */
export function wheelTasks(groups: readonly WheelMissionGroup[], elapsedMs = 0): WheelTask[] {
  return groups.flatMap((g) => g.items.map((m) => wheelTask(m, elapsedMs)));
}

export function taskProgress(tasks: readonly WheelTask[]): { done: number; total: number; text: string } {
  const done = tasks.filter((t) => t.kind === 'done').length;
  return { done, total: tasks.length, text: wheelTaskCopy.progress(done, tasks.length) };
}

export const TASK_LIMIT = 5;
/** Dòng vừa làm xong còn đứng lại chừng này: đủ để thấy "Đã nhận" rồi co lại. */
export const TASK_LEAVE_MS = 900;
const COLLAPSE_MS = 300;

/** Việc xong thì ẩn; `leaving` còn giữ chỗ tới khi co xong, nên việc kế chỉ lên sau đó. `ready`: lượt đang chờ nhận, được chỗ trước để không khuất. */
export function taskWindow<T extends { key: string; done: boolean; ready?: boolean }>(rows: readonly T[], leaving: ReadonlySet<string>, expanded: boolean): { shown: T[]; more: number; allDone: boolean } {
  const open = rows.filter((r) => !r.done || leaving.has(r.key));
  const first = (r: T) => !!r.ready || leaving.has(r.key);
  const picked = new Set([...open.filter(first), ...open.filter((r) => !first(r))].slice(0, TASK_LIMIT));
  const shown = expanded ? open : open.filter((r) => picked.has(r));
  return { shown, more: open.length - shown.length, allDone: rows.length > 0 && open.length === 0 };
}

/** Co dòng về 0 để các dòng dưới trồi lên. */
export function collapseRow(el: unknown): void {
  const row = el as { animate?: (k: object[], o: object) => unknown; getBoundingClientRect(): { height: number }; style: { overflow: string } };
  if (!row.animate) return;
  row.style.overflow = 'hidden';
  row.animate([{ height: `${row.getBoundingClientRect().height}px`, opacity: 1 }, { height: '0px', opacity: 0 }], {
    delay: TASK_LEAVE_MS - COLLAPSE_MS,
    duration: COLLAPSE_MS,
    easing: 'ease-in',
    fill: 'forwards',
  });
}

export function questTask(q: Pick<EventQuest, 'platform' | 'title' | 'reward' | 'kind' | 'done' | 'max'>): Pick<WheelTask, 'channel' | 'name' | 'hint' | 'reward'> {
  const channel = CODE_CHANNEL[q.platform.toUpperCase()];
  const follows = channel && q.kind !== 'INVITE' && q.kind !== 'SHARE_WIN';
  const hint = !follows ? undefined : channel === 'maps' ? wheelTaskCopy.visitMaps : wheelTaskCopy.followOn(WHEEL_CHANNELS[channel].label);
  const own: WheelOwnTask = q.kind === 'INVITE' ? 'invite' : q.kind === 'SHARE_WIN' ? 'share' : 'other';
  const name = channel ? shorten(q.title, WHEEL_CHANNELS[channel].label) : q.title;
  // Tên cố định: tên dài của nhiệm vụ mời bạn bị cắt ở 360px thì mất đúng số bạn đã mời.
  return { channel: channel ?? own, name: q.kind === 'INVITE' ? `Mời bạn mới · ${q.done}/${q.max}` : name, hint, reward: `+${q.reward}` };
}

const MAPS_STORE_URL = 'https://maps.app.goo.gl/YvyHoDZ2NQi9TxuHA';

/** Trang cửa hàng trên Google Maps, đường lùi khi link của nhiệm vụ đòi đăng nhập Google. Máy chủ chỉ trả nhiệm vụ này cho khách đã mua hàng; đã nhận lượt hay chưa đều thấy như nhau. */
export function mapsStoreUrl(groups: readonly WheelMissionGroup[]): string | null {
  return groups.some((g) => g.items.some((m) => isMapsMission(m.code))) ? MAPS_STORE_URL : null;
}

export interface PrizeTile {
  label: string;
  type: WheelPrizeType;
  imageUrl: string | null;
  /** Có thì chạm mở trang món. */
  slug: string | null;
}

/** Lưới "Giải thưởng": chỉ thứ nhận được, nên bỏ ô chúc may mắn (ô đó vẫn nằm trên vòng). */
export function prizeTiles(st: Pick<WheelState, 'prizes' | 'milestones'>): PrizeTile[] {
  const tiles = new Map<string, PrizeTile>();
  for (const p of st.prizes) {
    if (p.type !== 'NONE' && !tiles.has(p.label)) tiles.set(p.label, { label: p.label, type: p.type, imageUrl: p.imageUrl ?? null, slug: p.slug ?? null });
  }
  // Rương chỉ phát mã giảm giá hoặc điểm (openChest ở máy chủ).
  for (const label of st.milestones.flatMap((m) => m.labels)) {
    if (!tiles.has(label)) tiles.set(label, { label, type: /Điểm Xanh$/.test(label) ? 'POINTS' : 'VOUCHER', imageUrl: null, slug: null });
  }
  return [...tiles.values()];
}
