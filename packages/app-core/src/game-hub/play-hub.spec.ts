import { describe, expect, it } from 'vitest';
import { CHECKIN_DAY7_GIFT } from '@tubutree/shared-types';
import { FORBIDDEN_TERMS } from '../shop-copy';
import { PLAYABLE_MINI_GAMES } from '../game-mini/format';
import { PLAY_HUB_COPY, PLAY_HUB_COPY_MAX, PLAY_HUB_GAME_SHORT_MAX, PLAY_HUB_GAMES, playHubCopy, playHubDay7Line, playHubGameTitle, playHubStreak, type PlayHubCopyKey } from './play-hub';

const keys = Object.keys(PLAY_HUB_COPY) as PlayHubCopyKey[];

describe('PLAY_HUB_COPY', () => {
  it('không có thuật ngữ cấm', () => {
    for (const key of keys) for (const { pattern, use } of FORBIDDEN_TERMS) expect(PLAY_HUB_COPY[key], `${key}: dùng "${use}"`).not.toMatch(pattern);
  });
  it('mỗi khoá có ngân sách và nằm trong ngân sách khi điền số 4 chữ số', () => {
    expect(Object.keys(PLAY_HUB_COPY_MAX).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      const text = playHubCopy(key, { n: 7, day: 7, points: '1.234', spins: 1 });
      expect(text.length, `${key}: "${text}"`).toBeLessThanOrEqual(PLAY_HUB_COPY_MAX[key]);
    }
  });
});

describe('playHubStreak', () => {
  it('chưa có trạng thái: 7 chấm "chưa tới", không con số', () => {
    const v = playHubStreak(null);
    expect(v.dots.map((d) => d.state)).toEqual(Array(7).fill('next'));
    expect(v.done).toBeNull();
    expect(v.dots[6]).toMatchObject({ gift: true, spoken: 'Ngày 7: quà lớn' });
  });
  it('ngày 3 chưa điểm danh: 2 chấm xong, chấm 3 là hôm nay', () => {
    const v = playHubStreak({ checkedInToday: false, currentCycleDay: 3 });
    expect(v.dots.map((d) => d.state)).toEqual(['done', 'done', 'today', 'next', 'next', 'next', 'next']);
    expect(v.done).toBe(2);
    expect(v.dots[2]!.spoken).toBe('Ngày 3: hôm nay');
  });
  it('ngày 3 đã điểm danh: 3 chấm xong; `streakDay` thắng `currentCycleDay`', () => {
    const v = playHubStreak({ checkedInToday: true, currentCycleDay: 1, streakDay: 3 });
    expect(v.done).toBe(3);
    expect(v.checkedInToday).toBe(true);
  });
  it('số rác bị kẹp trong 1..7', () => {
    expect(playHubStreak({ checkedInToday: true, currentCycleDay: 99 }).done).toBe(7);
    expect(playHubStreak({ checkedInToday: false, currentCycleDay: Number.NaN }).dots[0]!.state).toBe('today');
  });
});

describe('playHubDay7Line', () => {
  const rewards = (day7: number) => Array.from({ length: 7 }, (_, i) => ({ day: i + 1, points: i === 6 ? day7 : 1000, claimed: false, isToday: i === 0 }));
  it('số điểm là ô Ngày 7 máy chủ trả (đã gồm quà Ngày 7), không phải riêng phần quà', () => {
    expect(playHubDay7Line({ rewards: rewards(2000 + CHECKIN_DAY7_GIFT.points), day7WheelSpins: 0 })).toBe('Ngày 7: +2.200 Điểm Xanh');
  });
  it('chỉ hứa lượt quay khi máy chủ báo Ngày 7 sẽ cộng lượt (day7WheelSpins > 0)', () => {
    expect(playHubDay7Line({ rewards: rewards(2200), day7WheelSpins: 1 })).toBe('Ngày 7: +2.200 Điểm Xanh + 1 lượt quay');
    // API cũ chưa trả trường: không hứa lượt.
    expect(playHubDay7Line({ rewards: rewards(2200) })).toBe('Ngày 7: +2.200 Điểm Xanh');
  });
  it('khách vãng lai (không nhận điểm), chưa có trạng thái hay ô Ngày 7 = 0: không có dòng quà', () => {
    expect(playHubDay7Line({ rewards: rewards(2200), pointsBlocked: 'GUEST', day7WheelSpins: 1 })).toBeNull();
    expect(playHubDay7Line(null)).toBeNull();
    expect(playHubDay7Line(undefined)).toBeNull();
    expect(playHubDay7Line({ rewards: rewards(0), day7WheelSpins: 1 })).toBeNull();
  });
});

describe('PLAY_HUB_GAMES', () => {
  it('đúng 5 game, đều là game chơi được, không trùng', () => {
    const ids = PLAY_HUB_GAMES.map((g) => g.game);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    for (const id of ids) expect(PLAYABLE_MINI_GAMES).toContain(id);
  });

  it('tên ngắn dưới ô vừa 2 dòng và là phần đầu của tên đủ (khách nhận ra đúng game)', () => {
    for (const g of PLAY_HUB_GAMES) {
      expect(g.short.length, g.short).toBeLessThanOrEqual(PLAY_HUB_GAME_SHORT_MAX);
      expect(g.short.split(' ').length, g.short).toBeLessThanOrEqual(2);
      expect(playHubGameTitle(g.game).startsWith(g.short), `${g.short} / ${playHubGameTitle(g.game)}`).toBe(true);
    }
  });
});
