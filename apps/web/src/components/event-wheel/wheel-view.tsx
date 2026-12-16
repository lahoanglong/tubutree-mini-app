'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  claimWheelMission,
  enterWheel,
  fetchActiveWheel,
  openWheelChest,
  setWheelGiftInCart,
  spinWheel,
  startWheelMission,
  type WheelMission,
  type WheelOutcome,
  type WheelResult,
  type WheelState,
} from '@tubutree/app-core/api/event-wheel';
import * as W from '@tubutree/app-core/commerce/event-wheel';
import { coreHttp } from '@/lib/core-http';
import { useAuthPhase } from '@/lib/auth-phase';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { PageHeader } from '@/components/ui/page-header';
import { PAGE_WIDE } from '@/lib/page-frame';

const GO = { products: '/san-pham', checkin: '/tai-khoan/diem-xanh', invite: '/tai-khoan' };
const card = 'mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
const row = 'flex min-h-14 items-center gap-3';
const sub = 'block text-caption text-[color:var(--color-text-secondary)]';
const h3 = 'font-semibold text-[color:var(--color-text-primary)]';

export function EventWheelView({ slug: named }: { slug?: string }) {
  const phase = useAuthPhase();
  const router = useRouter();
  const [st, setSt] = useState<WheelState | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [angle, setAngle] = useState(0);
  const [busy, setBusy] = useState(false);
  const [win, setWin] = useState<WheelResult | null>(null);
  const [, tick] = useState(0);
  const loadedAt = useRef(0);
  const key = useRef<string | null>(null);
  const slug = st?.event.slug ?? '';

  const apply = (next: WheelState) => {
    loadedAt.current = Date.now();
    setSt(next);
  };
  const fail = (e: unknown) => setNotice(actionErrorText(e));

  useEffect(() => {
    if (phase !== 'authenticated') return;
    let alive = true;
    (named ? Promise.resolve({ slug: named }) : fetchActiveWheel(coreHttp))
      .then(async (r) => {
        if (!r.slug) {
          if (alive) setError('Hiện chưa có sự kiện quay quà nào.');
          return;
        }
        const s = await enterWheel(coreHttp, r.slug);
        if (!alive) return;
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
  if (phase !== 'authenticated' || !st?.me) {
    return (
      <main className={`${PAGE_WIDE} pb-8`}>
        {header}
        {phase === 'loading' ? (
          <AuthLoading />
        ) : phase === 'unavailable' ? (
          <SessionUnavailable />
        ) : phase !== 'authenticated' ? (
          <LoginRequired message="Đăng nhập để nhận lượt quay quà." returnTo={named ? `/su-kien/${named}` : '/quay-qua'} />
        ) : (
          <p role="status" className={`${card} text-center`}>{error || 'Đang mở vòng quay…'}</p>
        )}
      </main>
    );
  }

  const { me, prizes, event } = st;
  const done = (out: WheelOutcome) => {
    apply(out.state);
    setWin(out.result);
    setBusy(false);
  };
  const spin = async () => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    key.current ??= W.newSpinKey();
    try {
      const out = await spinWheel(coreHttp, slug, key.current);
      key.current = null;
      const i = prizes.findIndex((p) => p.id === out.result.prizeId);
      if (i >= 0) setAngle((a) => W.wheelStopAngle(a, i, prizes.length));
      setTimeout(() => done(out), W.WHEEL_SPIN_MS);
    } catch (e) {
      // Mất mạng giữ nguyên khoá: bấm lại trả đúng kết quả lần trước thay vì trừ thêm lượt.
      if ((e as { status?: number }).status) key.current = null;
      fail(e);
      setBusy(false);
    }
  };
  const take = async (label: string) => {
    const gift = me.gifts.find((g) => (g.status === 'AVAILABLE' || g.status === 'IN_CART') && g.label === label);
    if (!gift) return;
    try {
      await setWheelGiftInCart(coreHttp, gift.id, true);
      router.push('/gio-hang');
    } catch (e) {
      fail(e);
    }
  };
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
  const chest = st.milestones.findIndex((m) => !m.opened && me.spins >= m.at);
  return (
    <main className={`${PAGE_WIDE} pb-8`}>
      {header}
      <div className="mx-auto max-w-xl px-4 md:px-0">
        {notice && (
          <p role="status" className="mt-3 rounded-xl bg-[var(--color-bg-surface)] p-3 text-sm text-[color:var(--color-text-primary)]">
            {notice}
          </p>
        )}
        <div className="mt-3 rounded-2xl p-4 text-center text-white" style={{ background: event.hero }}>
          <h2 className="font-display text-lg font-semibold">{event.title}</h2>
          <div className="relative mx-auto mb-4 mt-5 w-full max-w-72">
            <svg
              viewBox="-100 -100 200 200"
              aria-hidden="true"
              data-testid="wheel"
              className="block w-full will-change-transform motion-reduce:!transition-none"
              style={{ transform: `rotate(${angle}deg)`, transition: `transform ${W.WHEEL_SPIN_MS}ms ${W.WHEEL_EASING}` }}
            >
              {prizes.map((p) => (
                <g key={p.id}>
                  <path d={p.d} fill={p.fill} stroke="white" />
                  <text transform={W.wheelLabelPlacement(p.angle).transform} textAnchor={W.wheelLabelPlacement(p.angle).anchor} dominantBaseline="middle" fill="white" fontSize="8">
                    {p.text}
                  </text>
                </g>
              ))}
              <circle r="15" fill="white" />
            </svg>
            <svg viewBox="0 0 20 24" aria-hidden="true" className="absolute -top-2.5 left-1/2 w-6 -translate-x-1/2">
              <path d="M10 24 0 0h20Z" fill="white" stroke={event.hero} />
            </svg>
          </div>
          <button type="button" className={`${ui.btnSecondary} w-full`} disabled={!event.open || me.tickets < 1 || busy} aria-busy={busy || undefined} onClick={spin}>
            {!event.open ? 'Sự kiện chưa mở' : me.tickets > 0 ? `Quay (còn ${me.tickets} lượt)` : 'Hết lượt, làm nhiệm vụ để quay tiếp'}
          </button>
        </div>
        {win && (
          <div role="dialog" aria-modal="true" aria-labelledby="wheel-win" className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center" onClick={() => setWin(null)}>
            <div className="w-full max-w-md rounded-t-2xl bg-[var(--color-bg-surface)] p-5 text-center md:rounded-2xl" onClick={(e) => e.stopPropagation()}>
              <h3 id="wheel-win" className="font-display text-lg font-semibold text-[color:var(--color-text-primary)]">{win.label}</h3>
              <p className="mt-1 text-sm text-[color:var(--color-text-secondary)]">{win.line}</p>
              <button type="button" autoFocus className={`${ui.btnPrimary} mt-4 w-full`} onClick={() => (win.type === 'PHYSICAL_GIFT' ? void take(win.label) : setWin(null))}>
                {win.type === 'PHYSICAL_GIFT' ? 'Nhận quà ngay' : 'Quay tiếp'}
              </button>
            </div>
          </div>
        )}
        {top > 0 && (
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
              <button type="button" className={`${ui.btnPrimary} mt-3 w-full`} disabled={busy} onClick={() => void openWheelChest(coreHttp, slug, st.milestones[chest]!.at).then(done, fail)}>
                Mở {st.milestones[chest]!.name}
              </button>
            )}
          </div>
        )}
        {me.gifts.length > 0 && (
          <div className={card}>
            <h3 className={h3}>Túi quà của tôi</h3>
            {me.gifts.map((g) => (
              <div key={g.id} className={row}>
                <span className="flex-1">
                  {g.label}
                  <small className={sub}>{g.sub}</small>
                </span>
                {g.live && (
                  <button type="button" className={ui.btnPrimary} onClick={() => void take(g.label)}>
                    {g.status === 'IN_CART' ? 'Xem giỏ' : 'Nhận quà ngay'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {me.groups.map((g) => {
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
