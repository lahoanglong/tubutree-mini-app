import { useEffect, useRef, useState } from 'react';
import { Page, useNavigate } from 'zmp-ui';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import type { WheelAttribution, WheelGift, WheelMission, WheelOutcome, WheelResult, WheelState } from '@tubutree/app-core/api/event-wheel';
import * as W from '@tubutree/app-core/commerce/event-wheel';
import { isWheelEntrySource } from '@tubutree/app-core/commerce/wheel-entry';
import * as FX from '@tubutree/app-core/commerce/wheel-fx';
import { WHEEL_CTA, wheelFacePalette, wheelSpinButton, wheelStageBackground, wheelSubline } from '@tubutree/app-core/commerce/wheel-face';
import { Volume2, VolumeX } from 'lucide-react';
import { coreHttp } from '../services/core-http';
import { isAllowedExternalUrl, openExternal, shareWebLink } from '../services/zmp-bridge';
import { useAuthStore } from '../store/auth';
import { haptic } from '../utils/haptic';
import { sfx, useSfxMuted } from '../utils/sfx';
import { GiftBag } from '../components/event-wheel/gift-bag';
import { WinArt } from '../components/event-wheel/win-art';
import { PrizeGlyph, PrizeMedallion, WheelFace } from '../components/event-wheel/wheel-face';
import { copyText } from '../utils/clipboard';
import { getSessionAttribution } from '../utils/entry-source';
import { getErrorMessage } from '../services/api';
import { useNotify } from '../hooks/use-notify';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { AuthPhaseView } from '../components/ui/auth-gate';
import { Button } from '../components/ui/button';
import { BottomSheet } from '../components/ui/bottom-sheet';
import { PageHeader } from '../components/ui/page-header';
import { EventQuestsPanel } from '../components/event-quests/quests-panel';

// Cùng một chunk lười với trang quay: tách riêng thì chunk dưới 2 KB và Rollup nhét nó vào gói đầu.
export { default as EventGiftCard } from '../components/event-wheel/gift-card';

const at = (slug: string) => `events/${encodeURIComponent(slug)}`;
const post = <T,>(path: string, body?: unknown) => coreHttp.post<T>(`/event-wheel/${path}`, body);
const mission = (slug: string, code: string, verb: string) => post<WheelState>(`missions/${encodeURIComponent(code)}/${verb}`, { slug });

/** Nguồn mở app của phiên (src, utm, mã giới thiệu) gửi kèm lượt quay và lệnh nhận quà; đi từ dòng trong app (`?src=` của `search`) thì `source` là màn đó. Trường trống bỏ đi. */
function wheelSource(search?: string): WheelAttribution {
  const src = new URLSearchParams(search).get('src');
  const a = getSessionAttribution();
  const out: WheelAttribution = { platform: 'miniapp' };
  if (src && isWheelEntrySource(src)) out.source = src;
  else if (a?.source) out.source = a.source;
  if (a?.campaign) out.campaign = a.campaign;
  if (a?.medium) out.medium = a.medium;
  if (a?.refCode) out.ref = a.refCode;
  return out;
}

const GO = { products: '/browse', checkin: '/loyalty' } as const;
const ZMP_USER_CANCEL = -2003;
// Style viết tay thay cho lớp Tailwind chỉ riêng trang này dùng: lớp mới nào cũng thêm luật vào CSS của gói đầu.
const card = { margin: '.75rem 1rem 0', borderRadius: '1rem', background: 'var(--color-bg-surface)', padding: '1rem' };
const row = 'flex items-center gap-3';
const tall = { minHeight: '3.5rem' };
const grow = { flex: 1 };
const sub = { display: 'block', color: 'var(--color-text-secondary)' };
const h2 = { margin: 0 };
const summary = 'flex min-h-11 items-center';
const top3 = { marginTop: '.75rem' };
const top2 = { marginTop: '.5rem' };
const canvas = { background: 'var(--color-bg-canvas)' };

