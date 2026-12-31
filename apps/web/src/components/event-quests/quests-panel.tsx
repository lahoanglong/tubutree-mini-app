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
import { questAction, questsCopy, todayLine } from '@tubutree/app-core/commerce/event-quests';
import { questTask, wheelTaskCopy } from '@tubutree/app-core/commerce/wheel-tasks';
import { isNeedZaloError, wheelCopy } from '@tubutree/app-core/commerce/event-wheel';
import * as FX from '@tubutree/app-core/commerce/wheel-fx';
import { useOptionalAuth } from '@/lib/auth-context';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { TaskList, taskButton, type TaskItem } from '@/components/event-wheel/task-row';

const card = 'mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
const sub = 'block text-caption text-[color:var(--color-text-secondary)]';
const h3 = 'font-semibold text-[color:var(--color-text-primary)]';

/**
 * Khối "Thêm lượt quay" dưới vòng quay (cờ event_quests.enabled): nhiệm vụ kênh, chia sẻ, mời bạn, lối vào Đố vui và Phân loại rác.
 * Cờ tắt hay khách chưa đăng nhập thì không vẽ gì. `onTickets` báo vòng quay tải lại số lượt sau khi nhận; `onMore` báo hôm nay ở đây còn lượt để
 * nhận không, để nút quay lúc hết lượt chỉ khách xuống.
 */
export function EventQuestsPanel({ slug, day = 0, onTickets, onMore }: { slug: string; day?: number; onTickets?: () => void; onMore?: (more: boolean) => void }) {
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
  }, [slug, apply, day]);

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

  const items: TaskItem[] = live.quests.map((q) => {
    const a = questAction(q, Date.now() - loadedAt.current);
    return {
      key: q.id,
      done: a.kind === 'done',
      ready: a.kind === 'claim',
      doneLabel: a.label,
      row: {
        ...questTask(q),
        children: (
          <button
            type="button"
            aria-label={busyId === q.id ? undefined : `${a.label}: ${q.title}`}
            className={taskButton(a.kind === 'claim')}
            disabled={a.kind === 'wait' || !live.open || busyId !== null}
            onClick={() => void act(q)}
          >
            {busyId === q.id ? wheelCopy.working : a.label}
          </button>
        ),
      },
    };
  });
  const play = (key: string, path: string, done: boolean, name: string, tickets: number, go: string): TaskItem => ({
    key,
    done,
    doneLabel: questsCopy.done,
    row: {
      channel: 'other',
      name,
      reward: `+${tickets}`,
      children: (
        <Link href={`/su-kien/${encodeURIComponent(slug)}/${path}`} className={taskButton(true)}>
          {go}
        </Link>
      ),
    },
  });
  if (live.game.enabled) items.unshift(play('game', 'phan-loai-rac', me.gameWonToday, questsCopy.gameTitle, live.game.tickets, questsCopy.gameGo));
  if (live.quiz.enabled) items.unshift(play('quiz', 'do-vui', !!me.quizToday, questsCopy.quizTitle, live.quiz.tickets, questsCopy.quizGo));

  return (
    <section className={card} aria-labelledby="event-quests-title">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="event-quests-title" className={h3}>
          {questsCopy.title}
        </h3>
        {items.length > 0 && <span className="text-caption tabular-nums text-[color:var(--color-text-secondary)]">{wheelTaskCopy.progress(items.filter((i) => i.done).length, items.length)}</span>}
      </div>
      <p className={sub}>{todayLine(me, live.dailyBonusCap)}</p>
      {notice && (
        <p role="status" className="mt-2 text-sm text-[color:var(--color-text-primary)]">
          {notice}
        </p>
      )}
      <TaskList items={items} />
    </section>
  );
}
