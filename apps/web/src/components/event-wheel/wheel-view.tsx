'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  claimWheelMission,
  enterWheel,
  fetchActiveWheel,
  fetchWheel,
  fetchWheelGifts,
  openWheelChest,
  setWheelGiftInCart,
  spinWheel,
  startWheelMission,
  type WheelAttribution,
  type WheelGift,
  type WheelMission,
  type WheelOutcome,
  type WheelResult,
  type WheelState,
} from '@tubutree/app-core/api/event-wheel';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import { serverNow } from '@tubutree/app-core/server-clock';
import * as W from '@tubutree/app-core/commerce/event-wheel';
import { isWheelEntrySource } from '@tubutree/app-core/commerce/wheel-entry';
import * as FX from '@tubutree/app-core/commerce/wheel-fx';
import { runSpin, spinFailure } from '@tubutree/app-core/commerce/wheel-spin';
import { WHEEL_CTA, wheelFacePalette, wheelSpinButton, wheelStageBackground, wheelSubline } from '@tubutree/app-core/commerce/wheel-face';
import { Volume2, VolumeX } from 'lucide-react';
import { hasSessionMarker } from '@/lib/client-api';
import { coreHttp } from '@/lib/core-http';
import { useOptionalAuth } from '@/lib/auth-context';
import { prepareSfx, sfx, useSfxMuted } from '@/lib/sfx';
import { GiftBag } from './gift-bag';
import { WinArt, WinShare } from './win-reveal';
import { PrizeGlyph, PrizeMedallion, WheelFace } from './wheel-face';
import { NeedZaloCard } from './need-zalo-card';
import { useAuthPhase } from '@/lib/auth-phase';
import { routeTemplate, trackPurchase } from '@/lib/analytics';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { loginHref } from '@/lib/return-to';
import { ui } from '@/lib/guest-ui';
import { usePublicConfig } from '@/lib/use-public-config';
import { AuthLoading, SessionUnavailable } from '@/components/login-required';
import { PhoneLinkCard } from '@/components/account/phone-link-card';
import { PageHeader } from '@/components/ui/page-header';
import { PAGE_WIDE } from '@/lib/page-frame';
import { EventQuestsPanel } from '@/components/event-quests/quests-panel';

const GO = { products: '/san-pham', checkin: '/tai-khoan/diem-xanh', invite: '/tai-khoan' };
const SRC_KEY = 'tubu_wheel_src';

function savedSource(): WheelAttribution {
  try {
    return JSON.parse(sessionStorage.getItem(SRC_KEY) ?? '{}') as WheelAttribution;
  } catch {
    return {};
  }
}

/**
 * Nguồn mời của link đang mở; giữ trong phiên để bước đăng nhập (quay lại trang không còn `?src`) không làm mất nguồn. Link mời mới thay hẳn nguồn cũ;
 * dòng trong web (Tài khoản, sau khi đặt hàng) chỉ đổi `source`.
 */
function wheelSource(): WheelAttribution {
  try {
    const fresh = W.wheelAttributionFrom(new URLSearchParams(window.location.search));
    const now = fresh && !isWheelEntrySource(fresh.source) ? fresh : { ...savedSource(), ...fresh };
    if (fresh) sessionStorage.setItem(SRC_KEY, JSON.stringify(now));
    return { ...now, platform: 'web' };
  } catch {
    return { platform: 'web' };
  }
}
const card = 'mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
const row = 'flex min-h-14 items-center gap-3';
const sub = 'block text-caption text-[color:var(--color-text-secondary)]';
const cta = 'mx-auto flex min-h-14 w-full max-w-xs flex-col items-center justify-center rounded-full px-6 py-2';
const ctaOn = { background: WHEEL_CTA.bg, boxShadow: WHEEL_CTA.shadow, color: WHEEL_CTA.title };
const ctaOff = { background: WHEEL_CTA.off, boxShadow: WHEEL_CTA.offShadow, color: WHEEL_CTA.offText };
const h3 = 'font-semibold text-[color:var(--color-text-primary)]';

