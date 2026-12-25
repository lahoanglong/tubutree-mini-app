'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  claimEventQuest,
  fetchEventQuests,
  openEventQuest,
  type EventQuest,
  type EventQuestsState,
} from '@tubutree/app-core/api/event-quests';
import { questAction, questSub, questsCopy, todayLine } from '@tubutree/app-core/commerce/event-quests';
import { isNeedZaloError, wheelCopy } from '@tubutree/app-core/commerce/event-wheel';
import * as FX from '@tubutree/app-core/commerce/wheel-fx';
import { useOptionalAuth } from '@/lib/auth-context';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';

const card = 'mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
const row = 'flex min-h-14 items-center gap-3';
const sub = 'block text-caption text-[color:var(--color-text-secondary)]';
const h3 = 'font-semibold text-[color:var(--color-text-primary)]';

/**
 * Khối "Thêm lượt quay" dưới vòng quay (cờ event_quests.enabled): nhiệm vụ kênh, chia sẻ, mời bạn, lối vào Đố vui và Phân loại rác.
 * Cờ tắt hay khách chưa đăng nhập thì không vẽ gì. `onTickets` báo vòng quay tải lại số lượt sau khi nhận; `onMore` báo hôm nay ở đây còn lượt để
 * nhận không, để nút quay lúc hết lượt chỉ khách xuống.
 */
export function EventQuestsPanel({ slug, onTickets, onMore }: { slug: string; onTickets?: () => void; onMore?: (more: boolean) => void }) {
  const referralCode = useOptionalAuth()?.user?.referralCode;
  const [st, setSt] = useState<EventQuestsState | null>(null);
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const busy = useRef(false);
  const [, tick] = useState(0);
  const loadedAt = useRef(0);
  const apply = useCallback((next: EventQuestsState) => {
    loadedAt.current = Date.now();
    setSt(next);
  }, []);

  useEffect(() => {
    let alive = true;
    fetchEventQuests(coreHttp, slug)
      .then((s) => alive && apply(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [slug, apply]);

  const live = st?.enabled ? st : null;
  const waiting = !!live?.quests.some((q) => questAction(q, Date.now() - loadedAt.current).kind === 'wait');
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [waiting]);

  const mine = live?.me;
  const more =
    !!mine &&
    mine.roomToday > 0 &&
    ((live!.quiz.enabled && !mine.quizToday) || (live!.game.enabled && !mine.gameWonToday) || live!.quests.some((q) => questAction(q, 0).kind !== 'done'));
  useEffect(() => onMore?.(more), [more, onMore]);

  if (!live || !live.me) return null;
  const me = live.me;

  const act = async (q: EventQuest) => {
    const a = questAction(q, Date.now() - loadedAt.current);
    // Khoá theo ref: hai cú bấm trong cùng một khung hình đều thấy state cũ, ref thì không.
    if (busy.current) return;
    busy.current = true;
    setBusyId(q.id);
    setNotice('');
    try {
      if (a.kind === 'open') {
        if (!q.url?.startsWith('https://')) return;
        // Mở trước khi chờ máy chủ: trình duyệt chặn cửa sổ mới nếu không còn nằm trong lần bấm của khách.
        window.open(q.url, '_blank', 'noopener,noreferrer');
        apply(await openEventQuest(coreHttp, slug, q.id));
        return;
      }
      if (a.kind === 'share') {
        const url = FX.wheelInviteUrl(slug, referralCode);
        if (navigator.share) await navigator.share({ url, text: questsCopy.title });
        else await navigator.clipboard?.writeText(url);
      }
      if (a.kind === 'claim' || a.kind === 'share') {
        apply(await claimEventQuest(coreHttp, slug, q.id));
        onTickets?.();
      }
    } catch (e) {
      // Khách đóng bảng chia sẻ: không báo lỗi.
      if (e instanceof DOMException && e.name === 'AbortError') return;
      // Trang quay tải lại rồi tự hiện nút nối Zalo, khối này biến mất.
      if (isNeedZaloError(e) && onTickets) return onTickets();
      setNotice(actionErrorText(e));
    } finally {
      busy.current = false;
      setBusyId(null);
    }
  };

  return (
    <section className={card} aria-labelledby="event-quests-title">
      <h3 id="event-quests-title" className={h3}>
        {questsCopy.title}
      </h3>
      <p className={sub}>{todayLine(me, live.dailyBonusCap)}</p>
      {notice && (
        <p role="status" className="mt-2 text-sm text-[color:var(--color-text-primary)]">
          {notice}
        </p>
      )}
      {live.quiz.enabled && (
        <div className={row}>
          <span className="flex-1">
            {questsCopy.quizTitle}
            <small className={sub}>
              {me.quizToday
                ? questsCopy.quizDoneSub(me.quizToday.score, live.quiz.perDay)
                : questsCopy.quizSub(live.quiz.perDay, live.quiz.passScore, live.quiz.tickets)}
            </small>
          </span>
          <Link href={`/su-kien/${encodeURIComponent(slug)}/do-vui`} className={me.quizToday ? ui.btnSecondary : ui.btnPrimary}>
            {me.quizToday ? questsCopy.done : questsCopy.quizGo}
          </Link>
        </div>
      )}
      {live.game.enabled && (
        <div className={row}>
          <span className="flex-1">
            {questsCopy.gameTitle}
            <small className={sub}>
              {me.gameWonToday ? questsCopy.gameWonSub : questsCopy.gameSub(live.game.seconds, live.game.passScore, live.game.tickets)}
            </small>
          </span>
          <Link href={`/su-kien/${encodeURIComponent(slug)}/phan-loai-rac`} className={me.gameWonToday ? ui.btnSecondary : ui.btnPrimary}>
            {questsCopy.gameGo}
          </Link>
        </div>
      )}
      {live.quests.map((q) => {
        const a = questAction(q, Date.now() - loadedAt.current);
        return (
          <div key={q.id} className={row}>
            <span className="flex-1">
              {q.title}
              <small className={sub}>{questSub(q)}</small>
            </span>
            <button
              type="button"
              className={a.kind === 'claim' ? ui.btnPrimary : ui.btnSecondary}
              disabled={a.kind === 'done' || a.kind === 'wait' || !live.open || busyId !== null}
              onClick={() => void act(q)}
            >
              {busyId === q.id ? wheelCopy.working : a.label}
            </button>
          </div>
        );
      })}
    </section>
  );
}
