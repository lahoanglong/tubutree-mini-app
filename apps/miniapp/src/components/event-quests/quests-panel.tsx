import { useCallback, useEffect, useRef, useState } from 'react';
import type { EventQuest, EventQuestsState } from '@tubutree/app-core/api/event-quests';
import { questAction, questsCopy, todayLine } from '@tubutree/app-core/commerce/event-quests';
import { isNeedZaloError } from '@tubutree/app-core/commerce/event-wheel';
import * as FX from '@tubutree/app-core/commerce/wheel-fx';
import { questTask, wheelTaskCopy } from '@tubutree/app-core/commerce/wheel-tasks';
import { coreHttp } from '../../services/core-http';
import { useAuthStore } from '../../store/auth';
import { followOA, isAllowedExternalUrl, openExternal, shareWebLink } from '../../services/zmp-bridge';
import { getErrorMessage } from '../../services/api';
import { copyText } from '../../utils/clipboard';
import { useNotify } from '../../hooks/use-notify';
import { TaskList, taskButtonStyle, taskCard } from '../event-wheel/task-row';
import { Button } from '../ui/button';
import { Heading, Text } from '../ui/text';

const ZMP_USER_CANCEL = -2003;

const at = (slug: string) => `/event-quests/${encodeURIComponent(slug)}`;

/**
 * Khối "Thêm lượt quay" dưới vòng quay Mini App (cờ event_quests.enabled): nhiệm vụ kênh, chia sẻ, mời bạn. Đố vui và Phân loại rác chỉ có trên web.
 * Cờ tắt thì không vẽ gì. `onTickets` báo trang quay tải lại số lượt; `onMore` báo hôm nay ở đây còn lượt để nhận không.
 */
export function EventQuestsPanel({ slug, day = 0, onTickets, onMore }: { slug: string; day?: number; onTickets: () => void; onMore?: (more: boolean) => void }) {
  const { notify } = useNotify();
  const referralCode = useAuthStore((s) => s.user?.referralCode);
  const [st, setSt] = useState<EventQuestsState | null>(null);
  const [, tick] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const busy = useRef(false);
  const loadedAt = useRef(0);
  const apply = useCallback((next: EventQuestsState) => {
    loadedAt.current = Date.now();
    setSt(next);
  }, []);

  useEffect(() => {
    let alive = true;
    coreHttp
      .get<EventQuestsState>(at(slug))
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

  const more = !!live?.me && live.me.roomToday > 0 && live.quests.some((q) => questAction(q, 0).kind !== 'done');
  useEffect(() => onMore?.(more), [more, onMore]);

  if (!live || !live.me || live.quests.length === 0) return null;
  const me = live.me;

  const claim = async (q: EventQuest) => {
    apply(await coreHttp.post<EventQuestsState>(`${at(slug)}/quests/${encodeURIComponent(q.id)}/claim`));
    onTickets();
  };

  const act = async (q: EventQuest) => {
    const a = questAction(q, Date.now() - loadedAt.current);
    // Khoá theo ref: hai cú chạm trong cùng một khung hình đều thấy state cũ, ref thì không.
    if (busy.current) return;
    busy.current = true;
    setBusyId(q.id);
    try {
      if (a.kind === 'claim') return await claim(q);
      if (a.kind === 'share') {
        // Mini App chưa phát hành: chỉ chia sẻ link web. Khách đóng bảng chia sẻ (-2003) không phải lỗi và không nhận lượt.
        try {
          await shareWebLink(FX.wheelInviteUrl(slug, referralCode));
        } catch (e) {
          if ((e as { code?: number } | null)?.code === ZMP_USER_CANCEL) return;
          throw e;
        }
        return await claim(q);
      }
      if (a.kind !== 'open' || !q.url) return;
      // OA của shop: mở hộp Quan tâm của Zalo, webhook follow giúp máy chủ xác minh. Kênh ngoài Zalo: chính sách Zalo chỉ cho chép link.
      if (q.kind === 'ZALO_OA') void followOA();
      const inZalo = isAllowedExternalUrl(q.url);
      const copied = q.kind === 'ZALO_OA' || inZalo ? null : copyText(q.url);
      apply(await coreHttp.post<EventQuestsState>(`${at(slug)}/quests/${encodeURIComponent(q.id)}/open`));
      if (copied === null) {
        if (q.kind !== 'ZALO_OA') await openExternal(q.url);
        return;
      }
      notify(
        (await copied)
          ? { text: 'Đã sao chép link kênh. Bạn dán vào trình duyệt để theo dõi, rồi quay lại nhận lượt.', type: 'success', duration: 5000 }
          : { text: `Bạn mở ${q.url} trên trình duyệt để theo dõi, rồi quay lại nhận lượt.`, type: 'warning', duration: 8000 },
      );
    } catch (e) {
      // Trang quay tải lại rồi tự hiện nút nối Zalo, khối này biến mất.
      if (isNeedZaloError(e)) return onTickets();
      notify({ text: getErrorMessage(e), type: 'error' });
    } finally {
      busy.current = false;
      setBusyId(null);
    }
  };

  return (
    <section aria-label={questsCopy.title} style={taskCard}>
      <div className="flex items-center" style={{ justifyContent: 'space-between' }}>
        <Heading variant="title-sm" font="ui">{questsCopy.title}</Heading>
        <Text variant="caption" tone="secondary" numeric>
          {wheelTaskCopy.progress(live.quests.filter((q) => questAction(q, 0).kind === 'done').length, live.quests.length)}
        </Text>
      </div>
      <Text variant="caption" tone="secondary">
        {todayLine(me, live.dailyBonusCap)}
      </Text>
      {live.quests.some((q) => q.url && q.kind !== 'ZALO_OA' && !isAllowedExternalUrl(q.url) && questAction(q, 0).kind === 'open') && (
        <Text as="p" variant="caption" tone="secondary">
          {wheelTaskCopy.copyNote}
        </Text>
      )}
      <TaskList
        items={live.quests.map((q) => {
          const a = questAction(q, Date.now() - loadedAt.current);
          const label = a.kind === 'open' && q.url && q.kind !== 'ZALO_OA' && !isAllowedExternalUrl(q.url) ? wheelTaskCopy.copyLink : a.kind === 'claim' ? wheelTaskCopy.claim : a.label;
          return {
            key: q.id,
            done: a.kind === 'done',
            ready: a.kind === 'claim',
            doneLabel: a.label,
            row: {
              ...questTask(q),
              children: (
                <Button
                  variant={a.kind === 'claim' ? 'primary' : 'secondary'}
                  style={taskButtonStyle}
                  aria-label={a.kind === 'share' ? undefined : `${label}: ${q.title}`}
                  disabled={a.kind === 'wait' || !live.open || (busyId !== null && busyId !== q.id)}
                  loading={busyId === q.id}
                  onPress={() => act(q)}
                >
                  {label}
                </Button>
              ),
            },
          };
        })}
      />
    </section>
  );
}