/** Lời báo cạnh đúng chỗ khách vừa bấm (`at`: 'spin', 'gift', 'chest', mã nhiệm vụ): báo ở đầu trang thì khách đang cuộn dưới không thấy. */
type Say = { at: string; text: string; ok?: boolean; retry?: boolean };

/** Nguồn mời viết lại thành tham số của link quay lại; `wheelAttributionFrom` đọc được. */
function entryQuery(entry?: WheelAttribution | null): string {
  const q = new URLSearchParams();
  if (entry?.source) q.set('src', entry.source);
  if (entry?.campaign) q.set('utm_campaign', entry.campaign);
  if (entry?.medium) q.set('utm_medium', entry.medium);
  if (entry?.ref) q.set('ref', entry.ref);
  const text = q.toString();
  return text && `?${text}`;
}

/**
 * `initial`: vòng quay đang mở, bản chung chưa có phần của khách, do máy chủ đọc sẵn nên nằm ngay trong HTML đầu. Khách vãng lai không gọi lại API;
 * khách đã đăng nhập thấy vòng quay trong lúc chờ khôi phục phiên và nhận lượt. Thiếu thì trình duyệt tự tải.
 * `entry`: nguồn của link đang mở, cho nút Đăng nhập bấm được trước khi JS kịp nhớ nguồn.
 */
