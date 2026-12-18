import { Check, ChevronRight, Gift, Sprout } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'zmp-ui';
import { CHECKIN_DAY7_GIFT } from '@tubutree/shared-types';
import { PLAY_HUB_GAMES, playHubCopy, playHubDay7Line, playHubGameTitle, playHubStreak } from '@tubutree/app-core/game-hub/play-hub';
import { miniPlayPath } from '@tubutree/app-core/game-mini/format';
import { usePublicConfig } from '../../hooks/use-public-config';
import { getDailyCheckInStatus } from '../../services/account-api';
import { useAuthStore } from '../../store/auth';
import { haptic } from '../../utils/haptic';
import { HubArtIcon } from '../game/hub-art';
import { HomeQuizCard } from '../game/home-quiz-card';
import '../../css/green-play-hub.css';

const GARDEN = '/game';

/**
 * Khối "Vườn Xanh" của Trang chủ (một khối thay cho thẻ Chẩn đoán tổ ấm và dải ô game trắng rời rạc): nền xanh thực vật như đầu Trang chủ,
 * chuỗi điểm danh 7 ngày có chấm tiến độ và quà Ngày 7, Chẩn đoán tổ ấm, rồi 5 game có hình. Chạm dải chuỗi là vào Vườn Xanh (nút Điểm danh
 * duy nhất của Trang chủ nằm ở thẻ thành viên, khối này không lặp nút). Trạng thái điểm danh đọc cùng khoá `['loyalty-checkin']` với thẻ thành
 * viên nên không thêm request; khách chưa đăng nhập thấy chuỗi trống và lời mời, không có số giả. Bản web: components/home/green-play-hub.tsx.
 */
export function GreenPlayHub() {
  const navigate = useNavigate();
  const authed = useAuthStore((s) => s.status === 'authenticated');
  const wheelOn = usePublicConfig().eventWheelEnabled === true;
  const status = useQuery({ queryKey: ['loyalty-checkin'], queryFn: getDailyCheckInStatus, enabled: authed, staleTime: 60_000 });
  const data = authed ? status.data : undefined;
  const streak = playHubStreak(data);
  const day7 = playHubDay7Line({ gift: CHECKIN_DAY7_GIFT, wheelOn, day7Points: data?.rewards?.find((r) => r.day === 7)?.points ?? null });
  const go = (to: string) => {
    haptic('light');
    navigate(to);
  };
  const title = playHubCopy('title');
  const count = streak.done === null ? playHubCopy('streakGuest') : playHubCopy('streakCount', { n: streak.done });
  // Cả dải là MỘT nút vào vườn: chấm và dòng quà chỉ để nhìn, tên nút đọc đủ tiến độ và quà.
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

      <button type="button" data-testid="green-play-streak" aria-label={streakSpoken} className="tubu-gph-panel tubu-gph-streak tubu-press" onClick={() => go(GARDEN)}>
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
      </button>

      <HomeQuizCard variant="row" />

      <ul aria-label={playHubCopy('gamesLabel')} className="tubu-gph-games">
        {PLAY_HUB_GAMES.map((g) => (
          <li key={g.game}>
            <button
              type="button"
              data-game-link={g.game}
              aria-label={playHubGameTitle(g.game)}
              className="tubu-gph-game tubu-press"
              onClick={() => go(miniPlayPath.miniapp(g.game))}
            >
              <span className="tubu-gph-game-art" data-tone={g.tone}>
                <HubArtIcon art={g.art} />
              </span>
              <span className="tubu-gph-game-name">{g.short}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
