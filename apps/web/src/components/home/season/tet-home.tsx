'use client';

import '@tubutree/design-tokens/src/seasonal-tet.css';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { countdownClock } from '@tubutree/app-core/commerce/countdown';
import { checkInQuery } from '@tubutree/app-core/queries/loyalty';
import { msUntilNextVnDay, vnDayKeyOf } from '@tubutree/app-core/seasonal/advent';
import { giftPreview, settleOpening, SHAKE_MS, shouldClaim, type GiftPhase } from '@tubutree/app-core/seasonal/season-hero';
import { LIXI_ART, LIXI_VIEWBOX, MAI_ART, MAI_VIEWBOX, PETALS, TET_ICON_VIEWBOX, TET_ICONS, type Petal } from '@tubutree/app-core/seasonal/tet-art';
import { tetCopy as c } from '@tubutree/app-core/seasonal/tet-copy';
import { tetHeroView, tetSeasonRow } from '@tubutree/app-core/seasonal/tet-hero';
import { liveRoute } from '@tubutree/app-core/merch/route-fallback';
import { serverNow } from '@tubutree/app-core/server-clock';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { loginHref } from '@/lib/return-to';
import { useCheckIn } from '@/lib/use-check-in';

/**
 * Tết Xanh trên Trang chủ web (tubu-w75-03), bản web của `apps/miniapp/src/components/season/tet-home.tsx` (cùng tên thành phần, cùng lớp CSS của
 * design-tokens): thẻ cây mai hái lộc và dây đèn lồng ở mép dưới header điện thoại. Chunk riêng, chỉ tải khi `theme.seasonal` là "tet"
 * (home-season-slot.tsx, `next/dynamic` không dựng ở server).
 */
export default function TetHome({ tetPageOpen }: { tetPageOpen?: boolean }) {
  return (
    <>
      <TetHomeHero tetPageOpen={tetPageOpen} />
      <LanternGarland />
    </>
  );
}

