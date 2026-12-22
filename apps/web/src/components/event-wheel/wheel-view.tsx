'use client';

import { useEffect, useRef, useState } from 'react';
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
import * as W from '@tubutree/app-core/commerce/event-wheel';
import { isWheelEntrySource } from '@tubutree/app-core/commerce/wheel-entry';
import * as FX from '@tubutree/app-core/commerce/wheel-fx';
import { WHEEL_CTA, wheelFacePalette, wheelSpinButton, wheelStageBackground, wheelSubline } from '@tubutree/app-core/commerce/wheel-face';
import { Volume2, VolumeX } from 'lucide-react';
import { coreHttp } from '@/lib/core-http';
import { useOptionalAuth } from '@/lib/auth-context';
import { sfx, useSfxMuted } from '@/lib/sfx';
import { GiftBag } from './gift-bag';
import { WinArt, WinShare } from './win-reveal';
import { PrizeGlyph, PrizeMedallion, WheelFace } from './wheel-face';
import { useAuthPhase } from '@/lib/auth-phase';
import { useAuth } from '@/lib/auth-context';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { usePublicConfig } from '@/lib/use-public-config';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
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
const h3 = 'font-semibold text-[color:var(--color-text-primary)]';

export function EventWheelView({ slug: named }: { slug?: string }) {
  const phase = useAuthPhase();
  const router = useRouter();
  const cfg = usePublicConfig();
  const { startZaloLink } = useAuth();
  const from = useRef<WheelAttribution>({ platform: 'web' });
  const [st, setSt] = useState<WheelState | null>(null);
  const [leftGifts, setLeftGifts] = useState<WheelGift[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [angle, setAngle] = useState(0);
  const [busy, setBusy] = useState(false);
  const [win, setWin] = useState<WheelResult | null>(null);
  const [, tick] = useState(0);
  const loadedAt = useRef(0);
  const key = useRef<string | null>(null);
  const slug = st?.event.slug ?? '';
  const referralCode = useOptionalAuth()?.user?.referralCode;
  const wheelEl = useRef<HTMLDivElement>(null);
  const cta = useRef<HTMLButtonElement>(null);
  const pointer = useRef<SVGSVGElement>(null);
  const stopSpin = useRef<() => void>(() => undefined);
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

  // Nút quay rung nhẹ mỗi vài giây khi còn lượt, để khách thấy nên bấm. Giảm chuyển động thì đứng yên.
  const shake = !!st?.me && st.me.tickets > 0 && st.event.open && !busy;
  useEffect(() => {
    const el = cta.current;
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
  const fail = (e: unknown) => setNotice(actionErrorText(e));
  const take = async (gift?: WheelGift) => {
    if (!gift) return;
    try {
      // Quà trúng đã tự vào giỏ: chỉ mở giỏ.
      if (gift.status !== 'IN_CART') await setWheelGiftInCart(coreHttp, gift.id, true, from.current);
      router.push('/gio-hang');
    } catch (e) {
      fail(e);
    }
  };

  useEffect(() => {
    from.current = wheelSource();
  }, []);

  useEffect(() => {
    if (phase !== 'authenticated' && phase !== 'guest') return;
    let alive = true;
    setLeftGifts([]);
    // Vòng quay đóng (hết sự kiện, về nháp, cờ tắt): khách còn quà thì hiện Túi quà, không thì báo `text`.
    const closed = async (text: string) => {
      const gifts = phase === 'guest' ? [] : (await fetchWheelGifts(coreHttp)).gifts;
      if (!alive) return;
      setLeftGifts(gifts);
      setError(text);
    };
    (named ? Promise.resolve({ slug: named }) : fetchActiveWheel(coreHttp))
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
  }, [phase, named]);

  const waiting = st?.me?.groups.some((g) => g.items.some((m) => W.missionNow(m, Date.now() - loadedAt.current).kind === 'wait'));
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [waiting]);

  const header = <PageHeader title="Quay quà" parentHref="/" />;
  const returnTo = named ? `/su-kien/${named}` : '/quay-qua';
  const guest = phase === 'guest';
  if (phase === 'loading' || phase === 'unavailable' || !st || (!guest && !st.me)) {
    return (
      <main className={`${PAGE_WIDE} pb-8`}>
        {header}
        {phase === 'loading' ? (
          <AuthLoading />
        ) : phase === 'unavailable' ? (
          <SessionUnavailable />
        ) : !guest && leftGifts.length > 0 ? (
          <div className="mx-auto max-w-xl px-4 md:px-0">
            {notice && <p role="status" className={`${card} text-sm text-[color:var(--color-text-primary)]`}>{notice}</p>}
            <GiftBag gifts={leftGifts} note={W.wheelCopy.giftsOnly} onTake={(g) => void take(g)} />
          </div>
        ) : (
          <p role="status" className={`${card} text-center`}>{error || 'Đang mở vòng quay…'}</p>
        )}
      </main>
    );
  }

  const { prizes, event } = st;
  const theme = FX.wheelTheme(event.themeKey);
  const me = guest ? null : st.me;
  const ended = !event.open && W.wheelEnded(event, Date.now());
  const moreMissions = !!me?.groups.some((g) => g.items.some((m) => m.kind !== 'done'));
  const outOfTurns = !!me && event.open && !me.needsPhone && !me.needsZalo && me.tickets < 1 && !moreMissions;
  const done = (out: WheelOutcome) => {
    apply(out.state);
    setWin(out.result);
    setBusy(false);
    if (!FX.wheelCelebrates(out.result.type)) return;
    sfx.play('win');
    navigator.vibrate?.([20, 60, 30]);
  };
  const spin = async () => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    key.current ??= W.newSpinKey();
    try {
      const out = await spinWheel(coreHttp, slug, key.current, from.current);
      key.current = null;
      const i = prizes.findIndex((p) => p.id === out.result.prizeId);
      const to = i >= 0 ? W.wheelStopAngle(angle, i, prizes.length) : angle;
      // Vòng quay vẽ thẳng lên phần tử từng khung hình; state góc chỉ cập nhật lúc dừng để React không ghi đè giữa chừng.
      stopSpin.current();
      const still = FX.prefersReducedMotion();
      const stopAnim = still
        ? (setAngle(to), () => undefined)
        : FX.animateSpin({
            from: angle,
            to,
            n: prizes.length,
            ms: W.WHEEL_SPIN_MS,
            start: performance.now(),
            frame: (d) => {
              if (wheelEl.current) wheelEl.current.style.transform = `rotate(${d}deg)`;
            },
            tick: (t) => onTick.current(t),
          });
      const timer = setTimeout(
        () => {
          setAngle(to);
          done(out);
        },
        still ? FX.WHEEL_STILL_MS : W.WHEEL_SPIN_MS,
      );
      // Rời trang giữa lúc quay: dừng cả hoạt ảnh lẫn hẹn giờ, để trang khác không kêu tiếng trúng hay rung.
      stopSpin.current = () => {
        stopAnim();
        clearTimeout(timer);
      };
    } catch (e) {
      // Mất mạng giữ nguyên khoá: bấm lại trả đúng kết quả lần trước thay vì trừ thêm lượt.
      if ((e as { status?: number }).status) key.current = null;
      fail(e);
      setBusy(false);
    }
  };
  const liveGift = (label: string) => me?.gifts.find((g) => (g.status === 'AVAILABLE' || g.status === 'IN_CART') && g.label === label);
  const act = async (m: WheelMission, a: { kind: string }) => {
    setNotice('');
    try {
      if (a.kind === 'go') return router.push(GO[m.to!]);
      if (a.kind === 'claim') return apply(await claimWheelMission(coreHttp, slug, m.code));
      if (a.kind !== 'open' || !m.url?.startsWith('https://')) return;
      // Mở trước khi chờ máy chủ: trình duyệt chặn cửa sổ mới nếu không còn nằm trong lần bấm của khách.
      window.open(m.url, '_blank', 'noopener,noreferrer');
      apply(await startWheelMission(coreHttp, slug, m.code));
    } catch (e) {
      fail(e);
    }
  };

  const top = st.milestones[st.milestones.length - 1]?.at ?? 0;
  const chest = me ? st.milestones.findIndex((m) => !m.opened && me.spins >= m.at) : -1;
  const btn = wheelSpinButton({ ended, open: event.open, tickets: me?.tickets ?? 0, moreMissions });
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
            <WheelFace prizes={prizes} angle={angle} themeKey={event.themeKey} wheelRef={wheelEl} pointerRef={pointer} />
          </div>
          {me && !me.needsPhone && !me.needsZalo && (
            <button
              ref={cta}
              type="button"
              className="mx-auto flex min-h-14 w-full max-w-xs flex-col items-center justify-center rounded-full px-6 py-2"
              style={{ background: btn.enabled && !busy ? WHEEL_CTA.bg : WHEEL_CTA.off, boxShadow: btn.enabled && !busy ? WHEEL_CTA.shadow : WHEEL_CTA.offShadow, color: btn.enabled ? WHEEL_CTA.title : WHEEL_CTA.offText }}
              disabled={!btn.enabled || busy}
              aria-busy={busy || undefined}
              aria-label={btn.sub ? `${btn.title}. ${btn.sub}` : btn.title}
              onClick={spin}
            >
              <b className={btn.enabled ? 'text-lg font-extrabold tracking-wide' : 'text-sm font-semibold'}>{btn.title}</b>
              {btn.sub && <small className="mt-1 text-caption font-semibold" style={{ color: WHEEL_CTA.sub }}>{btn.sub}</small>}
            </button>
          )}
        </div>
        {ended && <p role="status" className={`${card} text-sm text-[color:var(--color-text-primary)]`}>{W.wheelCopy.ended(event)}</p>}
        {outOfTurns && <p role="status" className={`${card} text-sm text-[color:var(--color-text-primary)]`}>{W.wheelCopy.outOfTickets(event)}</p>}
        {!me && (
          <div className={card}>
            <LoginRequired message={W.wheelCopy.guest(event)} returnTo={returnTo} />
          </div>
        )}
        {me?.needsZalo && !me.needsPhone && (
          <div className={card}>
            <p className="text-sm text-[color:var(--color-text-primary)]">{W.wheelCopy.needZalo}</p>
            {/* Đăng nhập Zalo trên web chờ Zalo duyệt ứng dụng (cờ auth.zalo_link_public): cờ tắt thì chỉ báo chữ. */}
            {cfg.zaloLinkPublic === true && (
              <button type="button" className={`${ui.btnPrimary} mt-3 w-full`} onClick={() => void startZaloLink(returnTo).catch(fail)}>
                {W.wheelCopy.loginZalo}
              </button>
            )}
          </div>
        )}
        {me?.needsPhone && (
          <div className={card}>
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
                    .catch(fail)
                }
              />
            )}
          </div>
        )}
        {!me && (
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
              <button type="button" autoFocus className={`${ui.btnPrimary} mt-4 w-full`} onClick={() => (win.type === 'PHYSICAL_GIFT' ? void take(liveGift(win.label)) : setWin(null))}>
                {win.type !== 'PHYSICAL_GIFT' ? (me && me.tickets > 0 ? `Quay tiếp · còn ${me.tickets} lượt` : 'Quay tiếp') : winInCart ? W.wheelCopy.viewCart : 'Nhận quà ngay'}
              </button>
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
                <button type="button" className={`${ui.btnPrimary} mt-2 w-full`} disabled={busy} onClick={() => void openWheelChest(coreHttp, slug, st.milestones[chest]!.at).then(done, fail)}>
                  Mở {st.milestones[chest]!.name}
                </button>
              </>
            )}
          </div>
        )}
        {me && me.gifts.length > 0 && <GiftBag gifts={me.gifts} onTake={(g) => void take(g)} />}
        {me?.groups.map((g) => {
          const items = g.items.map((m) => {
            const a = W.missionNow(m, Date.now() - loadedAt.current);
            return (
              <div key={m.code} className={row}>
                <span className="flex-1">
                  {m.title}
                  <small className={sub}>{m.sub}</small>
                </span>
                <button type="button" className={a.kind === 'claim' ? ui.btnPrimary : ui.btnSecondary} disabled={a.kind === 'done' || a.kind === 'wait' || !event.open} onClick={() => void act(m, a)}>
                  {a.label}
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
        {me && <EventQuestsPanel slug={slug} onTickets={() => void fetchWheel(coreHttp, slug).then(apply).catch(() => undefined)} />}
        {event.rules.length > 0 && (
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
