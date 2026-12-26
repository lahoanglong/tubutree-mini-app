'use client';

import QRCode from 'qrcode';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { PUBLIC_WEB_ORIGIN } from '@tubutree/app-core/commerce/share-poster-link';
import { qrInviteLink, wheelInviteLinks } from './invite-links';
import { WheelHistory } from './wheel-history';

const BASE = '/admin/event-wheel';
/**
 * Nhiệm vụ mời bạn tính theo đơn đầu (máy chủ đếm theo thưởng Điểm Xanh đơn đầu, đã chặn tự mời và có trần tháng). Không nằm trong bộ mặc định của
 * mùa mới (chủ chốt 16/12) nên Admin thêm bằng một chạm; sửa số lượt, trần hay tắt ở dòng nhiệm vụ như mọi nhiệm vụ khác.
 */
const FRIEND_FIRST_ORDER = {
  code: 'FRIEND_FIRST_ORDER',
  title: 'Bạn bè đặt đơn đầu',
  url: null,
  targetCount: 1,
  ticketsReward: 2,
  maxCompletions: 5,
  sortOrder: 185,
  isActive: true,
} as const;
const THEMES = [
  ['christmas', 'Giáng Sinh'],
  ['tet', 'Tết'],
  ['womens_day', '8/3, 20/10'],
  ['custom', 'Khác'],
] as const;
const TYPES = [
  ['PHYSICAL_GIFT', 'Quà hiện vật'],
  ['VOUCHER', 'Mã giảm giá'],
  ['POINTS', 'Điểm Xanh'],
  ['EXTRA_SPIN', 'Thêm lượt quay'],
  ['NONE', 'Chúc may mắn'],
] as const;

interface EventRow {
  id: string;
  slug: string;
  title: string;
  themeKey: string;
  bannerImage: string | null;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  freeshipThresholdVnd: number;
  giftClaimExpireDays: number;
  maxPhysicalGiftsPerUser: number;
  configJson: {
    color?: string | null;
    rules?: string[];
    milestones?: number[];
    pointsTotalCap?: number | null;
    pointsPerUserCap?: number | null;
    dailyPacing?: boolean;
    requireZalo?: boolean;
    tiers?: { loyalOrders: number; loyalWindowDays: number; loyalSpendVnd: number };
  };
}
interface TierWeights {
  new: number;
  buyer: number;
  loyal: number;
}
interface GiftProducts {
  sellableCount: number;
  items: { variationId: string; productId: string; sku: string; name: string; stock: number; thumbnail: string | null }[];
}
interface PrizeRow {
  id: string;
  label: string;
  shortLabel?: string | null;
  type: string;
  sku: string | null;
  productId?: string | null;
  tierWeights?: TierWeights | null;
  stock: number | null;
  couponCode: string | null;
  pointsAmount: number | null;
  weight: number;
  totalQuota: number | null;
  claimedCount: number;
  isMilestoneReward: boolean;
  milestoneAt: number | null;
  sortOrder: number;
  isActive: boolean;
}
interface MissionRow {
  code: string;
  title: string;
  url: string | null;
  targetCount: number;
  ticketsReward: number;
  maxCompletions: number;
  sortOrder: number;
  isActive: boolean;
}
interface PointsBudget {
  totalCap: number | null;
  perUserCap: number | null;
  usedTotal: number;
  remainingTotal: number | null;
  topUserUsed: number;
}
interface Detail extends EventRow {
  budget?: PointsBudget;
  prizes: PrizeRow[];
  missions: MissionRow[];
}
interface Stats {
  spins: number;
  players: number;
  gifts: Record<string, number>;
  giftOrders: number;
  giftOrdersOverThreshold: number;
  attachRate: number | null;
  giftStock?: { variationId: string; label: string; sku: string | null; stock: number; sellable: boolean; held: number; open: number | null; missing: number }[];
  bySource?: { source: string; campaign: string; spins: number; players: number; claims: number; orders: number }[];
}

const nf = (n: number) => new Intl.NumberFormat('vi-VN').format(n);
const input = 'min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 text-sm';
const btn = 'min-h-[44px] rounded-lg bg-forest-700 px-4 text-sm font-semibold text-white disabled:opacity-50';
const btn2 = 'min-h-[44px] rounded-lg border border-stone-300 bg-white px-4 text-sm font-semibold disabled:opacity-50';
const card = 'rounded-xl border border-stone-200 bg-white p-3';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-xs font-semibold text-stone-600">
      {label}
      <span className="mt-1 block font-normal text-stone-900">{children}</span>
    </label>
  );
}