export function EventWheelView({ slug: named, initial = null, entry }: { slug?: string; initial?: WheelState | null; entry?: WheelAttribution | null }) {
  const phase = useAuthPhase();
  const router = useRouter();
  const cfg = usePublicConfig();
  const from = useRef<WheelAttribution>({ platform: 'web' });
  const [st, setSt] = useState<WheelState | null>(initial);
  const seed = useRef(initial);
  const [leftGifts, setLeftGifts] = useState<WheelGift[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [angle, setAngle] = useState(0);
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState<Say | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [questsMore, setQuestsMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [win, setWin] = useState<WheelResult | null>(null);
  const [, tick] = useState(0);
  const loadedAt = useRef(0);
  const key = useRef<string | null>(null);
  const slug = st?.event.slug ?? '';
  const referralCode = useOptionalAuth()?.user?.referralCode;
  const wheelEl = useRef<HTMLDivElement>(null);
  const ctaEl = useRef<HTMLButtonElement>(null);
  const zaloBtn = useRef<HTMLButtonElement>(null);
  const missions = useRef<HTMLDivElement>(null);
  const phoneCard = useRef<HTMLDivElement>(null);
  const pointer = useRef<SVGSVGElement>(null);
  const stopSpin = useRef<() => void>(() => undefined);
  const spinning = useRef(false);
  const working = useRef(false);
  const muted = useSfxMuted();
  // Kim gõ: tiếng tách, kim bật nhẹ; lúc vòng đã chậm (nửa sau) thì rung nhẹ trên máy có rung. Lúc quay nhanh đi qua vài múi mỗi khung hình nên chặn dày.
  const onTick = useRef<(t: number) => void>(() => undefined);
  const tickFx = useRef(
    FX.throttle(() => {
      sfx.play('tick');
      (pointer.current as { animate?: (k: Keyframe[], o: number) => unknown } | null)?.animate?.(
        [{ transform: 'translateX(-50%) rotate(0)' }, { transform: 'translateX(-50%) rotate(-18deg)' }, { transform: 'translateX(-50%) rotate(0)' }],
        120,
      );
    }, 45),
  );
  const buzz = useRef(FX.throttle(() => navigator.vibrate?.(12), 90));
  onTick.current = (t) => {
    tickFx.current();
    if (t > 0.55) buzz.current();
  };

  useEffect(() => () => stopSpin.current(), []);

  const shown = !!st;
  useEffect(() => {
    if (!shown) return;
    const w = window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(prepareSfx, { timeout: 1000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(prepareSfx, 200);
    return () => clearTimeout(t);
  }, [shown]);

  // Nút quay rung nhẹ mỗi vài giây khi còn lượt, để khách thấy nên bấm. Giảm chuyển động thì đứng yên.
  const shake = !!st?.me && st.me.tickets > 0 && st.event.open && !busy;
  useEffect(() => {
    const el = ctaEl.current;
    if (!shake || !el || typeof el.animate !== 'function' || FX.prefersReducedMotion()) return;
    const t = setInterval(
      () => el.animate([{ transform: 'none' }, { transform: 'translateX(-.2rem) rotate(-.6deg)' }, { transform: 'translateX(.2rem) rotate(.6deg)' }, { transform: 'none' }], 520),
      3500,
    );
    return () => clearInterval(t);
  }, [shake]);

  const apply = (next: WheelState) => {
    loadedAt.current = Date.now();
    setSt(next);
  };
  const reload = () => fetchWheel(coreHttp, slug).then(apply);
  const fail = (e: unknown, at: string) => {
    const tell = () => setSay({ at, text: actionErrorText(e) });
    // Sự kiện vừa bật bắt buộc Zalo lúc trang đang mở: tải lại để hiện nút nối Zalo.
    if (W.isNeedZaloError(e)) void reload().catch(tell);
    else tell();
  };
  /** Một việc chờ máy chủ: nút của `at` hiện "Đang xử lý…", lỗi báo ngay cạnh nút, bấm dồn thì bỏ qua. */
  const run = async (at: string, job: () => Promise<unknown>) => {
    if (working.current) return;
    working.current = true;
    setPending(at);
    setSay(null);
    try {
      await job();
    } catch (e) {
      fail(e, at);
    } finally {
      working.current = false;
      setPending(null);
    }
  };
  const take = (gift?: WheelGift) => {
    if (!gift) return setWin(null);
    void run('gift', async () => {
      // Quà trúng đã tự vào giỏ: chỉ mở giỏ.
      if (gift.status !== 'IN_CART') await setWheelGiftInCart(coreHttp, gift.id, true, from.current);
      router.push('/gio-hang');
    });
  };

  useEffect(() => {
    from.current = wheelSource();
  }, []);

  useEffect(() => {
    if (phase !== 'authenticated' && phase !== 'guest') return;
    let alive = true;
    setLeftGifts([]);
    setError('');
    // Vòng quay đóng (hết sự kiện, về nháp, cờ tắt): khách còn quà thì hiện Túi quà, không thì báo `text`.
    const closed = async (text: string) => {
      const gifts = phase === 'guest' ? [] : (await fetchWheelGifts(coreHttp)).gifts;
      if (!alive) return;
      setLeftGifts(gifts);
      setError(text);
    };
    // Bấm Thử lại, hoặc trình duyệt dựng lại trang cũ sau giờ kết thúc: bỏ bản máy chủ đưa, hỏi lại từ đầu.
    if (seed.current && (attempt > 0 || W.wheelEnded(seed.current.event, Date.now()))) {
      seed.current = null;
      setSt(null);
    }
    const ready = seed.current;
    if (ready && phase === 'guest') return setSt(ready);
    const known = named ?? ready?.event.slug;
    (known ? Promise.resolve({ slug: known }) : fetchActiveWheel(coreHttp))
      .then(async (r) => {
        if (!r.slug) return closed('Hiện chưa có sự kiện quay quà nào.');
        // Khách chưa đăng nhập xem vòng quay, giải và thể lệ trước (bản chung, máy chủ lưu ngắn), rồi mới mời đăng nhập.
        if (phase === 'guest') {
          const view = await fetchWheel(coreHttp, r.slug);
          if (alive) apply(view);
          return;
        }
        const s = await enterWheel(coreHttp, r.slug).catch((e: unknown) => {
          if (errorStatus(e) !== 404) throw e;
          return closed(loadErrorText(e));
        });
        if (!alive || !s) return;
        apply(s);
        if (s.welcomeText) setNotice(s.welcomeText);
      })
      .catch((e: unknown) => alive && setError(loadErrorText(e)));
    return () => {
      alive = false;
    };
  }, [phase, named, attempt]);

  const waiting = st?.me?.groups.some((g) => g.items.some((m) => W.missionNow(m, Date.now() - loadedAt.current).kind === 'wait'));
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [waiting]);

  // Sự kiện hết giờ khi trang đang mở: hỏi lại máy chủ để thôi mời quay, mời đăng nhập. Đang quay thì chờ, kết quả lượt quay mang trạng thái mới.
  const [recheck, setRecheck] = useState(0);
  useEffect(() => {
    const wait = st ? W.wheelRecheckDelay(st.event, serverNow()) : null;
    if (!st || wait === null) return;
    let alive = true;
    const again = () => alive && setRecheck((n) => n + 1);
    const t = setTimeout(() => {
      if (spinning.current || working.current) return again();
      fetchWheel(coreHttp, st.event.slug).then((next) => {
        if (!alive) return;
        if (spinning.current || working.current) return again();
        const merged = W.wheelRechecked(st, next);
        if (merged === next) loadedAt.current = Date.now();
        setSt(merged);
      }, (e: unknown) => {
        if (!alive || errorStatus(e) !== 404 || spinning.current || working.current) return again();
        // Sự kiện bị tắt hẳn: đi lại đường mở trang để ra màn đã đóng (còn quà thì hiện Túi quà).
        setSt(null);
        setAttempt((n) => n + 1);
      });
    }, wait);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [st, recheck]);

  const header = <PageHeader title="Quay quà" parentHref="/" />;
  const returnTo = named ? `/su-kien/${named}` : '/quay-qua';
  const loginTo = loginHref(`${returnTo}${entryQuery(entry)}`);
  const guest = phase === 'guest';
  /** Có bản chung của vòng quay nhưng chưa có phần của khách (đang khôi phục phiên hoặc đang vào sự kiện). */
  const opening = !guest && phase !== 'unavailable' && !!st && !st.me && !error && leftGifts.length === 0;
  const ended = !!st && W.wheelOver(st.event, serverNow());
  const wall = guest && !!st && !ended;
  useEffect(() => {
    // Máy còn cờ phiên mà mất cookie: lượt vẽ đầu là bản khách nhưng phiên đang được khôi phục, chưa phải lời mời đăng nhập.
    if (wall && !hasSessionMarker()) trackPurchase('login_wall_shown', { from: routeTemplate(returnTo) });
  }, [wall, returnTo]);
  const note = (at: string) =>
    say?.at === at && (
      <p role={say.ok ? 'status' : 'alert'} className={say.ok ? 'mt-1 text-sm text-[color:var(--color-text-primary)]' : `mt-1 ${ui.error}`}>
        {say.text}
      </p>
    );
  if (!opening && (phase === 'loading' || phase === 'unavailable' || !st || (!guest && !st.me))) {
    return (
      <main data-skeleton={phase === 'unavailable' || error || leftGifts.length > 0 ? undefined : ''} className={`${PAGE_WIDE} pb-8`}>
        {header}
        {phase === 'loading' ? (
          <AuthLoading />
        ) : phase === 'unavailable' ? (
          <SessionUnavailable />
        ) : !guest && leftGifts.length > 0 ? (
          <div className="mx-auto max-w-xl px-4 md:px-0">
            {notice && <p role="status" className={`${card} text-sm text-[color:var(--color-text-primary)]`}>{notice}</p>}
            <GiftBag gifts={leftGifts} note={W.wheelCopy.giftsOnly} busy={pending === 'gift'} onTake={take} />
            {note('gift')}
          </div>
        ) : (
          <div className={`${card} text-center`}>
            <p role="status">{error || 'Đang mở vòng quay…'}</p>
            {error && (
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button type="button" className={ui.btnSecondary} onClick={() => setAttempt((n) => n + 1)}>
                  {W.wheelCopy.retry}
                </button>
                <Link href={GO.products} className={ui.btnSecondary}>
                  {W.wheelCopy.viewProducts}
                </Link>
              </div>
            )}
          </div>
        )}
      </main>
    );
  }

  const { prizes, event } = st;
  const theme = FX.wheelTheme(event.themeKey);
  // Đã kết thúc thì không mời thêm số hay nối Zalo để lấy lượt nữa; quà đã trúng vẫn nhận được.
  const me = guest || !st.me ? null : ended ? { ...st.me, needsZalo: false, needsPhone: false } : st.me;
  const moreMissions = questsMore || !!me?.groups.some((g) => g.items.some((m) => m.kind !== 'done'));
  const outOfTurns = !!me && event.open && !me.needsPhone && !me.needsZalo && me.tickets < 1 && !moreMissions;
  const done = (out: WheelOutcome) => {
    apply(out.state);
    setWin(out.result);
    setBusy(false);
    if (!FX.wheelCelebrates(out.result.type)) return;
    sfx.play('win');
    navigator.vibrate?.([20, 60, 30]);
  };
  const spin = () => {
    // Hai lần chạm trong cùng một khung hình đều thấy `busy` cũ: chặn bằng ref.
    if (spinning.current) return;
    spinning.current = true;
    setBusy(true);
    setNotice('');
    setSay(null);
    const spinKey = (key.current ??= W.newSpinKey());
    stopSpin.current();
    stopSpin.current = runSpin({
      from: angle,
      prizes,
      ask: () => spinWheel(coreHttp, slug, spinKey, from.current),
      // Vẽ thẳng lên phần tử từng khung hình; state góc chỉ cập nhật lúc dừng để React không ghi đè giữa chừng.
      frame: (d) => {
        if (wheelEl.current) wheelEl.current.style.transform = `rotate(${d}deg)`;
      },
      tick: (t) => onTick.current(t),
      land: (deg, out) => {
        key.current = null;
        spinning.current = false;
        setAngle(deg);
        done(out);
      },
      // Khoá lượt giữ nguyên khi hỏng: bấm lại thì máy chủ trả đúng kết quả lần trước thay vì trừ thêm lượt.
      fail: (e, deg) => {
        spinning.current = false;
        setAngle(deg);
        setBusy(false);
        if (W.isNeedZaloError(e)) return fail(e, 'spin');
        const f = spinFailure(e, actionErrorText);
        setSay({ at: 'spin', ...f });
        // Máy chủ từ chối (hết lượt ở tab khác, sự kiện vừa đóng): số lượt trên màn đã cũ.
        if (!f.retry) void reload().catch(() => undefined);
      },
    });
  };
  const liveGift = (label: string) => me?.gifts.find((g) => (g.status === 'AVAILABLE' || g.status === 'IN_CART') && g.label === label);
  const act = (m: WheelMission, a: { kind: string }) => {
    if (a.kind === 'go') return router.push(GO[m.to!]);
    if (working.current) return;
    if (a.kind === 'claim')
      return void run(m.code, async () => {
        const next = await claimWheelMission(coreHttp, slug, m.code);
        apply(next);
        setSay({ at: m.code, ok: true, text: W.wheelCopy.claimed((next.me?.tickets ?? 0) - (me?.tickets ?? 0)) });
      });
    if (a.kind !== 'open' || !m.url?.startsWith('https://')) return;
    // Mở trước khi chờ máy chủ: trình duyệt chặn cửa sổ mới nếu không còn nằm trong lần bấm của khách.
    window.open(m.url, '_blank', 'noopener,noreferrer');
    void run(m.code, async () => {
      apply(await startWheelMission(coreHttp, slug, m.code));
      setSay({ at: m.code, ok: true, text: W.wheelCopy.missionBack });
    });
  };

  const top = st.milestones[st.milestones.length - 1]?.at ?? 0;
  const chest = me && !me.needsZalo && !ended ? st.milestones.findIndex((m) => !m.opened && me.spins >= m.at) : -1;
  const btn = wheelSpinButton({ ended, open: event.open, tickets: me?.tickets ?? 0, moreMissions, busy });
  const show = (el: HTMLElement | null) => el?.scrollIntoView?.({ behavior: FX.prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  /** Chạm vào vòng hay chữ QUAY làm đúng việc của nút chính ở trạng thái đó; không có việc thì nói lý do. */
  const press = () => {
    if (busy || opening) return;
    if (!me && !ended) return router.push(loginTo);
    if (me?.needsZalo) return zaloBtn.current?.click();
    if (me?.needsPhone) return show(phoneCard.current);
    if (btn.action === 'spin') return spin();
    if (btn.action === 'missions') return show(missions.current);
    setSay({ at: 'spin', text: ended ? W.wheelCopy.ended(event) : btn.title });
  };
  const pal = wheelFacePalette(event.themeKey);
  const subline = wheelSubline(event);
  const winPrize = win ? prizes.find((p) => p.id === win.prizeId) : undefined;
  const winInCart = win?.type === 'PHYSICAL_GIFT' && liveGift(win.label)?.status === 'IN_CART';
  return (
    <main className={`${PAGE_WIDE} pb-8`}>
      {header}
      <div className="mx-auto max-w-xl px-4 md:px-0">
        {notice && (
          <p role="status" className="mt-3 rounded-xl bg-[var(--color-bg-surface)] p-3 text-sm text-[color:var(--color-text-primary)]">
            {notice}
          </p>
        )}
        <div className="relative mt-3 overflow-hidden rounded-2xl px-4 pb-6 pt-4 text-center" style={{ background: wheelStageBackground(pal) }}>
          <button
            type="button"
            aria-label={FX.wheelFxCopy.sound}
            aria-pressed={!muted}
            className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-white/90 hover:bg-white/15"
            onClick={() => sfx.setMuted(!muted)}
          >
            {muted ? <VolumeX className="h-5 w-5" aria-hidden="true" /> : <Volume2 className="h-5 w-5" aria-hidden="true" />}
          </button>
          <h2 className="px-10 font-display text-xl font-extrabold" style={{ color: pal.title }}>{event.title}</h2>
          {subline && <p className="mt-0.5 text-caption" style={{ color: pal.sub }}>{subline}</p>}
          <div className="mb-5 mt-5">
            <WheelFace prizes={prizes} angle={angle} themeKey={event.themeKey} wheelRef={wheelEl} pointerRef={pointer} onPress={press} />
          </div>
          {opening && (
            <button type="button" disabled aria-busy className={cta} style={ctaOff}>
              <b className="text-sm font-semibold">Đang mở vòng quay…</b>
            </button>
          )}
          {wall && (
            <>
              <Link href={loginTo} className={cta} style={ctaOn}>
                <b className="text-lg font-extrabold tracking-wide">Đăng nhập</b>
              </Link>
              <p className="mt-3 text-sm" style={{ color: pal.sub }}>{W.wheelCopy.guest(event)}</p>
            </>
          )}
          {me && !me.needsPhone && !me.needsZalo && (
            <button
              ref={ctaEl}
              type="button"
              className={cta}
              style={btn.action ? ctaOn : ctaOff}
              disabled={!btn.action}
              aria-busy={busy || undefined}
              aria-label={btn.sub ? `${btn.title}. ${btn.sub}` : btn.title}
              onClick={press}
            >
              <b className={btn.action === 'spin' ? 'text-lg font-extrabold tracking-wide' : 'text-sm font-semibold'}>{btn.title}</b>
              {btn.sub && <small className="mt-1 text-caption font-semibold" style={{ color: WHEEL_CTA.sub }}>{btn.sub}</small>}
            </button>
          )}
          {say?.at === 'spin' && (
            <div role="alert" className="mx-auto mt-4 max-w-xs rounded-xl bg-[var(--color-bg-surface)] p-3 text-sm text-[color:var(--color-text-primary)]">
              {say.text}
              {say.retry && (
                <button type="button" className={`${ui.btnSecondary} mt-2 w-full`} onClick={spin}>
                  {W.wheelCopy.retry}
                </button>
              )}
            </div>
          )}
        </div>
        {(ended || outOfTurns) && (
          <div className={card}>
            <p role="status" className="text-sm text-[color:var(--color-text-primary)]">{ended ? W.wheelCopy.ended(event) : W.wheelCopy.outOfTickets(event)}</p>
            <Link href={GO.products} className={`${ui.btnSecondary} mt-3 w-full`}>
              {W.wheelCopy.viewProducts}
            </Link>
          </div>
        )}
        {me?.needsZalo && <NeedZaloCard returnTo={returnTo} buttonRef={zaloBtn} />}
        {me?.needsPhone && !me.needsZalo && (
          <div ref={phoneCard} className={card}>
            <p className="text-sm text-[color:var(--color-text-primary)]">{W.wheelCopy.needPhone(event)}</p>
            {cfg.phoneLinkEnabled === true && (
              <PhoneLinkCard
                embedded
                captchaSiteKey={cfg.turnstileSiteKey}
                onLinked={() =>
                  // Gắn số xong: vào lại sự kiện để nhận lượt chào mừng của SĐT vừa gắn.
                  void enterWheel(coreHttp, slug)
                    .then((s) => {
                      apply(s);
                      if (s.welcomeText) setNotice(s.welcomeText);
                    })
                    .catch((e: unknown) => setNotice(actionErrorText(e)))
                }
              />
            )}
          </div>
        )}
        {me && !me.needsZalo && (
          <div ref={missions} className="scroll-mt-20">
            {me.groups.map((g) => {
              const items = g.items.map((m) => {
                const a = W.missionNow(m, Date.now() - loadedAt.current);
                return (
                  <div key={m.code} className={row}>
                    <span className="flex-1">
                      {m.title}
                      <small className={sub}>{m.sub}</small>
                      {note(m.code)}
                    </span>
                    <button type="button" className={a.kind === 'claim' ? ui.btnPrimary : ui.btnSecondary} disabled={a.kind === 'done' || a.kind === 'wait' || !event.open || busy || pending !== null} onClick={() => act(m, a)}>
                      {pending === m.code ? W.wheelCopy.working : a.label}
                    </button>
                  </div>
                );
              });
              return g.collapsed ? (
                <details key={g.title} className={card}>
                  <summary className={`${h3} flex min-h-11 items-center`}>{g.title}</summary>
                  {items}
                </details>
              ) : (
                <div key={g.title} className={card}>
                  <h3 className={h3}>{g.title}</h3>
                  {items}
                </div>
              );
            })}
            {!ended && <EventQuestsPanel slug={slug} onMore={setQuestsMore} onTickets={() => void reload().catch(() => undefined)} />}
          </div>
        )}
        {guest && (
          <div className={card}>
            <h3 className={h3}>Giải thưởng</h3>
            <ul className="mt-2 space-y-1 text-sm text-[color:var(--color-text-secondary)]">
              {[...new Set(prizes.map((p) => p.label))].map((label) => (
                <li key={label}>{label}</li>
              ))}
              {st.milestones.flatMap((m) => m.labels.map((label) => <li key={`${m.at}-${label}`}>{label}</li>))}
            </ul>
          </div>
        )}
        {win && (
          <div role="dialog" aria-modal="true" aria-labelledby="wheel-win" className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center" onClick={() => setWin(null)}>
            <div className="w-full max-w-md overflow-hidden rounded-t-2xl bg-[var(--color-bg-surface)] p-5 text-center md:rounded-2xl" onClick={(e) => e.stopPropagation()}>
              {FX.wheelCelebrates(win.type) ? (
                <WinArt
                  key={win.id}
                  win={{ ...win, imageUrl: win.imageUrl ?? winPrize?.imageUrl }}
                  theme={theme}
                  glyph={
                    win.type === 'PHYSICAL_GIFT' ? undefined : (
                      <svg viewBox="-26 -26 52 52" aria-hidden="true" className="h-full w-full">
                        <PrizeGlyph type={win.type} r={24} id="wf-win" />
                      </svg>
                    )
                  }
                />
              ) : (
                <PrizeMedallion type={win.type} />
              )}
              <h3 id="wheel-win" className="font-display text-lg font-semibold text-[color:var(--color-text-primary)]">{win.label}</h3>
              <p className="mt-1 text-sm text-[color:var(--color-text-secondary)]">{win.line}</p>
              <button type="button" autoFocus className={`${ui.btnPrimary} mt-4 w-full`} disabled={pending === 'gift'} onClick={() => (win.type === 'PHYSICAL_GIFT' ? take(liveGift(win.label)) : setWin(null))}>
                {pending === 'gift' ? W.wheelCopy.working : win.type !== 'PHYSICAL_GIFT' ? (me && me.tickets > 0 ? `Quay tiếp · còn ${me.tickets} lượt` : 'Quay tiếp') : winInCart ? W.wheelCopy.viewCart : 'Nhận quà ngay'}
              </button>
              {note('gift')}
              <WinShare key={`s-${win.id}`} win={win} theme={theme} eventTitle={event.title} link={FX.wheelInviteUrl(slug, referralCode, undefined, win.id)} />
            </div>
          </div>
        )}
        {me && top > 0 && (
          <div className={card}>
            <strong className={h3}>Đã quay {me.spins} lượt</strong>
            <div role="progressbar" aria-label="Tiến độ mở rương" aria-valuemin={0} aria-valuemax={top} aria-valuenow={Math.min(me.spins, top)} className="mb-1.5 mt-2.5 h-2 overflow-hidden rounded-full bg-[var(--color-bg-canvas)]">
              <div className="h-full" style={{ width: `${Math.min(100, (me.spins / top) * 100)}%`, background: event.accent }} />
            </div>
            {st.milestones.map((m) => (
              <small key={m.at} className={sub}>
                {m.name}: quay {m.at} lượt{m.opened ? ' · đã mở' : ''}
              </small>
            ))}
            {chest >= 0 && (
              <>
                <p className="mt-3 text-sm text-[color:var(--color-text-primary)]">{W.wheelCopy.chestReady(st.milestones[chest]!.at, st.milestones[chest]!.name)}</p>
                <button type="button" className={`${ui.btnPrimary} mt-2 w-full`} disabled={busy || pending !== null} onClick={() => void run('chest', () => openWheelChest(coreHttp, slug, st.milestones[chest]!.at).then(done))}>
                  {pending === 'chest' ? W.wheelCopy.working : `Mở ${st.milestones[chest]!.name}`}
                </button>
                {note('chest')}
              </>
            )}
          </div>
        )}
        {me && me.gifts.length > 0 && <GiftBag gifts={me.gifts} busy={pending === 'gift'} onTake={take} />}
        {!win && note('gift')}
        {!opening && event.rules.length > 0 && (
          <details className={card}>
            <summary className={`${h3} flex min-h-11 items-center`}>Thể lệ</summary>
            {event.rules.map((r) => (
              <p key={r} className="mt-2 text-sm text-[color:var(--color-text-secondary)]">{r}</p>
            ))}
          </details>
        )}
      </div>
    </main>
  );
}