export default function EventWheelPage({ path, search }: { path: string; search?: string }) {
  const phase = useAuthPhase();
  const navigate = useNavigate();
  const { notify } = useNotify();
  const [st, setSt] = useState<WheelState | null>(null);
  const [leftGifts, setLeftGifts] = useState<WheelGift[]>([]);
  const [error, setError] = useState('');
  const [angle, setAngle] = useState(0);
  const [busy, setBusy] = useState(false);
  const [win, setWin] = useState<WheelResult | null>(null);
  const [, tick] = useState(0);
  const loadedAt = useRef(0);
  const key = useRef<string | null>(null);
  const slug = st?.event.slug ?? '';
  const referralCode = useAuthStore((s) => s.user?.referralCode);
  const linkZalo = useAuthStore((s) => s.linkZalo);
  const muted = useSfxMuted();
  const wheelEl = useRef<HTMLDivElement>(null);
  const cta = useRef<HTMLButtonElement>(null);
  const pointer = useRef<SVGSVGElement>(null);
  const stopSpin = useRef<() => void>(() => undefined);
  const spinning = useRef(false);
  // Kim gõ: tiếng tách và kim bật nhẹ; nửa sau (vòng đã chậm) rung nhẹ qua zmp. Lúc quay nhanh đi qua vài múi mỗi khung hình nên chặn dày.
  const tickFx = useRef(
    FX.throttle(() => {
      sfx.play('tick');
      (pointer.current as { animate?: (k: Keyframe[], o: number) => unknown } | null)?.animate?.([{ transform: 'translateX(-50%) rotate(0)' }, { transform: 'translateX(-50%) rotate(-18deg)' }, { transform: 'translateX(-50%) rotate(0)' }], 120);
    }, 45),
  );
  const buzz = useRef(FX.throttle(() => haptic('light'), 120));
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
  const enter = (name: string) =>
    post<WheelState & { welcomeText: string }>(`${at(name)}/enter`).then((s) => {
      apply(s);
      if (s.welcomeText) notify({ text: s.welcomeText, type: 'success', duration: 5000 });
    });
  const reload = () => coreHttp.get<WheelState>(`/event-wheel/${at(slug)}`).then(apply);
  const fail = (e: unknown) => {
    const say = () => notify({ text: getErrorMessage(e), type: 'error' });
    // Sự kiện vừa bật bắt buộc Zalo lúc trang đang mở: tải lại để hiện nút nối Zalo.
    if (W.isNeedZaloError(e)) void reload().catch(say);
    else say();
  };
  const link = async () => {
    try {
      if (await linkZalo()) await enter(slug);
      else notify({ text: W.wheelCopy.linkZaloFailed, type: 'error' });
    } catch (e) {
      fail(e);
    }
  };
  const take = async (gift?: WheelGift) => {
    if (!gift) return;
    try {
      // Quà trúng đã tự vào giỏ: chỉ mở giỏ.
      if (gift.status !== 'IN_CART') await post(`gifts/${gift.id}/cart`, { ...wheelSource(search), on: true });
      navigate('/cart');
    } catch (e) {
      fail(e);
    }
  };

  useEffect(() => {
    if (phase !== 'authenticated') return;
    const named = path.startsWith('/su-kien/') ? decodeURIComponent(path.slice(9)) : null;
    setLeftGifts([]);
    // Vòng quay đóng (hết sự kiện, về nháp, cờ tắt): khách còn quà thì hiện Túi quà, không thì báo `text`.
    const closed = async (text: string) => {
      setLeftGifts((await coreHttp.get<{ gifts: WheelGift[] }>('/event-wheel/gifts')).gifts);
      setError(text);
    };
    (named ? Promise.resolve({ slug: named }) : coreHttp.get<{ slug: string | null }>('/event-wheel/active'))
      .then((r) => {
        if (!r.slug) return closed('Hiện chưa có sự kiện quay quà nào.');
        return enter(r.slug).catch((e: unknown) => {
          if (errorStatus(e) !== 404) throw e;
          return closed(getErrorMessage(e));
        });
      })
      .catch((e: unknown) => setError(e instanceof Error && !('response' in e) ? e.message : getErrorMessage(e)));
  }, [phase, path]);

  const waiting = st?.me?.groups.some((g) => g.items.some((m) => W.missionNow(m, Date.now() - loadedAt.current).kind === 'wait'));
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [waiting]);

  if (phase !== 'authenticated' || !st?.me) {
    return (
      <Page style={canvas}>
        <PageHeader title="Quay quà" />
        {phase !== 'authenticated' ? (
          <AuthPhaseView phase={phase} />
        ) : leftGifts.length > 0 ? (
          <GiftBag gifts={leftGifts} note={W.wheelCopy.giftsOnly} onTake={take} />
        ) : (
          <p role="status" className="text-center" style={card}>{error || 'Đang mở vòng quay…'}</p>
        )}
      </Page>
    );
  }

  const { me, prizes, event } = st;
  const theme = FX.wheelTheme(event.themeKey);
  const ended = !event.open && W.wheelEnded(event, Date.now());
  const moreMissions = me.groups.some((g) => g.items.some((m) => m.kind !== 'done'));
  const outOfTurns = event.open && !me.needsPhone && !me.needsZalo && me.tickets < 1 && !moreMissions;
  const done = (out: WheelOutcome) => {
    apply(out.state);
    setWin(out.result);
    setBusy(false);
    if (!FX.wheelCelebrates(out.result.type)) return;
    sfx.play('win');
    haptic('success');
  };
  const spin = async () => {
    // Hai lần chạm trong cùng một khung hình đều thấy `busy` cũ: chặn bằng ref, không thì hai hoạt ảnh và hai tiếng trúng.
    if (spinning.current) return;
    spinning.current = true;
    setBusy(true);
    key.current ??= W.newSpinKey();
    try {
      const out = await post<WheelOutcome>(`${at(slug)}/spin`, { ...wheelSource(search), key: key.current });
      key.current = null;
      const i = prizes.findIndex((p) => p.id === out.result.prizeId);
      const to = i >= 0 ? W.wheelStopAngle(angle, i, prizes.length) : angle;
      // Vẽ thẳng lên phần tử từng khung hình; state góc chỉ cập nhật lúc dừng để React không ghi đè giữa chừng.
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
            tick: (t) => {
              tickFx.current();
              if (t > 0.55) buzz.current();
            },
          });
      const timer = setTimeout(
        () => {
          spinning.current = false;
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
      spinning.current = false;
      // Mất mạng giữ nguyên khoá: bấm lại trả đúng kết quả lần trước thay vì trừ thêm lượt.
      if ((e as { response?: unknown }).response) key.current = null;
      fail(e);
      setBusy(false);
    }
  };
  const liveGift = (label: string) => me.gifts.find((g) => (g.status === 'AVAILABLE' || g.status === 'IN_CART') && g.label === label);
  const act = async (m: WheelMission, a: { kind: string }) => {
    try {
      if (a.kind === 'go') {
        // Mời bạn gửi link vòng quay trên web: trang Tài khoản của Mini App chia sẻ link Mini App, mà Mini App chưa phát hành.
        if (m.to === 'invite') {
          // Khách đóng share sheet (mã -2003) không phải lỗi: im lặng.
          return void (await shareWebLink(FX.wheelInviteUrl(slug, referralCode)).catch((e: unknown) => {
            if ((e as { code?: number } | null)?.code !== ZMP_USER_CANCEL) throw e;
          }));
        }
        return navigate(GO[m.to!]);
      }
      if (a.kind === 'claim') return apply(await mission(slug, m.code, 'claim'));
      if (a.kind !== 'open' || !m.url) return;
      // Chính sách Zalo cấm Mini App điều hướng ra trang ngoài: kênh ngoài Zalo chỉ chép link. Chép trước khi chờ máy chủ để còn nằm trong lần chạm.
      const inZalo = isAllowedExternalUrl(m.url);
      const copied = inZalo ? null : copyText(m.url);
      apply(await mission(slug, m.code, 'start'));
      if (copied === null) return void (await openExternal(m.url));
      notify(
        (await copied)
          ? { text: 'Đã sao chép link kênh. Bạn dán vào trình duyệt để theo dõi, rồi quay lại nhận lượt.', type: 'success', duration: 5000 }
          : { text: `Bạn mở ${m.url} trên trình duyệt để theo dõi, rồi quay lại nhận lượt.`, type: 'warning', duration: 8000 },
      );
    } catch (e) {
      fail(e);
    }
  };

  const top = st.milestones[st.milestones.length - 1]?.at ?? 0;
  const chest = st.milestones.findIndex((m) => !me.needsZalo && !m.opened && me.spins >= m.at);
  const btn = wheelSpinButton({ ended, open: event.open, tickets: me.tickets, moreMissions });
  const pal = wheelFacePalette(event.themeKey);
  const subline = wheelSubline(event);
  const winPrize = win ? prizes.find((p) => p.id === win.prizeId) : undefined;
  return (
    <Page style={{ ...canvas, paddingBottom: '2rem' }}>
      <PageHeader title="Quay quà" />
      <div className="relative text-center" style={{ ...card, padding: '1rem 1rem 1.5rem', overflow: 'hidden', background: wheelStageBackground(pal) }}>
        <button
          type="button"
          aria-label={FX.wheelFxCopy.sound}
          aria-pressed={!muted}
          className="absolute flex min-h-11 min-w-11 items-center justify-center"
          style={{ top: '.25rem', right: '.25rem', color: 'white' }}
          onClick={() => sfx.setMuted(!muted)}
        >
          {muted ? <VolumeX size={20} aria-hidden /> : <Volume2 size={20} aria-hidden />}
        </button>
        <h2 style={{ ...h2, padding: '0 2.5rem', color: pal.title, fontSize: '1.25rem', fontWeight: 800 }}>{event.title}</h2>
        {subline && <p style={{ margin: '.125rem 0 0', color: pal.sub, fontSize: '.75rem', lineHeight: '1rem' }}>{subline}</p>}
        <div style={{ margin: '1.25rem 0' }}>
          <WheelFace prizes={prizes} angle={angle} themeKey={event.themeKey} wheelRef={wheelEl} pointerRef={pointer} />
        </div>
        {!me.needsPhone && !me.needsZalo && (
          <button
            ref={cta}
            type="button"
            className="flex items-center justify-center"
            style={{
              flexDirection: 'column',
              margin: '0 auto',
              width: '100%',
              maxWidth: '20rem',
              minHeight: '3.5rem',
              padding: '.5rem 1.5rem',
              border: 0,
              borderRadius: '50rem',
              background: btn.enabled && !busy ? WHEEL_CTA.bg : WHEEL_CTA.off,
              boxShadow: btn.enabled && !busy ? WHEEL_CTA.shadow : WHEEL_CTA.offShadow,
              color: btn.enabled ? WHEEL_CTA.title : WHEEL_CTA.offText,
            }}
            disabled={!btn.enabled || busy}
            aria-busy={busy || undefined}
            aria-label={btn.sub ? `${btn.title}. ${btn.sub}` : btn.title}
            onClick={spin}
          >
            <b style={{ fontSize: btn.enabled ? '1.125rem' : '.875rem', fontWeight: btn.enabled ? 800 : 600, letterSpacing: btn.enabled ? '.04em' : undefined }}>{btn.title}</b>
            {btn.sub && <small style={{ marginTop: '.25rem', fontSize: '.75rem', fontWeight: 600, color: WHEEL_CTA.sub }}>{btn.sub}</small>}
          </button>
        )}
      </div>
      {ended && <p role="status" style={card}>{W.wheelCopy.ended(event)}</p>}
      {outOfTurns && <p role="status" style={card}>{W.wheelCopy.outOfTickets(event)}</p>}
      {me.needsZalo ? (
        <div style={card}>
          <p style={h2}>{W.wheelCopy.needZalo}</p>
          <Button fullWidth style={top3} onPress={link}>
            {W.wheelCopy.loginZalo}
          </Button>
        </div>
      ) : (
        me.needsPhone && <p style={card}>{W.wheelCopy.needPhone(event)}</p>
      )}
      {top > 0 && (
        <div style={card}>
          <strong>Đã quay {me.spins} lượt</strong>
          <div role="progressbar" aria-label="Tiến độ mở rương" aria-valuemin={0} aria-valuemax={top} aria-valuenow={Math.min(me.spins, top)} style={{ ...canvas, margin: '.625rem 0 .375rem', height: '.5rem', borderRadius: '.5rem', overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${Math.min(100, (me.spins / top) * 100)}%`, background: event.accent }} />
          </div>
          {st.milestones.map((m) => (
            <small key={m.at} style={sub}>
              {m.name}: quay {m.at} lượt{m.opened ? ' · đã mở' : ''}
            </small>
          ))}
          {chest >= 0 && (
            <>
              <p style={top3}>{W.wheelCopy.chestReady(st.milestones[chest]!.at, st.milestones[chest]!.name)}</p>
              <Button fullWidth style={top2} disabled={busy} onPress={() => post<WheelOutcome>(`${at(slug)}/chests/${st.milestones[chest]!.at}`).then(done, fail)}>
                Mở {st.milestones[chest]!.name}
              </Button>
            </>
          )}
        </div>
      )}
      {me.gifts.length > 0 && <GiftBag gifts={me.gifts} onTake={take} />}
      {!me.needsZalo && me.groups.map((g) => {
        const items = g.items.map((m) => {
          const a = W.missionNow(m, Date.now() - loadedAt.current);
          return (
            <div key={m.code} className={row} style={tall}>
              <span style={grow}>
                {m.title}
                <small style={sub}>{m.sub}</small>
              </span>
              <Button variant={a.kind === 'claim' ? 'primary' : 'secondary'} disabled={a.kind === 'done' || a.kind === 'wait' || !event.open} onPress={() => act(m, a)}>
                {a.kind === 'open' && m.url && !isAllowedExternalUrl(m.url) ? 'Chép link & Follow' : a.label}
              </Button>
            </div>
          );
        });
        return g.collapsed ? (
          <details key={g.title} style={card}>
            <summary className={summary}>{g.title}</summary>
            {items}
          </details>
        ) : (
          <div key={g.title} style={card}>
            <h3 style={h2}>{g.title}</h3>
            {items}
          </div>
        );
      })}
      {!me.needsZalo && <EventQuestsPanel slug={slug} onTickets={() => void reload().catch(() => undefined)} />}
      {event.rules.length > 0 && (
        <details style={card}>
          <summary className={summary}>Thể lệ</summary>
          {event.rules.map((r) => (
            <p key={r}>{r}</p>
          ))}
        </details>
      )}
      <BottomSheet
        open={!!win}
        onClose={() => setWin(null)}
        title={win?.label ?? ''}
        description={win?.line ?? ''}
        footer={
          <>
            <Button fullWidth size="lg" onPress={() => (win?.type === 'PHYSICAL_GIFT' ? take(liveGift(win.label)) : setWin(null))}>
              {win?.type !== 'PHYSICAL_GIFT' ? (me.tickets > 0 ? `Quay tiếp · còn ${me.tickets} lượt` : 'Quay tiếp') : liveGift(win.label)?.status === 'IN_CART' ? W.wheelCopy.viewCart : 'Nhận quà ngay'}
            </Button>
            {win && FX.wheelShareable(win.type) && (
              <Button
                fullWidth
                variant="secondary"
                style={top2}
                onPress={() =>
                  // Share sheet của Zalo gửi link trang sự kiện trên web (tubutree.com) kèm mã giới thiệu: Mini App chưa phát hành,
                  // bạn được mời bấm link Mini App sẽ không quay được.
                  shareWebLink(FX.wheelInviteUrl(slug, referralCode, undefined, win.id)).catch(() => undefined)
                }
              >
                {FX.wheelFxCopy.share}
              </Button>
            )}
          </>
        }
      >
        {win &&
          (FX.wheelCelebrates(win.type) ? (
            <WinArt
              key={win.id}
              imageUrl={win.imageUrl ?? winPrize?.imageUrl}
              theme={theme}
              glyph={
                win.type === 'PHYSICAL_GIFT' ? undefined : (
                  <svg viewBox="-26 -26 52 52" aria-hidden="true" style={{ width: '100%', height: '100%' }}>
                    <PrizeGlyph type={win.type} r={24} id="wf-win" />
                  </svg>
                )
              }
            />
          ) : (
            <PrizeMedallion type={win.type} />
          ))}
      </BottomSheet>
    </Page>
  );
}
