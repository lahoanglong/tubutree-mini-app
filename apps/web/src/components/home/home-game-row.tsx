import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Flame, Gamepad2, Sprout } from 'lucide-react';
import { miniGameTitle, miniPlayPath, type PlayableMiniGame } from '@tubutree/app-core/game-mini/format';
import { pointsSummary } from '@tubutree/app-core/points-summary';
import { checkInQuery, loyaltyQuery } from '@tubutree/app-core/queries/loyalty';
import { formatNumber } from '@/components/game/format';
import { SectionHeader } from '@/components/mini';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';

/** Các trò THẬT của hệ thống game có sẵn (cùng đường dẫn `miniPlayPath` với màn chơi của Vườn Xanh); Trang chủ chỉ nối tới, không tạo trò mới. */
const GAMES: readonly PlayableMiniGame[] = ['daily_quiz', 'eco_merge', 'green_conveyor', 'basket'];
export const HOME_GAME_LINKS = GAMES.map((g) => ({ game: g, title: miniGameTitle(g), href: miniPlayPath.web(g) }));

const LINK = 'tubu-press flex min-h-11 items-center gap-2 rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 text-sm font-semibold text-[color:var(--color-text-primary)]';

/**
 * Dòng mời chơi cho khách ĐÃ đăng nhập: chuỗi ngày điểm danh hiện tại và tổng Điểm Xanh đang có (đọc từ hai truy vấn Điểm danh và Hạng có sẵn, cùng khoá với Vườn Xanh và Ưu đãi, nên không thêm lời gọi
 * nào khi khách đã mở các trang đó). Bấm là nhảy vào Vườn Xanh. Chưa đăng nhập, đang tải hay tải lỗi thì KHÔNG vẽ gì (không số giả, không khung rỗng): dải bên dưới vẫn đủ lối vào.
 * Chỉ đọc: không cộng điểm, không đổi chuỗi, không tính lại công thức điểm (số do máy chủ trả).
 */
function GameTeaser() {
  const authed = useAuthPhase() === 'authenticated';
  const checkIn = useQuery({ ...checkInQuery(coreHttp), enabled: authed, staleTime: 60_000 });
  const loyalty = useQuery({ ...loyaltyQuery(coreHttp), enabled: authed, staleTime: 60_000 });
  if (!authed || !checkIn.data || !loyalty.data) return null;
  const streak = Math.max(0, Math.floor(checkIn.data.streakDays));
  const points = pointsSummary(loyalty.data).total;
  const todo = checkIn.data.checkedInToday ? null : 'Điểm danh hôm nay';
  return (
    <Link
      href="/vuon-xanh"
      data-testid="home-game-teaser"
      aria-label={`Chuỗi điểm danh ${streak} ngày, ${formatNumber(points)} Điểm Xanh${todo ? `. ${todo}` : ''}`}
      className="tubu-press mb-2 flex min-h-11 items-center justify-between gap-3 rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 text-sm"
    >
      <span className="flex min-w-0 items-center gap-2 tabular-nums">
        <Flame className="h-4 w-4 flex-none" aria-hidden="true" />
        <span className="min-w-0 truncate">
          Chuỗi <b data-teaser-streak>{streak}</b> ngày · <b data-teaser-points>{formatNumber(points)}</b> Điểm Xanh
        </span>
      </span>
      {todo ? <span className="flex-none font-semibold">{todo}</span> : null}
    </Link>
  );
}

/**
 * Dải "Chơi game nhận Điểm Xanh"của khối Game: Điểm danh hằng ngày (ở Vườn Xanh) và các trò có sẵn (Quiz hằng ngày, Ghép xanh, Băng chuyền xanh, Giỏ hàng xanh).
 * Nội dung tĩnh, mọi lối là liên kết thật; thưởng, lượt chơi và cờ game do chính màn chơi quyết định (không lặp luật ở Trang chủ).
 */
export function HomeGameRow() {
  return (
    <section aria-label="Chơi game nhận Điểm Xanh" data-testid="home-game-row" style={{ marginTop: 'var(--space-block)' }}>
      <SectionHeader title="Chơi game nhận Điểm Xanh" action={{ to: '/vuon-xanh' }} />
      <GameTeaser />
      <ul role="list" className="m-0 grid list-none grid-cols-2 gap-2 p-0 md:grid-cols-5">
        <li className="min-w-0">
          <Link href="/vuon-xanh" data-game-link="checkin" className={LINK}>
            <Sprout className="h-4 w-4 flex-none" aria-hidden="true" />
            <span className="min-w-0 truncate">Điểm danh</span>
          </Link>
        </li>
        {HOME_GAME_LINKS.map((g) => (
          <li key={g.game} className="min-w-0">
            <Link href={g.href} data-game-link={g.game} className={LINK}>
              <Gamepad2 className="h-4 w-4 flex-none" aria-hidden="true" />
              <span className="min-w-0 truncate">{g.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
