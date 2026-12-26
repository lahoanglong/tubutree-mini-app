'use client';

import { useRef, useState } from 'react';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';

type Fields = Record<string, unknown>;
export interface HistoryChange {
  kind: 'event' | 'prize' | 'mission' | 'quest' | 'questSettings';
  id: string;
  label: string;
  before: Fields | null;
  after: Fields;
}
export interface HistoryItem {
  id: string;
  at: string;
  actorId: string;
  by: string | null;
  action: string;
  source: { id: string; title: string } | null;
  changes: HistoryChange[];
}
interface Page {
  items: HistoryItem[];
  nextCursor: string | null;
}

const ACTIONS: Record<string, string> = {
  EVENT_WHEEL_CREATE: 'Tạo sự kiện',
  EVENT_WHEEL_SEED: 'Tạo mẫu Giáng Sinh 2026',
  EVENT_WHEEL_PRESET: 'Tạo bộ Giáng sinh Xanh 2026',
  EVENT_WHEEL_CLONE: 'Nhân bản sự kiện',
  EVENT_WHEEL_UPDATE: 'Sửa sự kiện',
  EVENT_WHEEL_PRIZE_SAVE: 'Lưu giải',
  EVENT_WHEEL_MISSION_SAVE: 'Lưu nhiệm vụ',
  EVENT_WHEEL_RATES: 'Đổi tỉ lệ trúng',
  EVENT_WHEEL_MISSIONS_ACTIVE: 'Bật tắt nhiệm vụ',
  EVENT_QUESTS_SETTINGS: 'Sửa cài đặt lượt quay thêm',
  EVENT_QUESTS_SAVE: 'Lưu nhiệm vụ lượt quay thêm',
  EVENT_QUESTS_PRESET: 'Tạo bộ nhiệm vụ lượt quay thêm',
  EVENT_QUESTS_COPY: 'Chép nhiệm vụ lượt quay thêm',
};

const FIELDS: Record<string, string> = {
  ratePct: 'Tỉ lệ trúng',
  weight: 'Trọng số',
  tierWeights: 'Trọng số theo hạng',
  totalQuota: 'Số suất',
  pointsAmount: 'Số Điểm Xanh',
  sku: 'Quà',
  couponCode: 'Mã giảm giá mẫu',
  type: 'Loại',
  label: 'Tên giải',
  shortLabel: 'Nhãn ngắn',
  isMilestoneReward: 'Nằm trong rương',
  milestoneAt: 'Mốc rương',
  isActive: 'Trạng thái',
  sortOrder: 'Thứ tự',
  title: 'Tên',
  slug: 'Đường dẫn',
  themeKey: 'Mùa',
  bannerImage: 'Ảnh banner',
  startsAt: 'Bắt đầu',
  endsAt: 'Kết thúc',
  freeshipThresholdVnd: 'Miễn phí giao từ',
  giftClaimExpireDays: 'Giữ quà trong túi (ngày)',
  maxPhysicalGiftsPerUser: 'Quà hiện vật tối đa / SĐT',
  'config.color': 'Màu nền',
  'config.rules': 'Thể lệ',
  'config.milestones': 'Mốc rương',
  'config.pointsTotalCap': 'Trần tổng Điểm Xanh',
  'config.pointsPerUserCap': 'Trần Điểm Xanh mỗi khách',
  'config.dailyPacing': 'Chia quà theo ngày',
  'config.requireZalo': 'Chỉ tài khoản Zalo được quay',
  'config.tiers': 'Khách thân thiết',
  url: 'Link',
  targetCount: 'Cần làm (lần)',
  ticketsReward: 'Số lượt thưởng',
  maxCompletions: 'Nhận tối đa (lần)',
  kind: 'Loại',
  platform: 'Kênh',
  period: 'Kỳ',
  maxPerPeriod: 'Nhận tối đa mỗi kỳ',
  dailyBonusCap: 'Trần lượt thêm mỗi ngày',
  unverifiedDailyCap: 'Trong đó chưa xác minh tối đa',
  quizEnabled: 'Đố vui',
  quizPerDay: 'Số câu mỗi ngày',
  quizPassScore: 'Số câu đúng để nhận',
  quizTickets: 'Lượt thưởng đố vui',
  gameEnabled: 'Phân loại rác',
  gameSeconds: 'Thời gian một ván (giây)',
  gamePassScore: 'Điểm đạt',
  gameTickets: 'Lượt thưởng trò chơi',
};
/** Mã nội bộ: quà và mã giảm giá đã hiện bằng SKU và mã. */
const HIDDEN = new Set(['variationId', 'productId', 'couponId']);
const ORDER = Object.keys(FIELDS);
const rank = (k: string) => (ORDER.includes(k) ? ORDER.indexOf(k) : ORDER.length);

const WORDS: Record<string, string> = {
  PHYSICAL_GIFT: 'Quà hiện vật',
  VOUCHER: 'Mã giảm giá',
  POINTS: 'Điểm Xanh',
  EXTRA_SPIN: 'Thêm lượt quay',
  NONE: 'Chúc may mắn',
  christmas: 'Giáng Sinh',
  tet: 'Tết',
  womens_day: '8/3, 20/10',
  custom: 'Khác',
  ONCE: 'một lần cả mùa',
  DAILY: 'mỗi ngày',
  ZALO_OA: 'Zalo OA',
  SOCIAL: 'Mở kênh',
  SHARE_WIN: 'Chia sẻ thẻ trúng',
  INVITE: 'Mời bạn',
};
const WORD_FIELDS = new Set(['type', 'themeKey', 'period', 'kind']);
const DATE_FIELDS = new Set(['startsAt', 'endsAt']);
const nf = (n: number) => new Intl.NumberFormat('vi-VN').format(n);
const time = (iso: string) => new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });

