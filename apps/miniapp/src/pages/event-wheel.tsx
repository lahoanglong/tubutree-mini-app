import { useEffect, useRef, useState } from 'react';
import { Page, useNavigate } from 'zmp-ui';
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
import { coreHttp } from '../services/core-http';
import { isAllowedExternalUrl, openExternal } from '../services/zmp-bridge';
import { copyText } from '../utils/clipboard';
import { getErrorMessage } from '../services/api';
import { useNotify } from '../hooks/use-notify';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { AuthPhaseView } from '../components/ui/auth-gate';
import { Button } from '../components/ui/button';
import { BottomSheet } from '../components/ui/bottom-sheet';
import { PageHeader } from '../components/ui/page-header';

const GO = { products: '/browse', checkin: '/loyalty', invite: '/profile' };
const card = 'mx-4 mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
const row = 'flex min-h-14 items-center gap-3';
const sub = 'block text-[color:var(--color-text-secondary)]';
const h2 = 'm-0';
const summary = 'flex min-h-11 items-center';

export default function EventWheelPage({ path }: { path: string }) {
  const phase = useAuthPhase();
  const navigate = useNavigate();
  const { notify } = useNotify();
  const [st, setSt] = useState<WheelState | null>(null);
  const [error, setError] = useState('');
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
  const fail = (e: unknown) => notify({ text: getErrorMessage(e), type: 'error' });

  useEffect(() => {
    if (phase !== 'authenticated') return;
    const named = path.startsWith('/su-kien/') ? decodeURIComponent(path.slice(9)) : null;
    (named ? Promise.resolve({ slug: named }) : fetchActiveWheel(coreHttp))
      .then((r) => {
        if (!r.slug) throw new Error('Hiện chưa có sự kiện quay quà nào.');
        return enterWheel(coreHttp, r.slug);
      })
      .then((s) => {
        apply(s);
        if (s.welcome > 0) notify({ text: W.welcomeMessage(s.welcome, s.event.themeKey), type: 'success', duration: 5000 });
      })
      .catch((e: unknown) => setError(e instanceof Error && !('response' in e) ? e.message : getErrorMessage(e)));
  }, [phase, path]);

  const waiting = st?.me?.missions.some((m) => m.waitMs !== null && m.done === 0 && m.waitMs > Date.now() - loadedAt.current);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [waiting]);

  if (phase !== 'authenticated' || !st?.me) {
    return (
      <Page className="bg-[var(--color-bg-canvas)]">
        <PageHeader title="Quay quà" />
        {phase !== 'authenticated' ? <AuthPhaseView phase={phase} /> : <p role="status" className={`${card} text-center`}>{error || 'Đang mở vòng quay…'}</p>}
      </Page>
    );
  }

  const { me, prizes, event } = st;
  const theme = W.wheelTheme(event);
  const done = (out: WheelOutcome) => {
    apply(out.state);
    setWin(out.result);
    setBusy(false);
  };
  const spin = async () => {
    setBusy(true);
    key.current ??= W.newSpinKey();
    try {
      const out = await spinWheel(coreHttp, slug, key.current);
      key.current = null;
      const i = prizes.findIndex((p) => p.id === out.result.prizeId);
      if (i >= 0) setAngle((a) => W.wheelStopAngle(a, i, prizes.length));
      setTimeout(() => done(out), W.WHEEL_SPIN_MS);
    } catch (e) {
      // Mất mạng giữ nguyên khoá: bấm lại trả đúng kết quả lần trước thay vì trừ thêm lượt.
      if ((e as { response?: unknown }).response) key.current = null;
      fail(e);
      setBusy(false);
    }
  };
  const take = async (label?: string) => {
    const gift = me.gifts.find((g) => (g.status === 'AVAILABLE' || g.status === 'IN_CART') && (!label || g.label === label));
    if (!gift) return;
    try {
      await setWheelGiftInCart(coreHttp, gift.id, true);
      navigate('/cart');
    } catch (e) {
      fail(e);
    }
  };
  const act = async (m: WheelMission, a: W.MissionAction) => {
    try {
      if (a.kind === 'go') return navigate(GO[a.to]);
      if (a.kind === 'claim') return apply(await claimWheelMission(coreHttp, slug, m.code));
      if (a.kind !== 'open' || !m.url) return;
      // Chính sách Zalo cấm Mini App điều hướng ra trang ngoài: kênh ngoài Zalo chỉ chép link. Chép trước khi chờ máy chủ để còn nằm trong lần chạm.
      const inZalo = isAllowedExternalUrl(m.url);
      const copied = inZalo ? null : copyText(m.url);
      apply(await startWheelMission(coreHttp, slug, m.code));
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
  const chest = st.milestones.findIndex((m) => !m.opened && me.spins >= m.at);
  return (
    <Page className="bg-[var(--color-bg-canvas)] pb-8">
      <PageHeader title="Quay quà" />
      <div className="mx-4 mt-3 rounded-2xl p-4 text-center text-white" style={{ background: theme.hero }}>
        <h2 className={h2}>{event.title}</h2>
        <div className="relative mx-auto mb-4 mt-5 w-full max-w-72">
          <svg
            viewBox="-100 -100 200 200"
            aria-hidden="true"
            className="block w-full will-change-transform motion-reduce:!transition-none"
            style={{ transform: `rotate(${angle}deg)`, transition: `transform ${W.WHEEL_SPIN_MS}ms ${W.WHEEL_EASING}` }}
          >
            {W.wheelSlices(prizes.length).map((s, i) => (
              <g key={prizes[i]!.id}>
                <path d={s.d} fill={theme.colors[i === prizes.length - 1 && i % 3 === 0 ? 1 : i % 3]} stroke="white" />
                <text transform={`rotate(${s.angle - 90}) translate(91)`} textAnchor="end" dominantBaseline="middle" fill="white" fontSize="8">
                  {W.wheelLabel(prizes[i]!.label)}
                </text>
              </g>
            ))}
            <circle r="15" fill="white" />
          </svg>
          <svg viewBox="0 0 20 24" aria-hidden="true" className="absolute -top-2.5 left-1/2 w-6 -translate-x-1/2">
            <path d="M10 24 0 0h20Z" fill="white" stroke={theme.hero} />
          </svg>
        </div>
        <Button variant="secondary" size="lg" fullWidth loading={busy} disabled={!event.open || me.tickets < 1} onPress={spin}>
          {!event.open ? 'Sự kiện chưa mở' : me.tickets > 0 ? `Quay (còn ${me.tickets} lượt)` : 'Hết lượt, làm nhiệm vụ để quay tiếp'}
        </Button>
      </div>
      {top > 0 && (
        <div className={card}>
          <strong>Đã quay {me.spins} lượt</strong>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={top} aria-valuenow={Math.min(me.spins, top)} className="mb-1.5 mt-2.5 h-2 overflow-hidden rounded-full bg-[var(--color-bg-canvas)]">
            <div className="h-full" style={{ width: `${Math.min(100, (me.spins / top) * 100)}%`, background: theme.colors[1] }} />
          </div>
          {st.milestones.map((m, i) => (
            <small key={m.at} className={sub}>
              {W.chestName(i, st.milestones.length)}: quay {m.at} lượt{m.opened ? ' · đã mở' : ''}
            </small>
          ))}
          {chest >= 0 && (
            <Button fullWidth className="mt-3" disabled={busy} onPress={() => openWheelChest(coreHttp, slug, st.milestones[chest]!.at).then(done, fail)}>
              Mở {W.chestName(chest, st.milestones.length)}
            </Button>
          )}
        </div>
      )}
      {me.gifts.length > 0 && (
        <div className={card}>
          <h3 className={h2}>Túi quà của tôi</h3>
          {me.gifts.map((g) => {
            const live = g.status === 'AVAILABLE' || g.status === 'IN_CART';
            return (
              <div key={g.id} className={row}>
                <span className="flex-1">
                  {g.label}
                  <small className={sub}>{live ? W.giftDaysLeft(g.expiresAt, Date.now()) : W.giftStatusLabel(g.status)}</small>
                </span>
                {live && <Button onPress={() => take(g.label)}>{g.status === 'IN_CART' ? 'Xem giỏ' : 'Nhận quà ngay'}</Button>}
              </div>
            );
          })}
        </div>
      )}
      {W.missionGroups(me.missions).map((g) => {
        const items = g.items.map((m) => {
          const a = W.missionAction(m, m.waitMs === null ? null : Math.max(0, m.waitMs - (Date.now() - loadedAt.current)));
          return (
            <div key={m.code} className={row}>
              <span className="flex-1">
                {m.title}
                <small className={sub}>{W.missionSub(m)}</small>
              </span>
              <Button variant={a.kind === 'claim' ? 'primary' : 'secondary'} disabled={a.kind === 'done' || a.kind === 'wait' || !event.open} onPress={() => act(m, a)}>
                {a.kind === 'open' && m.url && !isAllowedExternalUrl(m.url) ? 'Chép link & Follow' : a.label}
              </Button>
            </div>
          );
        });
        return g.collapsed ? (
          <details key={g.title} className={card}>
            <summary className={summary}>{g.title}</summary>
            {items}
          </details>
        ) : (
          <div key={g.title} className={card}>
            <h3 className={h2}>{g.title}</h3>
            {items}
          </div>
        );
      })}
      {event.rules.length > 0 && (
        <details className={card}>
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
        description={win ? W.wheelResultLine(win.type) : ''}
        footer={
          <Button fullWidth size="lg" onPress={() => (win?.type === 'PHYSICAL_GIFT' ? take(win.label) : setWin(null))}>
            {win?.type === 'PHYSICAL_GIFT' ? 'Nhận quà ngay' : 'Quay tiếp'}
          </Button>
        }
      >
        {null}
      </BottomSheet>
    </Page>
  );
}
