import Link from 'next/link';
import { Gamepad2, Sprout } from 'lucide-react';
import { miniGameTitle, miniPlayPath, type PlayableMiniGame } from '@tubutree/app-core/game-mini/format';
import { SectionHeader } from '@/components/mini';

/** Các trò THẬT của hệ thống game có sẵn (cùng đường dẫn `miniPlayPath` với màn chơi của Vườn Xanh); Trang chủ chỉ nối tới, không tạo trò mới. */
const GAMES: readonly PlayableMiniGame[] = ['daily_quiz', 'eco_merge', 'green_conveyor', 'basket'];
export const HOME_GAME_LINKS = GAMES.map((g) => ({ game: g, title: miniGameTitle(g), href: miniPlayPath.web(g) }));

const LINK = 'tubu-press flex min-h-11 items-center gap-2 rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 text-sm font-semibold text-[color:var(--color-text-primary)]';

/**
 * Dải "Chơi game nhận Điểm Xanh" của khối Game: Điểm danh hằng ngày (ở Vườn Xanh) và các trò có sẵn (Quiz hằng ngày, Ghép xanh, Băng chuyền xanh, Giỏ hàng xanh).
 * Nội dung tĩnh, mọi lối là liên kết thật; thưởng, lượt chơi và cờ game do chính màn chơi quyết định (không lặp luật ở Trang chủ).
 */
export function HomeGameRow() {
  return (
    <section aria-label="Chơi game nhận Điểm Xanh" data-testid="home-game-row" style={{ marginTop: 'var(--space-block)' }}>
      <SectionHeader title="Chơi game nhận Điểm Xanh" action={{ to: '/vuon-xanh' }} />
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
