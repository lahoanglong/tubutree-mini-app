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
  it('Vòng quay bật: hứa cả điểm và lượt quay (số từ CHECKIN_DAY7_GIFT)', () => {
    expect(playHubDay7Line({ gift: CHECKIN_DAY7_GIFT, wheelOn: true })).toBe('Ngày 7: +200 Điểm Xanh + 1 lượt quay');
  });
  it('Vòng quay tắt: không hứa lượt quay', () => {
    expect(playHubDay7Line({ gift: CHECKIN_DAY7_GIFT, wheelOn: false })).toBe('Ngày 7: +200 Điểm Xanh');
  });
  it('ô Ngày 7 = 0 (admin tắt điểm danh): không có dòng quà', () => {
    expect(playHubDay7Line({ gift: CHECKIN_DAY7_GIFT, wheelOn: true, day7Points: 0 })).toBeNull();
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
