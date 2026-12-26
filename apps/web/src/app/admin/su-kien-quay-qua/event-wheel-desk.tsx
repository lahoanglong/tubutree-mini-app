'use client';

import QRCode from 'qrcode';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { LoadError } from '@/components/admin/ui';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { PUBLIC_WEB_ORIGIN } from '@tubutree/app-core/commerce/share-poster-link';
import { qrInviteLink, wheelInviteLinks } from './invite-links';
import { BASE, btn, btn2, card, Field, input, iso, nf, num, SaveMessage, str, ThemeSelect, useSave, type EventRow, type PanelProps, type Stats } from './shared';

const TYPES = [
  ['PHYSICAL_GIFT', 'Quà hiện vật'],
  ['VOUCHER', 'Mã giảm giá'],
  ['POINTS', 'Điểm Xanh'],
  ['EXTRA_SPIN', 'Thêm lượt quay'],
  ['NONE', 'Chúc may mắn'],
] as const;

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
interface PointsBudget {
  totalCap: number | null;
  perUserCap: number | null;
  usedTotal: number;
  remainingTotal: number | null;
  topUserUsed: number;
}
interface EventSettings extends EventRow {
  themeKey: string;
  bannerImage: string | null;
  startsAt: string;
  endsAt: string;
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
interface Detail extends EventSettings {
  budget?: PointsBudget;
  prizes: PrizeRow[];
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

function GiftStock({ rows }: { rows: NonNullable<Stats['giftStock']> }) {
  return (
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
          {rows.map((r) => (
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
  );
}

const toLocal = (at: string) => {
  const d = new Date(at);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function EventSettingsForm({ ev, busy, onSave }: { ev: EventSettings; busy: boolean; onSave: (body: object) => void }) {
  const cfg = ev.configJson;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    onSave({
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
  };
  return (
    <form className="space-y-3 pt-2" onSubmit={submit}>
      <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold">
        <input name="isActive" type="checkbox" defaultChecked={ev.isActive} className="h-5 w-5" /> Bật sự kiện
      </label>
      <Field label="Tên sự kiện"><input name="title" maxLength={160} required defaultValue={ev.title} className={input} /></Field>
      <Field label={`Đường dẫn: /su-kien/${ev.slug}`}><input name="slug" maxLength={120} required defaultValue={ev.slug} className={input} /></Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Bắt đầu"><input name="startsAt" type="datetime-local" required defaultValue={toLocal(ev.startsAt)} className={input} /></Field>
        <Field label="Kết thúc"><input name="endsAt" type="datetime-local" required defaultValue={toLocal(ev.endsAt)} className={input} /></Field>
        <Field label="Mùa"><ThemeSelect value={ev.themeKey} /></Field>
        <Field label="Màu nền riêng, #rrggbb (để trống = theo mùa)"><input name="color" maxLength={7} defaultValue={cfg.color ?? ''} className={input} /></Field>
        <Field label="Miễn phí giao từ (đồng)"><input name="freeshipThresholdVnd" type="number" min={0} defaultValue={ev.freeshipThresholdVnd} className={input} /></Field>
        <Field label="Giữ quà trong túi (ngày)"><input name="giftClaimExpireDays" type="number" min={1} defaultValue={ev.giftClaimExpireDays} className={input} /></Field>
        <Field label="Quà hiện vật tối đa / SĐT"><input name="maxPhysicalGiftsPerUser" type="number" min={0} defaultValue={ev.maxPhysicalGiftsPerUser} className={input} /></Field>
        <Field label="Trần tổng Điểm Xanh của sự kiện (bắt buộc để bật; để trống = giữ trần đang lưu)"><input name="pointsTotalCap" type="number" min={1} defaultValue={cfg.pointsTotalCap ?? ''} className={input} /></Field>
        <Field label="Trần Điểm Xanh mỗi khách (bắt buộc để bật; để trống = giữ trần đang lưu)"><input name="pointsPerUserCap" type="number" min={1} defaultValue={cfg.pointsPerUserCap ?? ''} className={input} /></Field>
        <Field label="Mốc rương (số lượt)"><input name="milestones" defaultValue={(cfg.milestones ?? [3, 5]).join(', ')} className={input} /></Field>
      </div>
      <Field label="Ảnh banner (https)"><input name="bannerImage" maxLength={500} defaultValue={ev.bannerImage ?? ''} className={input} /></Field>
      <Field label="Thể lệ (mỗi dòng một ý)"><textarea name="rules" rows={5} defaultValue={(cfg.rules ?? []).join('\n')} className={`${input} py-2`} /></Field>
      <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold">
        <input name="dailyPacing" type="checkbox" defaultChecked={cfg.dailyPacing ?? false} className="h-5 w-5" /> Chia quà theo ngày, mở dần theo giờ
      </label>
      <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold">
        <input name="requireZalo" type="checkbox" defaultChecked={cfg.requireZalo ?? false} className="h-5 w-5" /> Chỉ tài khoản Zalo được quay
      </label>
      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-stone-600">Khách thân thiết: từ … đơn đã giao trong … ngày, hoặc tổng từ … đ</legend>
        <div className="grid grid-cols-3 gap-2">
          <input name="loyalOrders" aria-label="Số đơn đã giao" type="number" min={1} step={1} defaultValue={cfg.tiers?.loyalOrders ?? 3} className={input} />
          <input name="loyalWindowDays" aria-label="Trong số ngày" type="number" min={1} step={1} defaultValue={cfg.tiers?.loyalWindowDays ?? 180} className={input} />
          <input name="loyalSpendVnd" aria-label="Hoặc tổng từ (đồng)" type="number" min={1} step={1} defaultValue={cfg.tiers?.loyalSpendVnd ?? 1_000_000} className={input} />
        </div>
      </fieldset>
      <button className={btn} disabled={busy}>Lưu sự kiện</button>
    </form>
  );
}

/** Rương cộng giải điểm lớn nhất vượt trần mỗi khách: khách quay đủ lượt có thể không mở được rương. */
function chestOverCap({ configJson, prizes }: Detail): { cap: number; need: number } | null {
  const cap = configJson.pointsPerUserCap;
  if (!cap) return null;
  const points = prizes.filter((p) => p.type === 'POINTS' && p.isActive);
  const chests = points.filter((p) => p.isMilestoneReward).reduce((n, p) => n + (p.pointsAmount ?? 0), 0);
  const wheelMax = Math.max(0, ...points.filter((p) => !p.isMilestoneReward).map((p) => p.pointsAmount ?? 0));
  return chests + wheelMax > cap ? { cap, need: chests + wheelMax } : null;
}

/** Tab Quà: từng giải lên đầu, tồn kho quà, rồi cài đặt sự kiện và link mời (gập sẵn). Cảnh báo luôn nằm ngoài khối gập. */
export function EventWheelDesk({ eventId, onSaved }: PanelProps) {
  const [data, setData] = useState<{ detail: Detail; stats: Stats } | null>(null);
  const [error, setError] = useState('');
  const { busy, message, save } = useSave(onSaved);
  // Lưu xong thì dựng lại đúng biểu mẫu đó, kể cả khi máy chủ không nhận số vừa gõ.
  const [saves, setSaves] = useState<Record<string, number>>({});

  const fetchAll = useCallback(async () => {
    const [detail, stats] = await Promise.all([coreHttp.get<Detail>(`${BASE}/events/${eventId}`), coreHttp.get<Stats>(`${BASE}/events/${eventId}/stats`)]);
    setData({ detail, stats });
  }, [eventId]);
  const reload = (form: string) => async () => {
    await fetchAll();
    setSaves((s) => ({ ...s, [form]: (s[form] ?? 0) + 1 }));
  };
  const load = useCallback(async () => {
    setError('');
    try {
      await fetchAll();
    } catch (e) {
      setError(actionErrorText(e));
    }
  }, [fetchAll]);
  useEffect(() => void load(), [load]);

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <p role="status" className="text-sm text-stone-600">Đang tải…</p>;
  const { detail, stats } = data;
  const { budget } = detail;
  const noCap = budget?.totalCap == null || budget.perUserCap == null;
  const over = chestOverCap(detail);
  const stock = stats.giftStock?.length ? <GiftStock rows={stats.giftStock} /> : null;
  const short = stats.giftStock?.some((r) => r.missing > 0) ?? false;
  // Chỉ dựng lại biểu mẫu cài đặt khi chính cài đặt đổi: lưu một giải không làm mất chữ gõ dở ở đây.
  const settingsKey = JSON.stringify({ ...detail, prizes: 0, missions: 0, budget: 0 });

  const savePrize = (p: PrizeRow | null) => (f: FormData, tierWeights: TierWeights | null) =>
    void save(
      () =>
        coreHttp.put(`${BASE}/events/${eventId}/prizes`, {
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
        }),
      reload(p?.id ?? 'new'),
    );

  return (
    <div className="space-y-3">
      <SaveMessage>{message}</SaveMessage>
      {noCap && <p data-testid="points-budget" className="text-sm font-semibold text-red-700">Chưa đặt trần Điểm Xanh: chưa bật được sự kiện. Đặt ở mục Cài đặt bên dưới.</p>}
      {over && (
        <p className="text-sm font-semibold text-red-700" data-testid="points-budget-warning">
          Trần mỗi khách ({nf(over.cap)}) thấp hơn các rương cộng giải điểm lớn nhất ({nf(over.need)}): khách quay đủ lượt có thể không mở được rương. Nâng trần hoặc hạ điểm rương.
        </p>
      )}
      {short && stock}
      <section aria-label="Giải thưởng" className={`${card} divide-y divide-stone-100 py-0`}>
        {[...detail.prizes, null].map((p) => (
          <details key={p?.id ?? 'new'} data-prize={p?.id ?? 'new'}>
            <summary className="flex min-h-[44px] cursor-pointer items-center text-sm">
              {p ? `${p.label} · ${p.claimedCount}/${p.totalQuota ?? '∞'} suất${p.stock !== null ? ` · tồn ${p.stock}` : ''}${p.isActive ? '' : ' · tắt'}` : '+ Thêm giải'}
            </summary>
            <PrizeForm key={`${saves[p?.id ?? 'new'] ?? 0}${JSON.stringify(p)}`} p={p} busy={busy} save={savePrize(p)} />
          </details>
        ))}
      </section>
      {!short && stock}

      <details className={`${card} py-0`} data-event-settings>
        <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold">Cài đặt: bật tắt, ngày, trần điểm, thể lệ</summary>
        <div className="pb-3">
          {!noCap && budget && (
            <p className="text-sm" data-testid="points-budget">
              {`Điểm Xanh đã phát ${nf(budget.usedTotal)} / ${nf(budget.totalCap!)}, còn ${nf(budget.remainingTotal ?? 0)}. Khách nhận nhiều nhất ${nf(budget.topUserUsed)} / ${nf(budget.perUserCap!)}. Chạm trần thì ô điểm tự bị bỏ khỏi vòng.`}
            </p>
          )}
          <EventSettingsForm key={`${saves.settings ?? 0}${settingsKey}`} ev={detail} busy={busy} onSave={(body) => void save(() => coreHttp.patch(`${BASE}/events/${eventId}`, body), reload('settings'))} />
        </div>
      </details>

      <details className={`${card} py-0`}>
        <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold">Link mời theo kênh và mã QR</summary>
        <div className="pb-3">
          <ul className="space-y-2 pt-2 text-sm">
            {wheelInviteLinks({ web: PUBLIC_WEB_ORIGIN }).map((l) => (
              <li key={l.src}>
                <span className="block text-xs text-stone-600">{l.label}</span>
                <code className="block break-all">{l.url}</code>
              </li>
            ))}
          </ul>
          <QrInvite />
        </div>
      </details>
    </div>
  );
}