function show(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return key === 'totalQuota' ? 'không giới hạn' : key === 'tierWeights' ? 'dùng chung' : 'trống';
  if (typeof v === 'boolean') return key === 'isActive' || key.endsWith('Enabled') ? (v ? 'bật' : 'tắt') : v ? 'có' : 'không';
  if (typeof v === 'number') return key === 'ratePct' ? `${nf(v)}%` : key === 'freeshipThresholdVnd' ? `${nf(v)}đ` : nf(v);
  if (DATE_FIELDS.has(key)) return time(String(v));
  if (WORD_FIELDS.has(key)) return WORDS[String(v)] ?? String(v);
  if (Array.isArray(v)) return v.length ? v.join(key === 'config.rules' ? ' | ' : ', ') : 'trống';
  if (key === 'tierWeights') {
    const t = v as { new: number; buyer: number; loyal: number };
    return `Mới ${nf(t.new)} / Đã mua ${nf(t.buyer)} / Thân thiết ${nf(t.loyal)}`;
  }
  if (key === 'config.tiers') {
    const t = v as { loyalOrders: number; loyalWindowDays: number; loyalSpendVnd: number };
    return `${nf(t.loyalOrders)} đơn trong ${nf(t.loyalWindowDays)} ngày, hoặc từ ${nf(t.loyalSpendVnd)}đ`;
  }
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** Một lần tạo sự kiện chỉ tóm tắt số giải, số nhiệm vụ; còn lại mỗi trường đổi là một dòng "cũ → mới". */
export function historyLines(item: HistoryItem): { key: string; head: string; lines: string[] }[] {
  if (item.changes.some((c) => c.kind === 'event' && c.before === null)) {
    const n = (kind: HistoryChange['kind']) => item.changes.filter((c) => c.kind === kind).length;
    return [{ key: 'new', head: '', lines: [`${n('prize')} giải, ${n('mission')} nhiệm vụ`] }];
  }
  // Sổ chỉ ghi giải được lưu; % của các giải còn lại lệch theo nên phải nói, kẻo người tra tưởng chúng giữ nguyên.
  const shifts = item.action === 'EVENT_WHEEL_PRIZE_SAVE' && item.changes.some((c) => (c.after.ratePct ?? 0) !== (c.before?.ratePct ?? 0));
  const groups = item.changes.map((c) => {
    const keys = Object.keys(c.after).filter((k) => !HIDDEN.has(k)).sort((a, b) => rank(a) - rank(b));
    const name = (k: string) => FIELDS[k] ?? k;
    const { before } = c;
    return {
      key: `${c.kind}:${c.id}`,
      head: c.kind === 'event' || c.kind === 'questSettings' ? '' : `${c.label}${before ? '' : ' (mới)'}`,
      lines: before
        ? keys.map((k) => `${name(k)}: ${show(k, before[k])} → ${show(k, c.after[k])}`)
        : [keys.filter((k) => c.after[k] !== null && !['label', 'title', 'sortOrder', 'isMilestoneReward'].includes(k)).map((k) => `${name(k)}: ${show(k, c.after[k])}`).join(', ')],
    };
  });
  return shifts ? [...groups, { key: 'shift', head: '', lines: ['Tỉ lệ các giải khác đổi theo.'] }] : groups;
}

/** Ai đổi gì, lúc nào, của một sự kiện quay quà. Chỉ tải khi mở. */
export function WheelHistory({ eventId }: { eventId: string }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState('');
  const loading = useRef(false);

  const load = async (cursor: string | null) => {
    if (loading.current) return;
    loading.current = true;
    setError('');
    try {
      const page = await coreHttp.get<Page>(`/admin/event-wheel/events/${eventId}/history${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
      setItems((old) => [...(cursor ? (old ?? []) : []), ...page.items]);
      setNext(page.nextCursor);
    } catch (e) {
      setError(actionErrorText(e));
    } finally {
      loading.current = false;
    }
  };

  return (
    <details className="rounded-xl border border-stone-200 bg-white p-3" data-testid="wheel-history" onToggle={(e) => e.currentTarget.open && !items && void load(null)}>
      <summary className="flex min-h-[44px] items-center text-sm font-semibold">Lịch sử thay đổi</summary>
      {!items && !error && <p role="status" className="text-sm text-stone-600">Đang tải…</p>}
      {items?.length === 0 && <p className="text-sm text-stone-600">Chưa có thay đổi nào được ghi.</p>}
      <ol className="divide-y divide-stone-200">
        {items?.map((it) => (
          <li key={it.id} className="py-2 text-sm">
            <p className="font-semibold">{`${ACTIONS[it.action] ?? it.action}${it.source ? ` từ “${it.source.title}”` : ''}`}</p>
            <p className="text-xs text-stone-600">{`${it.by ?? (it.actorId === 'create-event.cli' ? 'Lệnh tạo trên máy chủ' : `Không rõ tên (${it.actorId})`)} · ${time(it.at)}`}</p>
            {historyLines(it).map((g) => (
              <div key={g.key} className="mt-1 break-words">
                {g.head && <p>{g.head}</p>}
                {g.lines.map((l) => (
                  <p key={l} className={g.head ? 'pl-3 text-stone-700' : 'text-stone-700'}>{l}</p>
                ))}
              </div>
            ))}
          </li>
        ))}
      </ol>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {(error || next) && (
        <button type="button" className="min-h-[44px] rounded-lg border border-stone-300 bg-white px-4 text-sm font-semibold" onClick={() => void load(items ? next : null)}>
          {error ? 'Tải lại' : 'Xem thêm'}
        </button>
      )}
    </details>
  );
}
