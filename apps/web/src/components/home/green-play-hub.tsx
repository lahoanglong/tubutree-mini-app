'use client';

// Nguồn: apps/miniapp/src/components/home/green-play-hub.tsx
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronRight, Gift, Sprout } from 'lucide-react';
import { CHECKIN_DAY7_GIFT } from '@tubutree/shared-types';
import { PLAY_HUB_GAMES, playHubCopy, playHubDay7Line, playHubGameTitle, playHubStreak } from '@tubutree/app-core/game-hub/play-hub';
import { miniPlayPath } from '@tubutree/app-core/game-mini/format';
import { checkInQuery } from '@tubutree/app-core/queries/loyalty';
import { HubArtIcon } from '@/components/game/hub-art';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';

const GARDEN = '/vuon-xanh';

export interface GreenPlayHubProps {
  /** Hàng Chẩn đoán tổ ấm (`<HomeQuizCard variant="row" />`), dựng ở trang gọi. */
  quiz: ReactNode;
  /** Vòng quay sự kiện đang bật (`eventWheelEnabled` của cấu hình chung): có thì dòng quà Ngày 7 hứa thêm lượt quay. */
  wheelOn: boolean;
}

/**
 * Khối "Vườn Xanh" của Trang chủ (một khối thay cho thẻ Chẩn đoán tổ ấm và dải ô game trắng rời rạc): nền xanh thực vật như đầu Trang chủ,
 * chuỗi điểm danh 7 ngày có chấm tiến độ và quà Ngày 7, Chẩn đoán tổ ấm, rồi 5 game có hình. Chạm dải chuỗi là vào Vườn Xanh (khối không lặp
 * nút Điểm danh). Trạng thái điểm danh đọc khoá `['loyalty-checkin']` dùng chung với Vườn Xanh và Ưu đãi (staleTime 60 giây, không gọi lần hai);
 * khách chưa đăng nhập thấy chuỗi trống và lời mời, không có số giả. Cùng số đo với Mini App (green-play-hub.css).
 *
 * Khác Mini: thẻ đố và cờ vòng quay do Trang chủ truyền vào. Khối này tải lười; nếu chunk lười tự import thẻ đố và cấu hình chung, webpack
 * chép trùng các mô-đun dùng chung đó vào JS tải lần đầu của nhiều trang (đo: +2,4 KB gzip ở / và /thanh-toan). Trang chủ đã có sẵn chúng.
 */
export function GreenPlayHub({ quiz, wheelOn }: GreenPlayHubProps) {
  const authed = useAuthPhase() === 'authenticated';
  const status = useQuery({ ...checkInQuery(coreHttp), enabled: authed, staleTime: 60_000 });
  const data = authed ? status.data : undefined;
  const streak = playHubStreak(data);
  const day7 = playHubDay7Line({ gift: CHECKIN_DAY7_GIFT, wheelOn, day7Points: data?.rewards?.find((r) => r.day === 7)?.points ?? null });
  const title = playHubCopy('title');
  const count = streak.done === null ? playHubCopy('streakGuest') : playHubCopy('streakCount', { n: streak.done });
  // Cả dải là MỘT lối vào vườn: chấm và dòng quà chỉ để nhìn, tên lối đọc đủ tiến độ và quà.
  const streakSpoken = [`${playHubCopy('streakTitle')}: ${count}`, day7, playHubCopy('seeAllSpoken')].filter(Boolean).join('. ');
  return (
    <section aria-label={title} data-testid="green-play-hub" className="tubu-gph">
      <div className="tubu-gph-head">
        <span className="tubu-gph-mark" aria-hidden="true">
          <Sprout size={20} strokeWidth={2} />
        </span>
        <div className="tubu-gph-head-text">
          <h2 className="tubu-gph-title">{title}</h2>
          <p className="tubu-gph-sub">{playHubCopy('sub')}</p>
        </div>
      </div>

      <Link href={GARDEN} data-testid="green-play-streak" aria-label={streakSpoken} className="tubu-gph-panel tubu-gph-streak tubu-press">
        <span className="tubu-gph-streak-top" aria-hidden="true">
          <span className="tubu-gph-streak-title">{playHubCopy('streakTitle')}</span>
          <span className="tubu-gph-streak-count">
            {count}
            <ChevronRight size={16} aria-hidden="true" />
          </span>
        </span>
        <span aria-hidden="true" className="tubu-gph-dots">
          {streak.dots.map((d) => (
            <span key={d.day} title={d.spoken} className="tubu-gph-dot" data-state={d.state} data-gift={d.gift || undefined}>
              {d.state === 'done' ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : d.gift ? <Gift size={14} strokeWidth={2.25} aria-hidden="true" /> : <span aria-hidden="true">{d.day}</span>}
            </span>
          ))}
        </span>
        {day7 && (
          <span data-testid="green-play-day7" aria-hidden="true" className="tubu-gph-day7">
            <Gift size={14} strokeWidth={2} aria-hidden="true" />
            {day7}
          </span>
        )}
      </Link>

      {quiz}

      <ul aria-label={playHubCopy('gamesLabel')} className="tubu-gph-games">
        {PLAY_HUB_GAMES.map((g) => (
          <li key={g.game}>
            <Link href={miniPlayPath.web(g.game)} data-game-link={g.game} aria-label={playHubGameTitle(g.game)} className="tubu-gph-game tubu-press">
              <span className="tubu-gph-game-art" data-tone={g.tone}>
                <HubArtIcon art={g.art} />
              </span>
              <span className="tubu-gph-game-name">{g.short}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
