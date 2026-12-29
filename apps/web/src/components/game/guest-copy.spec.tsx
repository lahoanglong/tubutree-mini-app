// @vitest-environment jsdom
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { GameProfile } from '@tubutree/app-core/api/game';
import type { CheckInStatusResponse } from '@tubutree/app-core/api/loyalty';
import { render, type Rendered } from '@/test-utils/dom';

vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));

import { CheckInStreak } from './checkin-streak';
import { GameLoginGate } from './game-states';
import { GardenDayActions } from './garden-day-actions';

// Pinned before the fixtures read the clock: the components decide "today" from their own reading.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T12:00:00+07:00'), shouldAdvanceTime: true });
afterAll(() => vi.useRealTimers());

const PROFILE = { streakDays: 0, totalSeeds: 5, dailyLoginSeeds: 10, firstCheckinBonus: 0, lastCheckInAt: new Date().toISOString(), lastDewAt: null } as unknown as GameProfile;
const STATUS = { checkedInToday: false, streakDays: 0, streakDay: 1, currentCycleDay: 1, rewards: Array.from({ length: 7 }, (_, i) => ({ day: i + 1, points: 1000, claimed: false, isToday: i === 0 })) } as unknown as CheckInStatusResponse;

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const streak = (status: CheckInStatusResponse) => {
  mounted = render(<CheckInStreak profile={PROFILE} status={status} onBuyFreeze={vi.fn()} freezePending={false} onCollectDew={vi.fn()} dewPending={false} onNeedWater={vi.fn()} />);
  return mounted.container;
};
const actions = (pointsBlocked: boolean, onClaim = vi.fn()) => {
  mounted = render(
    <GardenDayActions profile={PROFILE} streakDays={0} pointsPending pointsBlocked={pointsBlocked} waterPending={false} checkInPending={false} onClaim={onClaim} onWater={vi.fn()} onHarvest={vi.fn()} onEarn={vi.fn()} onRules={vi.fn()} />,
  );
  return { c: mounted.container, onClaim };
};

describe('CheckInStreak (web): câu phụ theo khách vãng lai', () => {
  it('user thật: hứa kèm Điểm Xanh', () => {
    expect(streak(STATUS).textContent).toContain('Nhận +10💧 và Điểm Xanh mỗi ngày');
  });
  it('khách vãng lai (pointsBlocked): chỉ giọt nước, không chữ Điểm Xanh', () => {
    const c = streak({ ...STATUS, pointsBlocked: 'GUEST' });
    expect(c.textContent).toContain('Nhận +10💧 mỗi ngày');
    expect(c.textContent).not.toContain('Điểm Xanh');
  });
});

describe('GameLoginGate (web): lối xem quà của khách chưa đăng nhập', () => {
  it('mở tab Đổi quà của Ưu đãi', () => {
    mounted = render(<GameLoginGate returnTo="/vuon-xanh" />);
    const link = Array.from(mounted.container.querySelectorAll('a')).find((a) => a.textContent === 'Xem quà đổi Điểm Xanh');
    expect(link?.getAttribute('href')).toBe('/uu-dai?tab=rewards');
  });
});

describe('GardenDayActions (web): nhãn nút Điểm danh khi còn dở phần điểm danh', () => {
  it('user thật: "Nhận Điểm Xanh hôm nay"', () => {
    expect(actions(false).c.textContent).toContain('Nhận Điểm Xanh hôm nay');
  });
  it('khách vãng lai: "Điểm danh hôm nay", không hứa Điểm Xanh, vẫn gọi onClaim', () => {
    const { c, onClaim } = actions(true);
    expect(c.textContent).toContain('Điểm danh hôm nay');
    expect(c.textContent).not.toContain('Điểm Xanh');
    c.querySelector<HTMLButtonElement>('.tubu-day-btn--checkin')!.click();
    expect(onClaim).toHaveBeenCalledTimes(1);
  });
});