function GiftPicker({ defaultSku }: { defaultSku: string }) {
  const [sku, setSku] = useState(defaultSku);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<GiftProducts['items']>([]);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState('');
  const seq = useRef(0);

  useEffect(() => {
    const text = q.trim();
    const mine = ++seq.current;
    if (text.length < 2) {
      setItems([]);
      return;
    }
    const t = setTimeout(() => {
      coreHttp
        .get<GiftProducts>(`${BASE}/gift-products?q=${encodeURIComponent(text)}`)
        .then((r) => mine === seq.current && setItems(r.items))
        .catch((e: unknown) => mine === seq.current && setStatus(actionErrorText(e)));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const sync = async () => {
    if (syncing) return;
    setSyncing(true);
    setStatus('');
    try {
      const before = (await coreHttp.get<GiftProducts>(`${BASE}/gift-products?q=`)).sellableCount;
      const out = await coreHttp.post<{ synced: number }>('/admin/pancake/sync');
      const after = (await coreHttp.get<GiftProducts>(`${BASE}/gift-products?q=`)).sellableCount;
      setStatus(`Đã đồng bộ ${out.synced} món từ Pancake, thêm ${after - before} món đang bán.`);
    } catch (e) {
      setStatus(actionErrorText(e));
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-2 md:col-span-2">
      <input type="hidden" name="sku" value={sku} />
      <Field label={`Quà hiện vật${sku ? `, đang chọn: ${sku}` : ', chưa chọn'}`}>
        <input aria-label="Tìm quà theo tên hoặc SKU" placeholder="Gõ tên hoặc SKU (từ 2 ký tự)" value={q} onChange={(e) => setQ(e.target.value)} className={input} />
      </Field>
      {items.length > 0 && (
        <ul className="max-h-56 space-y-1 overflow-y-auto">
          {items.map((it) => (
            <li key={it.variationId}>
              <button
                type="button"
                className={`${btn2} w-full text-left`}
                onClick={() => {
                  setSku(it.sku);
                  setQ('');
                  setItems([]);
                }}
              >
                {`${it.name} · ${it.sku} · còn ${it.stock}`}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={btn2} disabled={syncing} onClick={() => void sync()}>
        Đồng bộ từ Pancake
      </button>
      {status && <p role="status" className="text-sm">{status}</p>}
    </div>
  );
}

function QrInvite() {
  const [place, setPlace] = useState('');
  const [made, setMade] = useState<{ place: string; url: string; png: string } | null>(null);
  const [err, setErr] = useState('');
  const make = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    // Mã in ra không thu hồi được: luôn mở trang quay web tubutree.com (Mini App chưa phát hành), dù bàn quản trị mở ở tên miền nào.
    const link = qrInviteLink(place, { web: PUBLIC_WEB_ORIGIN });
    if (!link) {
      setErr('Nhập tên nơi đặt mã, chỉ dùng chữ và số.');
      return;
    }
    try {
      setMade({ place: link.place, url: link.url, png: await QRCode.toDataURL(link.url, { width: 512, margin: 2 }) });
    } catch (x) {
      setErr(actionErrorText(x));
    }
  };
  return (
    <form className="mt-3 space-y-2 border-t border-stone-200 pt-3" onSubmit={(e) => void make(e)}>
      <h3 className="text-sm font-semibold">Quét để quay (mã QR in ra)</h3>
      <Field label="Nơi đặt mã (vd cua-hang-q1)">
        <input name="qrPlace" maxLength={40} value={place} onChange={(e) => setPlace(e.target.value)} className={input} />
      </Field>
      <button className={btn2}>Tạo mã QR</button>
      {err && <p role="status" className="text-sm text-red-700">{err}</p>}
      {made && (
        <div className="space-y-2">
          <img src={made.png} alt={`Mã QR quay quà tại ${made.place}`} width={256} height={256} loading="eager" className="h-64 w-64" />
          <a href={made.png} download={`quay-qua-qr-${made.place}.png`} className="block text-sm font-semibold text-forest-700 underline">Tải ảnh QR</a>
          <code className="block break-all text-sm">{made.url}</code>
        </div>
      )}
    </form>
  );
}

function PrizeForm({ p, busy, save }: { p: PrizeRow | null; busy: boolean; save: (f: FormData, tierWeights: TierWeights | null) => void }) {
  const [type, setType] = useState(p?.type ?? 'POINTS');
  const [tierErr, setTierErr] = useState(false);
  return (
    <form
      className="space-y-3 pb-3"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const raw = [num(f, 'tierNew'), num(f, 'tierBuyer'), num(f, 'tierLoyal')];
        const filled = raw.filter((v) => v !== undefined).length;
        if (filled !== 0 && filled !== 3) {
          setTierErr(true);
          return;
        }
        setTierErr(false);
        save(f, filled === 0 ? null : { new: raw[0]!, buyer: raw[1]!, loyal: raw[2]! });
      }}
    >
      <Field label="Tên hiện trên vòng quay"><input name="label" maxLength={120} required defaultValue={p?.label ?? ''} className={input} /></Field>
      {/* Không đặt maxLength: luật độ dài do pattern ở đây và @Matches ở DTO giữ (khai miễn trong input-limits.table.ts). */}
      <Field label="Nhãn ngắn trên ô (tối đa 2 dòng, mỗi dòng ≤12 ký tự, ngăn dòng bằng /; trống = tự rút gọn từ tên)">
        <input name="shortLabel" pattern="[^\/]{1,12}(\/[^\/]{1,12})?" title="Tối đa 2 dòng, mỗi dòng không quá 12 ký tự, ngăn dòng bằng dấu /" placeholder="vd Pineboo/2,1L" defaultValue={p?.shortLabel ?? ''} className={input} />
      </Field>
      <Field label="Loại">
        <select name="type" value={type} onChange={(e) => setType(e.target.value)} className={input}>
          {TYPES.map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
      </Field>
      <div className="grid gap-3 md:grid-cols-2">
        {type === 'PHYSICAL_GIFT' && <GiftPicker defaultSku={p?.sku ?? ''} />}
        <Field label="Mã giảm giá mẫu (voucher)"><input name="couponCode" maxLength={120} defaultValue={p?.couponCode ?? ''} className={input} /></Field>
        <Field label="Số Điểm Xanh"><input name="pointsAmount" type="number" min={1} defaultValue={p?.pointsAmount ?? ''} className={input} /></Field>
        <Field label="Trọng số"><input name="weight" type="number" min={0} required defaultValue={p?.weight ?? 1} className={input} /></Field>
        <Field label="Số suất (trống = không giới hạn)"><input name="totalQuota" type="number" min={0} defaultValue={p?.totalQuota ?? ''} className={input} /></Field>
        <Field label="Nằm trong rương mốc (trống = trên vòng quay)"><input name="milestoneAt" type="number" min={1} defaultValue={p?.milestoneAt ?? ''} className={input} /></Field>
        <Field label="Thứ tự"><input name="sortOrder" type="number" min={0} defaultValue={p?.sortOrder ?? 0} className={input} /></Field>
      </div>
      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-stone-600">Trọng số theo hạng: Mới / Đã mua / Thân thiết</legend>
        <div className="grid grid-cols-3 gap-2">
          <input name="tierNew" aria-label="Trọng số hạng Mới" type="number" min={0} step={1} defaultValue={p?.tierWeights?.new ?? ''} className={input} />
          <input name="tierBuyer" aria-label="Trọng số hạng Đã mua" type="number" min={0} step={1} defaultValue={p?.tierWeights?.buyer ?? ''} className={input} />
          <input name="tierLoyal" aria-label="Trọng số hạng Thân thiết" type="number" min={0} step={1} defaultValue={p?.tierWeights?.loyal ?? ''} className={input} />
        </div>
        <p className="text-xs text-stone-600">Để trống: mọi hạng dùng Trọng số chung.</p>
        {tierErr && <p role="alert" className="text-sm font-semibold text-red-700">Điền đủ 3 hạng hoặc để trống cả 3.</p>}
      </fieldset>
      <label className="flex min-h-[44px] items-center gap-2 text-sm">
        <input name="isActive" type="checkbox" defaultChecked={p?.isActive ?? true} className="h-5 w-5" /> Đang dùng
      </label>
      <button className={btn} disabled={busy}>Lưu giải</button>
    </form>
  );
}

const toLocal = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const num = (f: FormData, k: string) => (str(f, k) === '' ? undefined : Number(str(f, k)));
const iso = (f: FormData, k: string) => (str(f, k) ? new Date(str(f, k)).toISOString() : undefined);

export function EventWheelDesk() {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);

  const open = useCallback(async (id: string) => {
    const [d, s] = await Promise.all([coreHttp.get<Detail>(`${BASE}/events/${id}`), coreHttp.get<Stats>(`${BASE}/events/${id}/stats`)]);
    setDetail(d);
    setStats(s);
    setRev((n) => n + 1);
  }, []);
  const reload = useCallback(async () => setEvents(await coreHttp.get<EventRow[]>(`${BASE}/events`)), []);
  useEffect(() => {
    reload().catch((e: unknown) => setMessage(actionErrorText(e)));
  }, [reload]);

  const run = async (work: () => Promise<string | void>, ok = 'Đã lưu.') => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const id = await work();
      await reload();
      const target = id || detail?.id;
      if (target) await open(target);
      setMessage(ok);
    } catch (e) {
      setMessage(actionErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = (fn: (f: FormData) => Promise<string | void>) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void run(() => fn(f));
  };

  const themeSelect = (value?: string) => (
    <select name="themeKey" defaultValue={value ?? 'christmas'} className={input}>
      {THEMES.map(([k, l]) => (
        <option key={k} value={k}>{l}</option>
      ))}
    </select>
  );

  if (!events) return <p role="status" className="text-sm text-stone-600">{message || 'Đang tải…'}</p>;
  return (
    <div className="space-y-4">
      {message && <p role="status" className="rounded-lg bg-stone-100 p-3 text-sm">{message}</p>}
      <div className="flex flex-wrap gap-2">
        <select aria-label="Chọn sự kiện" className={input} value={detail?.id ?? ''} onChange={(e) => (e.target.value ? void run(async () => e.target.value, '') : setDetail(null))}>
          <option value="">Chọn sự kiện…</option>
          {events.map((ev) => (
            <option key={ev.id} value={ev.id}>
              {ev.title} ({ev.isActive ? 'đang bật' : 'đang tắt'})
            </option>
          ))}
        </select>
        <button type="button" className={btn} disabled={busy} onClick={() => void run(async () => (await coreHttp.post<EventRow>(`${BASE}/seed-christmas`)).id, 'Đã có mẫu Giáng Sinh 2026. Sự kiện đang tắt, bạn xem lại rồi bật.')}>
          Tạo nhanh mẫu Giáng Sinh 2026
        </button>
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => {
            let note = '';
            void run(async () => {
              const out = await coreHttp.post<{ event: { id: string }; created: boolean; warnings: string[] }>(`${BASE}/presets/xmas-2026`);
              note = [out.created ? 'Đã tạo bộ Giáng sinh Xanh 2026. Sự kiện đang tắt, bạn xem lại rồi bật.' : 'Bộ Giáng sinh Xanh 2026 đã có, mở bản đã có.', ...out.warnings].join(' ');
              return out.event.id;
            }, '').then(() => note && setMessage(note));
          }}
        >
          Tạo bộ Giáng sinh Xanh 2026 (chủ duyệt 20/12)
        </button>
      </div>

      <details className={card}>
        <summary className="flex min-h-[44px] items-center text-sm font-semibold">Tạo sự kiện trống</summary>
        <form className="space-y-3 pt-2" onSubmit={submit(async (f) => (await coreHttp.post<EventRow>(`${BASE}/events`, { slug: str(f, 'slug'), title: str(f, 'title'), themeKey: str(f, 'themeKey'), startsAt: iso(f, 'startsAt'), endsAt: iso(f, 'endsAt') })).id)}>
          <Field label="Tên sự kiện"><input name="title" maxLength={160} required className={input} /></Field>
          <Field label="Đường dẫn (vd tet-2027)"><input name="slug" maxLength={120} required className={input} /></Field>
          <Field label="Mùa">{themeSelect()}</Field>
          <Field label="Bắt đầu"><input name="startsAt" type="datetime-local" required className={input} /></Field>
          <Field label="Kết thúc"><input name="endsAt" type="datetime-local" required className={input} /></Field>
          <button className={btn} disabled={busy}>Tạo</button>
        </form>
      </details>

      {detail && (
        <div key={rev} className="space-y-4">
          {stats && (
            <dl className={`${card} grid grid-cols-2 gap-2 text-sm md:grid-cols-4`}>
              {[
                ['Lượt quay', stats.spins],
                ['Người tham gia', stats.players],
                ['Quà hiện vật đã trúng', Object.values(stats.gifts).reduce((a, b) => a + b, 0)],
                ['Đơn quà đạt mức miễn phí giao', stats.attachRate === null ? 'Chưa có đơn' : `${Math.round(stats.attachRate * 100)}% (${stats.giftOrdersOverThreshold}/${stats.giftOrders})`],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-stone-600">{k}</dt>
                  <dd className="font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {stats?.giftStock && stats.giftStock.length > 0 && (
            <div className={`${card} overflow-x-auto`}>
              <h2 className="text-sm font-semibold">Tồn kho quà hiện vật</h2>
              <p className="text-xs text-stone-600">Đã trúng chưa giao tính cả sự kiện khác dùng chung món.</p>
              <table data-testid="wheel-gift-stock" className="mt-2 w-full text-left text-sm">
                <thead className="text-xs text-stone-600">
                  <tr>
                    <th className="py-1 pr-2">Quà</th>
                    <th className="py-1 pr-2">Tồn</th>
                    <th className="py-1 pr-2">Đã trúng chưa giao</th>
                    <th className="py-1">Suất còn lại</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.giftStock.map((r) => (
                    <tr key={r.variationId} className={`border-t border-stone-200 align-top ${r.missing > 0 ? 'bg-red-50' : ''}`}>
                      <td className="py-1 pr-2" title={r.sku ?? undefined}>
                        {r.label}
                        {r.missing > 0 && (
                          <span className="block font-semibold text-red-700">{`${r.sellable ? '' : 'Món đang ngừng bán. '}Thiếu ${nf(r.missing)} quà cho khách đã trúng`}</span>
                        )}
                      </td>
                      <td className="py-1 pr-2 tabular-nums">{nf(r.stock)}</td>
                      <td className="py-1 pr-2 tabular-nums">{nf(r.held)}</td>
                      <td className="py-1 tabular-nums">{r.open === null ? 'Không giới hạn' : nf(r.open)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {stats?.bySource && stats.bySource.length > 0 && (
            <div className={`${card} overflow-x-auto`}>
              <h2 className="text-sm font-semibold">Theo nguồn mời</h2>
              <table data-testid="wheel-by-source" className="mt-2 w-full text-left text-sm">
                <thead className="text-xs text-stone-600">
                  <tr>
                    <th className="py-1 pr-2">Nguồn</th>
                    <th className="py-1 pr-2">Chiến dịch</th>
                    <th className="py-1 pr-2">Lượt quay</th>
                    <th className="py-1 pr-2">Người chơi</th>
                    <th className="py-1 pr-2">Quà vào giỏ</th>
                    <th className="py-1">Đơn có quà</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.bySource.map((r) => (
                    <tr key={`${r.source}|${r.campaign}`} className="border-t border-stone-200">
                      <td className="py-1 pr-2">{r.source}</td>
                      <td className="py-1 pr-2">{r.campaign || '—'}</td>
                      <td className="py-1 pr-2 tabular-nums">{nf(r.spins)}</td>
                      <td className="py-1 pr-2 tabular-nums">{nf(r.players)}</td>
                      <td className="py-1 pr-2 tabular-nums">{nf(r.claims)}</td>
                      <td className="py-1 tabular-nums">{nf(r.orders)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <details className={card}>
            <summary className="flex min-h-[44px] items-center text-sm font-semibold">Link mời theo kênh</summary>
            <ul className="space-y-2 pt-2 text-sm">
              {wheelInviteLinks({ web: PUBLIC_WEB_ORIGIN }).map((l) => (
                <li key={l.src}>
                  <span className="block text-xs text-stone-600">{l.label}</span>
                  <code className="block break-all">{l.url}</code>
                </li>
              ))}
            </ul>
            <QrInvite />
          </details>

          <form
            className={`${card} space-y-3`}
            onSubmit={submit(async (f) => {
              await coreHttp.patch(`${BASE}/events/${detail.id}`, {
                title: str(f, 'title'),
                slug: str(f, 'slug'),
                themeKey: str(f, 'themeKey'),
                bannerImage: str(f, 'bannerImage') || null,
                startsAt: iso(f, 'startsAt'),
                endsAt: iso(f, 'endsAt'),
                isActive: f.get('isActive') === 'on',
                freeshipThresholdVnd: num(f, 'freeshipThresholdVnd'),
                giftClaimExpireDays: num(f, 'giftClaimExpireDays'),
                maxPhysicalGiftsPerUser: num(f, 'maxPhysicalGiftsPerUser'),
                config: {
                  color: str(f, 'color') || null,
                  milestones: str(f, 'milestones').split(/[^0-9]+/).filter(Boolean).map(Number),
                  rules: str(f, 'rules').split('\n').map((r) => r.trim()).filter(Boolean),
                  dailyPacing: f.get('dailyPacing') === 'on',
                  requireZalo: f.get('requireZalo') === 'on',
                  tiers: {
                    loyalOrders: num(f, 'loyalOrders') ?? 3,
                    loyalWindowDays: num(f, 'loyalWindowDays') ?? 180,
                    loyalSpendVnd: num(f, 'loyalSpendVnd') ?? 1_000_000,
                  },
                  ...((num(f, 'pointsTotalCap') ?? 0) > 0 ? { pointsTotalCap: num(f, 'pointsTotalCap') } : {}),
                  ...((num(f, 'pointsPerUserCap') ?? 0) > 0 ? { pointsPerUserCap: num(f, 'pointsPerUserCap') } : {}),
                },
              });
            })}
          >
            <h2 className="text-sm font-semibold">Thông tin sự kiện</h2>
            <Field label="Tên sự kiện"><input name="title" maxLength={160} required defaultValue={detail.title} className={input} /></Field>
            <Field label={`Đường dẫn: /su-kien/${detail.slug}`}><input name="slug" maxLength={120} required defaultValue={detail.slug} className={input} /></Field>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Mùa">{themeSelect(detail.themeKey)}</Field>
              <Field label="Màu nền riêng, #rrggbb (để trống = theo mùa)"><input name="color" maxLength={7} defaultValue={detail.configJson.color ?? ''} className={input} /></Field>
              <Field label="Bắt đầu"><input name="startsAt" type="datetime-local" required defaultValue={toLocal(detail.startsAt)} className={input} /></Field>
              <Field label="Kết thúc"><input name="endsAt" type="datetime-local" required defaultValue={toLocal(detail.endsAt)} className={input} /></Field>
              <Field label="Miễn phí giao từ (đồng)"><input name="freeshipThresholdVnd" type="number" min={0} defaultValue={detail.freeshipThresholdVnd} className={input} /></Field>
              <Field label="Giữ quà trong túi (ngày)"><input name="giftClaimExpireDays" type="number" min={1} defaultValue={detail.giftClaimExpireDays} className={input} /></Field>
              <Field label="Quà hiện vật tối đa / SĐT"><input name="maxPhysicalGiftsPerUser" type="number" min={0} defaultValue={detail.maxPhysicalGiftsPerUser} className={input} /></Field>
              <Field label="Trần tổng Điểm Xanh của sự kiện (bắt buộc để bật; để trống = giữ trần đang lưu)"><input name="pointsTotalCap" type="number" min={1} defaultValue={detail.configJson.pointsTotalCap ?? ''} className={input} /></Field>
              <Field label="Trần Điểm Xanh mỗi khách (bắt buộc để bật; để trống = giữ trần đang lưu)"><input name="pointsPerUserCap" type="number" min={1} defaultValue={detail.configJson.pointsPerUserCap ?? ''} className={input} /></Field>
              <Field label="Mốc rương (số lượt)"><input name="milestones" defaultValue={(detail.configJson.milestones ?? [3, 5]).join(', ')} className={input} /></Field>
            </div>
            <p className="text-sm" data-testid="points-budget">
              {detail.budget?.totalCap == null || detail.budget.perUserCap == null
                ? 'Chưa đặt trần Điểm Xanh: chưa bật được sự kiện.'
                : `Điểm Xanh đã phát ${nf(detail.budget.usedTotal)} / ${nf(detail.budget.totalCap)}, còn ${nf(detail.budget.remainingTotal ?? 0)}. Khách nhận nhiều nhất ${nf(detail.budget.topUserUsed)} / ${nf(detail.budget.perUserCap)}. Chạm trần thì ô điểm tự bị bỏ khỏi vòng.`}
            </p>
            {(() => {
              const cap = detail.configJson.pointsPerUserCap;
              if (!cap) return null;
              const points = detail.prizes.filter((p) => p.type === 'POINTS' && p.isActive);
              const chests = points.filter((p) => p.isMilestoneReward).reduce((n, p) => n + (p.pointsAmount ?? 0), 0);
              const wheelMax = Math.max(0, ...points.filter((p) => !p.isMilestoneReward).map((p) => p.pointsAmount ?? 0));
              return chests + wheelMax > cap ? (
                <p className="text-sm font-semibold text-red-700" data-testid="points-budget-warning">
                  Trần mỗi khách ({nf(cap)}) thấp hơn các rương cộng giải điểm lớn nhất ({nf(chests + wheelMax)}): khách quay đủ lượt có thể không mở được rương. Nâng trần hoặc hạ điểm rương.
                </p>
              ) : null;
            })()}
            <Field label="Ảnh banner (https)"><input name="bannerImage" maxLength={500} defaultValue={detail.bannerImage ?? ''} className={input} /></Field>
            <Field label="Thể lệ (mỗi dòng một ý)"><textarea name="rules" rows={5} defaultValue={(detail.configJson.rules ?? []).join('\n')} className={`${input} py-2`} /></Field>
            <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold">
              <input name="dailyPacing" type="checkbox" defaultChecked={detail.configJson.dailyPacing ?? false} className="h-5 w-5" /> Chia quà theo ngày, mở dần theo giờ
            </label>
            <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold">
              <input name="requireZalo" type="checkbox" defaultChecked={detail.configJson.requireZalo ?? false} className="h-5 w-5" /> Chỉ tài khoản Zalo được quay
            </label>
            <fieldset className="space-y-1">
              <legend className="text-xs font-semibold text-stone-600">Khách thân thiết: từ … đơn đã giao trong … ngày, hoặc tổng từ … đ</legend>
              <div className="grid grid-cols-3 gap-2">
                <input name="loyalOrders" aria-label="Số đơn đã giao" type="number" min={1} step={1} defaultValue={detail.configJson.tiers?.loyalOrders ?? 3} className={input} />
                <input name="loyalWindowDays" aria-label="Trong số ngày" type="number" min={1} step={1} defaultValue={detail.configJson.tiers?.loyalWindowDays ?? 180} className={input} />
                <input name="loyalSpendVnd" aria-label="Hoặc tổng từ (đồng)" type="number" min={1} step={1} defaultValue={detail.configJson.tiers?.loyalSpendVnd ?? 1_000_000} className={input} />
              </div>
            </fieldset>
            <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold">
              <input name="isActive" type="checkbox" defaultChecked={detail.isActive} className="h-5 w-5" /> Bật sự kiện
            </label>
            <button className={btn} disabled={busy}>Lưu sự kiện</button>
          </form>

          <section className={`${card} space-y-2`}>
            <h2 className="text-sm font-semibold">Giải thưởng</h2>
            {[...detail.prizes, null].map((p) => (
              <details key={p?.id ?? 'new'} className="rounded-lg border border-stone-200 px-3">
                <summary className="flex min-h-[44px] items-center text-sm">
                  {p ? `${p.label} · ${p.claimedCount}/${p.totalQuota ?? '∞'} suất${p.stock !== null ? ` · tồn ${p.stock}` : ''}${p.isActive ? '' : ' · tắt'}` : '+ Thêm giải'}
                </summary>
                <PrizeForm
                  p={p}
                  busy={busy}
                  save={(f, tierWeights) =>
                    void run(async () => {
                      await coreHttp.put(`${BASE}/events/${detail.id}/prizes`, {
                        ...(p ? { id: p.id } : {}),
                        label: str(f, 'label'),
                        shortLabel: str(f, 'shortLabel') || null,
                        type: str(f, 'type'),
                        sku: str(f, 'sku') || undefined,
                        couponCode: str(f, 'couponCode') || undefined,
                        pointsAmount: num(f, 'pointsAmount'),
                        weight: num(f, 'weight') ?? 0,
                        tierWeights,
                        totalQuota: num(f, 'totalQuota') ?? null,
                        isMilestoneReward: num(f, 'milestoneAt') !== undefined,
                        milestoneAt: num(f, 'milestoneAt') ?? null,
                        sortOrder: num(f, 'sortOrder') ?? 0,
                        isActive: f.get('isActive') === 'on',
                      });
                    })
                  }
                />
              </details>
            ))}
          </section>

          <section className={`${card} space-y-2`}>
            <h2 className="text-sm font-semibold">Nhiệm vụ</h2>
            {!detail.missions.some((m) => m.code === FRIEND_FIRST_ORDER.code) && (
              <form
                onSubmit={submit(async () => {
                  await coreHttp.put(`${BASE}/events/${detail.id}/missions`, FRIEND_FIRST_ORDER);
                })}
              >
                <button className={btn2} disabled={busy}>
                  + Thêm nhiệm vụ “{FRIEND_FIRST_ORDER.title}” (+{FRIEND_FIRST_ORDER.ticketsReward} lượt mỗi bạn)
                </button>
              </form>
            )}
            {[...detail.missions, null].map((m) => (
              <details key={m?.code ?? 'new'} className="rounded-lg border border-stone-200 px-3">
                <summary className="flex min-h-[44px] items-center text-sm">{m ? `${m.sortOrder}. ${m.title} · +${m.ticketsReward}${m.isActive ? '' : ' · tắt'}` : '+ Thêm nhiệm vụ kênh'}</summary>
                <form
                  className="space-y-3 pb-3"
                  onSubmit={submit(async (f) => {
                    await coreHttp.put(`${BASE}/events/${detail.id}/missions`, {
                      code: m?.code ?? str(f, 'code').toUpperCase(),
                      title: str(f, 'title'),
                      url: str(f, 'url') || null,
                      targetCount: num(f, 'targetCount') ?? 1,
                      ticketsReward: num(f, 'ticketsReward') ?? 1,
                      maxCompletions: num(f, 'maxCompletions') ?? 1,
                      sortOrder: num(f, 'sortOrder') ?? 0,
                      isActive: f.get('isActive') === 'on',
                    });
                  })}
                >
                  {!m && <Field label="Mã (bắt đầu bằng FOLLOW_)"><input name="code" required defaultValue="FOLLOW_" className={input} /></Field>}
                  <Field label="Tên nhiệm vụ"><input name="title" maxLength={160} required defaultValue={m?.title ?? ''} className={input} /></Field>
                  {(!m || m.code.startsWith('FOLLOW_')) && <Field label="Link kênh (https)"><input name="url" maxLength={500} required defaultValue={m?.url ?? ''} className={input} /></Field>}
                  <div className="grid gap-3 md:grid-cols-2">
                    <Field label="Số lượt thưởng"><input name="ticketsReward" type="number" min={0} defaultValue={m?.ticketsReward ?? 1} className={input} /></Field>
                    <Field label="Thứ tự"><input name="sortOrder" type="number" min={0} defaultValue={m?.sortOrder ?? 155} className={input} /></Field>
                    <Field label="Cần làm (lần)"><input name="targetCount" type="number" min={1} defaultValue={m?.targetCount ?? 1} className={input} /></Field>
                    <Field label="Nhận tối đa (lần)"><input name="maxCompletions" type="number" min={1} defaultValue={m?.maxCompletions ?? 1} className={input} /></Field>
                  </div>
                  <label className="flex min-h-[44px] items-center gap-2 text-sm">
                    <input name="isActive" type="checkbox" defaultChecked={m?.isActive ?? true} className="h-5 w-5" /> Đang dùng
                  </label>
                  <button className={btn} disabled={busy}>Lưu nhiệm vụ</button>
                </form>
              </details>
            ))}
          </section>

          <WheelHistory eventId={detail.id} />

          <details className={card}>
            <summary className="flex min-h-[44px] items-center text-sm font-semibold">Nhân bản sang mùa khác</summary>
            <form className="space-y-3 pt-2" onSubmit={submit(async (f) => (await coreHttp.post<EventRow>(`${BASE}/events/${detail.id}/clone`, { slug: str(f, 'slug'), title: str(f, 'title'), themeKey: str(f, 'themeKey'), startsAt: iso(f, 'startsAt'), endsAt: iso(f, 'endsAt') })).id)}>
              <Field label="Tên sự kiện mới"><input name="title" maxLength={160} required className={input} /></Field>
              <Field label="Đường dẫn mới"><input name="slug" maxLength={120} required className={input} /></Field>
              <Field label="Mùa">{themeSelect('tet')}</Field>
              <Field label="Bắt đầu"><input name="startsAt" type="datetime-local" required className={input} /></Field>
              <Field label="Kết thúc"><input name="endsAt" type="datetime-local" required className={input} /></Field>
              <button className={btn2} disabled={busy}>Nhân bản</button>
            </form>
          </details>
        </div>
      )}
    </div>
  );
}