/** Thẻ "Cây Mai Tubu Tree Hái Lộc": chạm cây hay nút → mai rung, cánh mai rơi → bao lì xì rơi → "Mở lì xì" = điểm danh ngày (một lần mỗi ngày). */
export function TetHomeHero({ tetPageOpen }: { tetPageOpen?: boolean }) {
  const authPhase = useAuthPhase();
  const authed = authPhase === 'authenticated';
  const restoring = authPhase === 'loading';
  const { status, statusQ, pending, checkIn, message } = useCheckIn(authed);
  const router = useRouter();
  const qc = useQueryClient();
  const [phase, setPhase] = useState<GiftPhase>('idle');
  const [gift, setGift] = useState<string | null>(null);
  const [burst, setBurst] = useState(0);
  const [wiggle, setWiggle] = useState(false);
  const [dropAnim, setDropAnim] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const claimedToday = authed && status?.checkedInToday === true;
  const now = useNow(authed && (claimedToday || phase === 'opened'));
  const row = tetSeasonRow(now);
  const view = tetHeroView({ authed, status, statusFailed: authed && statusQ.isError && !status, phase, gift, advent: null });
  // Web không có thanh thông báo nổi: mở lì xì lỗi hay chỉ nhận một phần thì câu của máy chủ thay dòng phụ ngay trên nút "Mở lì xì".
  const failedText = message?.error && phase === 'dropped' ? message.text : null;

  // Qua 00:00 giờ VN: lộc ngày mới, cây về trạng thái đầu và trạng thái điểm danh tải lại.
  const dayKey = vnDayKeyOf(now);
  const seenDay = useRef(dayKey);
  useEffect(() => {
    if (seenDay.current === dayKey) return;
    seenDay.current = dayKey;
    setPhase('idle');
    setGift(null);
    setDropAnim(false);
    void qc.invalidateQueries({ queryKey: checkInQuery(coreHttp).queryKey });
  }, [dayKey, qc]);

  // Phiên vừa khôi phục xong (hay đăng nhập ở thẻ khác) lúc bao lì xì đang nằm chờ: giữ bao, chỉ còn bấm "Mở lì xì". Đăng xuất: về đầu.
  const seenAuthed = useRef(authed);
  useEffect(() => {
    if (seenAuthed.current === authed) return;
    seenAuthed.current = authed;
    setGift(null);
    setPhase((p) => (authed && (p === 'opened' || p === 'dropped') ? 'dropped' : 'idle'));
  }, [authed]);

  // Máy khác (hay tab khác) đã nhận lộc hôm nay trong lúc bao đang nằm chờ: thẻ chuyển sang "đã hái".
  useEffect(() => {
    if (claimedToday && phase === 'dropped') setPhase('idle');
    if (claimedToday && phase === 'opening' && !pending) setPhase('opened');
  }, [claimedToday, phase, pending]);

  const shake = () => {
    setBurst((n) => n + 1);
    if (phase === 'idle' && !claimedToday) {
      setPhase('shaking');
      later(() => {
        setDropAnim(true);
        setPhase((p) => (p === 'shaking' ? 'dropped' : p));
      }, SHAKE_MS);
    } else if (!wiggle && phase !== 'shaking') {
      setWiggle(true);
      later(() => setWiggle(false), SHAKE_MS);
    }
  };

  const open = () => {
    if (!authed) {
      if (!restoring) setPhase('opened');
      return;
    }
    if (!shouldClaim({ authed, status, phase })) return;
    setGift(giftPreview(status));
    setPhase('opening');
    checkIn((ok) => setPhase(settleOpening({ pending: false, claimedToday: ok, failed: !ok }) ?? 'dropped'));
  };

  // Phiên đang khôi phục: "Mở lì xì" chưa biết là khách hay thành viên nên nút báo bận thay vì bấm không phản hồi.
  const ctaBusy = !!view.cta?.busy || (restoring && view.cta?.action === 'open');

  const onCta = () => {
    const cta = view.cta;
    if (!cta || ctaBusy) return;
    if (cta.action === 'shake') shake();
    else if (cta.action === 'open') open();
    else router.push(loginHref('/'));
  };

  return (
    <section aria-label={c.heroLabel} className="tubu-tet-hero" data-season="tet" data-testid="tet-hero" data-phase={phase}>
      <div className="tubu-tet-top">
        {/* Hình cây chạm được cho vui tay; nút chữ bên cạnh là lối duy nhất cho trình đọc màn hình (cùng một việc, không đọc hai lần). */}
        <button type="button" className="tubu-tet-tree-btn" aria-hidden="true" tabIndex={-1} onClick={shake} data-testid="tet-tree">
          <MaiArt shaking={phase === 'shaking' || wiggle} />
          {view.gift !== 'none' && <LixiArt open={view.gift === 'open'} dropped={dropAnim} />}
        </button>
        <div className="tubu-tet-body">
          <p className="tubu-tet-title">{view.title}</p>
          <p className="tubu-tet-line" role="status">
            {failedText === null ? (
              view.line
            ) : (
              <>
                <span aria-hidden="true">{c.openFailed}</span>
                <span className="sr-only">{failedText}</span>
              </>
            )}
          </p>
          {view.cta ? (
            <button type="button" className="tubu-tet-cta" aria-busy={ctaBusy || undefined} onClick={onCta} data-testid="tet-cta">
              {view.cta.label}
            </button>
          ) : (
            view.nextClock && (
              <p className="tubu-tet-line">
                <span className="tubu-tet-clock">{c.nextGift(countdownClock(msUntilNextVnDay(now)))}</span>
              </p>
            )
          )}
        </div>
      </div>
      <SeasonRowLink line={row.line} cta={row.cta} kind={row.kind} tetPageOpen={tetPageOpen} />
      {burst > 0 && <PetalBurst key={burst} />}
    </section>
  );
}

/** Hàng dưới: "Còn N ngày đến Tết" / lời chúc mùng 1–3 / "Quà Tết xanh", cả hàng là một liên kết 44px tới trang quà Tết, trang đó tắt thì tới Bộ quà tặng. */
function SeasonRowLink({ line, cta, kind, tetPageOpen }: { line: string; cta: string; kind: string; tetPageOpen?: boolean }) {
  return (
    <Link href={tetPageOpen ? '/tet' : liveRoute('/gift-combos', 'web')} className="tubu-tet-season-row" data-testid="tet-season-row" data-kind={kind}>
      <span className="tubu-tet-season-row-line">{line}</span>
      <span className="tubu-tet-season-row-cta">
        {cta}
        <svg className="tubu-tet-icon" viewBox={TET_ICON_VIEWBOX} aria-hidden="true" focusable="false">
          <path d={TET_ICONS.chevron} />
        </svg>
      </span>
    </Link>
  );
}

