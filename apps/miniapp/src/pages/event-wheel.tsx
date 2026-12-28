import { useEffect, useRef, useState } from 'react';
import { Page, useNavigate } from 'zmp-ui';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import type { WheelAttribution, WheelGift, WheelMission, WheelOutcome, WheelResult, WheelState } from '@tubutree/app-core/api/event-wheel';
import * as W from '@tubutree/app-core/commerce/event-wheel';
import { isWheelEntrySource } from '@tubutree/app-core/commerce/wheel-entry';
import * as FX from '@tubutree/app-core/commerce/wheel-fx';
import { runSpin, spinFailure } from '@tubutree/app-core/commerce/wheel-spin';
import { WHEEL_CTA, wheelFacePalette, wheelSpinButton, wheelStageBackground, wheelSubline } from '@tubutree/app-core/commerce/wheel-face';
import { isMapsMission, mapsStoreUrl, taskProgress, wheelTaskCopy, wheelTasks } from '@tubutree/app-core/commerce/wheel-tasks';
import { TaskList, taskButtonStyle } from '../components/event-wheel/task-row';
import { Volume2, VolumeX } from 'lucide-react';
import { coreHttp } from '../services/core-http';
import { isAllowedExternalUrl, openExternal, shareWebLink } from '../services/zmp-bridge';
import { useAuthStore } from '../store/auth';
import { haptic } from '../utils/haptic';
import { serverNow } from '../utils/server-clock';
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
  const [say, setSay] = useState<{ text: string; retry?: boolean } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [questsMore, setQuestsMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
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
  const missions = useRef<HTMLDivElement>(null);
  const phoneCard = useRef<HTMLParagraphElement>(null);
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
  /** Một việc chờ máy chủ: nút của `at` hiện vòng chờ, lỗi báo bằng toast, đang chờ việc khác thì bỏ qua. */
  const working = useRef(false);
  const run = async (at: string, job: () => Promise<unknown>) => {
    if (working.current) return;
    working.current = true;
    setPending(at);
    try {
      await job();
    } catch (e) {
      fail(e);
    } finally {
      working.current = false;
      setPending(null);
    }
  };
  const link = () =>
    run('zalo', async () => {
      if (await linkZalo()) await enter(slug);
      else notify({ text: W.wheelCopy.linkZaloFailed, type: 'error' });
    });
  const take = (gift?: WheelGift) => {
    if (!gift) return setWin(null);
    return run('gift', async () => {
      // Quà trúng đã tự vào giỏ: chỉ mở giỏ.
      if (gift.status !== 'IN_CART') await post(`gifts/${gift.id}/cart`, { ...wheelSource(search), on: true });
      navigate('/cart');
    });
  };

  useEffect(() => {
    if (phase !== 'authenticated') return;
    const named = path.startsWith('/su-kien/') ? decodeURIComponent(path.slice(9)) : null;
    setLeftGifts([]);
    setError('');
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
  }, [phase, path, attempt]);

  const waiting = st?.me?.groups.some((g) => g.items.some((m) => W.missionNow(m, Date.now() - loadedAt.current).kind === 'wait'));
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [waiting]);

  // Sự kiện hết giờ khi màn đang mở: hỏi lại máy chủ để thôi mời quay. Đang quay thì chờ, kết quả lượt quay mang trạng thái mới.
  const [recheck, setRecheck] = useState(0);
  useEffect(() => {
    const wait = st ? W.wheelRecheckDelay(st.event, serverNow()) : null;
    if (!st || wait === null) return;
    let alive = true;
    const again = () => alive && setRecheck((n) => n + 1);
    const t = setTimeout(() => {
      if (spinning.current || working.current) return again();
      coreHttp.get<WheelState>(`/event-wheel/${at(st.event.slug)}`).then((next) => {
        if (!alive) return;
        if (spinning.current || working.current) return again();
        const merged = W.wheelRechecked(st, next);
        if (merged === next) loadedAt.current = Date.now();
        setSt(merged);
      }, (e: unknown) => {
        if (!alive || errorStatus(e) !== 404 || spinning.current || working.current) return again();
        // Sự kiện bị tắt hẳn: đi lại đường mở màn để ra màn đã đóng (còn quà thì hiện Túi quà).
        setSt(null);
        setAttempt((n) => n + 1);
      });
    }, wait);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [st, recheck]);

  if (phase !== 'authenticated' || !st?.me) {
    return (
      <Page style={canvas}>
        <PageHeader title="Quay quà" />
        {phase !== 'authenticated' ? (
          <AuthPhaseView phase={phase} />
        ) : leftGifts.length > 0 ? (
          <GiftBag gifts={leftGifts} note={W.wheelCopy.giftsOnly} onTake={take} />
        ) : (
          <div className="text-center" style={card}>
            <p role="status" style={h2}>{error || 'Đang mở vòng quay…'}</p>
            {error && (
              <div className="flex items-center justify-center gap-3" style={top3}>
                <Button variant="secondary" onPress={() => setAttempt((n) => n + 1)}>
                  {W.wheelCopy.retry}
                </Button>
                <Button variant="secondary" onPress={() => navigate(GO.products)}>
                  {W.wheelCopy.viewProducts}
                </Button>
              </div>
            )}
          </div>
        )}
      </Page>
    );
  }

  const { prizes, event } = st;
  const theme = FX.wheelTheme(event.themeKey);
  const ended = W.wheelOver(event, serverNow());
  // Đã kết thúc thì không mời thêm số hay nối Zalo để lấy lượt nữa; quà đã trúng vẫn nhận được.
  const me = ended ? { ...st.me, needsZalo: false, needsPhone: false } : st.me;
  const moreMissions = questsMore || me.groups.some((g) => g.items.some((m) => m.kind !== 'done'));
  const outOfTurns = event.open && !me.needsPhone && !me.needsZalo && me.tickets < 1 && !moreMissions;
  const done = (out: WheelOutcome) => {
    apply(out.state);
    setWin(out.result);
    setBusy(false);
    if (!FX.wheelCelebrates(out.result.type)) return;
    sfx.play('win');
    haptic('success');
  };
  const spin = () => {
    // Hai lần chạm trong cùng một khung hình đều thấy `busy` cũ: chặn bằng ref, không thì hai hoạt ảnh và hai tiếng trúng.
    if (spinning.current) return;
    spinning.current = true;
    setBusy(true);
    setSay(null);
    const spinKey = (key.current ??= W.newSpinKey());
    stopSpin.current();
    stopSpin.current = runSpin({
      from: angle,
      prizes,
      ask: () => post<WheelOutcome>(`${at(slug)}/spin`, { ...wheelSource(search), key: spinKey }),
      // Vẽ thẳng lên phần tử từng khung hình; state góc chỉ cập nhật lúc dừng để React không ghi đè giữa chừng.
      frame: (d) => {
        if (wheelEl.current) wheelEl.current.style.transform = `rotate(${d}deg)`;
      },
      tick: (t) => {
        tickFx.current();
        if (t > 0.55) buzz.current();
      },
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
        if (W.isNeedZaloError(e)) return fail(e);
        const f = spinFailure(e, getErrorMessage);
        setSay(f);
        // Máy chủ từ chối (hết lượt ở máy khác, sự kiện vừa đóng): số lượt trên màn đã cũ.
        if (!f.retry) void reload().catch(() => undefined);
      },
    });
  };
  const liveGift = (label: string) => me.gifts.find((g) => (g.status === 'AVAILABLE' || g.status === 'IN_CART') && g.label === label);
  const act = (m: WheelMission, a: { kind: string }) => {
    if (a.kind === 'go' && m.to !== 'invite') return navigate(GO[m.to!]);
    return run(m.code, async () => {
      if (a.kind === 'go') {
        // Mời bạn gửi link vòng quay trên web: trang Tài khoản của Mini App chia sẻ link Mini App, mà Mini App chưa phát hành.
        // Khách đóng share sheet (mã -2003) không phải lỗi: im lặng.
        return void (await shareWebLink(FX.wheelInviteUrl(slug, referralCode)).catch((e: unknown) => {
          if ((e as { code?: number } | null)?.code !== ZMP_USER_CANCEL) throw e;
        }));
      }
      if (a.kind === 'claim') {
        const next = await mission(slug, m.code, 'claim');
        apply(next);
        return notify({ text: W.wheelCopy.claimed((next.me?.tickets ?? 0) - me.tickets), type: 'success' });
      }
      if (a.kind !== 'open' || !m.url) return;
      // Chính sách Zalo cấm Mini App điều hướng ra trang ngoài: kênh ngoài Zalo chỉ chép link. Chép trước khi chờ máy chủ để còn nằm trong lần chạm.
      const inZalo = isAllowedExternalUrl(m.url);
      const copied = inZalo ? null : copyText(m.url);
      apply(await mission(slug, m.code, 'start'));
      if (copied === null) return void (await openExternal(m.url));
      const why = isMapsMission(m.code) ? 'ghé Tubu Tree trên Google Maps' : 'theo dõi';
      notify(
        (await copied)
          ? { text: `Đã sao chép link kênh. Bạn dán vào trình duyệt để ${why}, rồi quay lại nhận lượt.`, type: 'success', duration: 5000 }
          : { text: `Bạn mở ${m.url} trên trình duyệt để ${why}, rồi quay lại nhận lượt.`, type: 'warning', duration: 8000 },
      );
    });
  };

  const top = st.milestones[st.milestones.length - 1]?.at ?? 0;
  const chest = st.milestones.findIndex((m) => !ended && !me.needsZalo && !m.opened && me.spins >= m.at);
  const btn = wheelSpinButton({ ended, open: event.open, tickets: me.tickets, moreMissions, busy });
  const show = (el: HTMLElement | null) => el?.scrollIntoView?.({ behavior: FX.prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  /** Chạm vào vòng hay chữ QUAY làm đúng việc của nút chính ở trạng thái đó; không có việc thì nói lý do. */
  const press = () => {
    if (busy) return;
    if (me.needsZalo) return void link();
    if (me.needsPhone) return show(phoneCard.current);
    if (btn.action === 'spin') return spin();
    if (btn.action === 'missions') return show(missions.current);
    setSay({ text: ended ? W.wheelCopy.ended(event) : btn.title });
  };
  const tasks = wheelTasks(me.groups, Date.now() - loadedAt.current);
  const progress = taskProgress(tasks);
  const storeUrl = mapsStoreUrl(me.groups);
  const copyStore = async () => {
    if (!storeUrl) return;
    notify((await copyText(storeUrl)) ? { text: 'Đã sao chép link. Bạn dán vào trình duyệt để xem.', type: 'success' } : { text: `Bạn mở ${storeUrl} trên trình duyệt.`, type: 'warning', duration: 8000 });
  };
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
          <WheelFace prizes={prizes} angle={angle} themeKey={event.themeKey} wheelRef={wheelEl} pointerRef={pointer} onPress={press} />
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
              background: btn.action ? WHEEL_CTA.bg : WHEEL_CTA.off,
              boxShadow: btn.action ? WHEEL_CTA.shadow : WHEEL_CTA.offShadow,
              color: btn.action ? WHEEL_CTA.title : WHEEL_CTA.offText,
            }}
            disabled={!btn.action}
            aria-busy={busy || undefined}
            aria-label={btn.sub ? `${btn.title}. ${btn.sub}` : btn.title}
            onClick={press}
          >
            <b style={btn.action === 'spin' ? { fontSize: '1.125rem', fontWeight: 800, letterSpacing: '.04em' } : { fontSize: '.875rem', fontWeight: 600 }}>{btn.title}</b>
            {btn.sub && <small style={{ marginTop: '.25rem', fontSize: '.75rem', fontWeight: 600, color: WHEEL_CTA.sub }}>{btn.sub}</small>}
          </button>
        )}
        {say && (
          <div role="alert" style={{ margin: '1rem auto 0', maxWidth: '20rem', borderRadius: '.75rem', background: 'var(--color-bg-surface)', padding: '.75rem' }}>
            {say.text}
            {say.retry && (
              <Button fullWidth variant="secondary" style={top2} onPress={spin}>
                {W.wheelCopy.retry}
              </Button>
            )}
          </div>
        )}
      </div>
      {(ended || outOfTurns) && (
        <div style={card}>
          <p role="status">{ended ? W.wheelCopy.ended(event) : W.wheelCopy.outOfTickets(event)}</p>
          <Button fullWidth variant="secondary" style={top3} onPress={() => navigate(GO.products)}>
            {W.wheelCopy.viewProducts}
          </Button>
        </div>
      )}
      {me.needsZalo ? (
        <div style={card}>
          <p style={h2}>{W.wheelCopy.needZalo}</p>
          <Button fullWidth style={top3} loading={pending === 'zalo'} onPress={link}>
            {W.wheelCopy.loginZalo}
          </Button>
        </div>
      ) : (
        me.needsPhone && <p ref={phoneCard} style={card}>{W.wheelCopy.needPhone(event)}</p>
      )}
      {!me.needsZalo && (
        <div ref={missions}>
          {tasks.length > 0 && (
            <section aria-label={wheelTaskCopy.title} style={card}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '.5rem' }}>
                <h3 style={h2}>{wheelTaskCopy.title}</h3>
                <small style={sub}>{progress.text}</small>
              </div>
              <div aria-hidden="true" style={{ ...canvas, margin: '.5rem 0 .25rem', height: '.375rem', borderRadius: '.375rem', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${(progress.done / progress.total) * 100}%`, background: 'var(--color-action-primary-bg)' }} />
              </div>
              <TaskList
                items={tasks.map((t) => {
                  const m = t.mission;
                  const label = t.kind === 'open' && m.url && !isAllowedExternalUrl(m.url) ? wheelTaskCopy.copyLink : t.button;
                  return {
                    key: t.code,
                    done: t.kind === 'done',
                    ready: t.kind === 'claim',
                    doneLabel: t.button,
                    row: {
                      channel: t.channel,
                      name: t.name,
                      reward: t.reward,
                      children: (
                        <Button variant={t.kind === 'claim' ? 'primary' : 'secondary'} style={taskButtonStyle} aria-label={label + t.aria.slice(t.button.length)} disabled={t.kind === 'wait' || !event.open || busy || (pending !== null && pending !== t.code)} loading={pending === t.code} onPress={() => act(m, { kind: t.kind })}>
                          {label}
                        </Button>
                      ),
                    },
                  };
                })}
              />
            </section>
          )}
          {storeUrl && (
            <div style={card}>
              <h3 style={h2}>{wheelTaskCopy.mapsTitle}</h3>
              <small style={sub}>{wheelTaskCopy.mapsNote}</small>
              <Button fullWidth variant="secondary" style={top3} onPress={copyStore}>
                {wheelTaskCopy.mapsStoreCopy}
              </Button>
            </div>
          )}
          {!ended && <EventQuestsPanel slug={slug} onMore={setQuestsMore} onTickets={() => void reload().catch(() => undefined)} />}
        </div>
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
              <Button fullWidth style={top2} disabled={busy} loading={pending === 'chest'} onPress={() => run('chest', () => post<WheelOutcome>(`${at(slug)}/chests/${st.milestones[chest]!.at}`).then(done))}>
                Mở {st.milestones[chest]!.name}
              </Button>
            </>
          )}
        </div>
      )}
      {me.gifts.length > 0 && <GiftBag gifts={me.gifts} onTake={take} />}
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
            <Button fullWidth size="lg" loading={pending === 'gift'} onPress={() => (win?.type === 'PHYSICAL_GIFT' ? take(liveGift(win.label)) : setWin(null))}>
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