function MaiArt({ shaking }: { shaking: boolean }) {
  return (
    <svg className={shaking ? 'tubu-tet-tree is-shaking' : 'tubu-tet-tree'} viewBox={MAI_VIEWBOX} aria-hidden="true" focusable="false">
      <path className="tubu-tet-trunk" d={MAI_ART.trunk} />
      {MAI_ART.branches.map((d) => (
        <path key={d} className="tubu-tet-branch" d={d} />
      ))}
      {MAI_ART.buds.map(([x, y]) => (
        <circle key={`b${x}-${y}`} className="tubu-tet-bud" cx={x} cy={y} r={1.8} />
      ))}
      {MAI_ART.hanging.map(([x, y]) => (
        <g key={`h${x}-${y}`}>
          <rect className="tubu-tet-hang" x={x - 3.5} y={y} width={7} height={10} rx={1} />
          <rect className="tubu-tet-hang-band" x={x - 3.5} y={y + 3} width={7} height={1.6} />
        </g>
      ))}
      {MAI_ART.blossoms.map((d) => (
        <path key={d} className="tubu-tet-blossom" d={d} />
      ))}
      {MAI_ART.centers.map(([x, y, r]) => (
        <circle key={`c${x}-${y}`} className="tubu-tet-center" cx={x} cy={y} r={r} />
      ))}
      <path className="tubu-tet-pot-rim" d={MAI_ART.potRim} />
      <path className="tubu-tet-pot" d={MAI_ART.pot} />
      <path className="tubu-tet-leaf" d={MAI_ART.leaf} />
    </svg>
  );
}

function LixiArt({ open, dropped }: { open: boolean; dropped: boolean }) {
  return (
    <svg className={`tubu-tet-lixi${dropped ? ' is-dropped' : ''}${open ? ' is-open' : ''}`} viewBox={LIXI_VIEWBOX} aria-hidden="true" focusable="false" data-testid="tet-lixi">
      <circle className="tubu-tet-lixi-coin" cx={LIXI_ART.coin.cx} cy={LIXI_ART.coin.cy} r={LIXI_ART.coin.r} />
      <path className="tubu-tet-lixi-body" d={LIXI_ART.body} />
      <path className="tubu-tet-lixi-trim" d={LIXI_ART.trim} />
      <g className="tubu-tet-lixi-flap-group">
        <path className="tubu-tet-lixi-flap" d={LIXI_ART.flap} />
        <circle className="tubu-tet-lixi-seal" cx={LIXI_ART.seal.cx} cy={LIXI_ART.seal.cy} r={LIXI_ART.seal.r} />
      </g>
    </svg>
  );
}

const petalVars = (p: Petal): CSSProperties => ({ '--x': p.x, '--s': p.size, '--d': p.dur, '--delay': p.delay, '--drift': p.drift }) as CSSProperties;

function PetalBurst() {
  return (
    <div className="tubu-tet-burst" aria-hidden="true" data-testid="tet-burst">
      {PETALS.map((p, i) => (
        <span key={i} className="tubu-tet-petal" data-tone={p.tone} style={petalVars(p)} />
      ))}
    </div>
  );
}

/**
 * Dây đèn lồng ở mép dưới header Trang chủ khổ điện thoại: gắn vào vỏ khối header (đang dính), nằm đè 6px lên khối dưới, không thêm chiều cao nên
 * không xê dịch trang. Từ md header Trang chủ ẩn (thanh đầu website thay), dây đèn ẩn theo (`.is-phone-only`).
 */
export function LanternGarland() {
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => setHost(document.querySelector('[data-home-block="search"]')), []);
  return host ? createPortal(<div className="tubu-tet-garland is-phone-only" data-season="tet" aria-hidden="true" data-testid="tet-garland" />, host) : null;
}

function useNow(everySecond: boolean): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    setNow(serverNow());
    const id = window.setInterval(() => setNow(serverNow()), everySecond ? 1_000 : 30_000);
    return () => window.clearInterval(id);
  }, [everySecond]);
  return now;
}
