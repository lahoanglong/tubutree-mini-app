import { describe, expect, it } from 'vitest';
import type { EventQuest } from '../api/event-quests';
import { SORT_BIN_LABELS, canTapSort, gameSecondsLeft, questAction, questSub, questsCopy, todayLine } from './event-quests';

const quest = (over: Partial<EventQuest>): EventQuest => ({
  id: 'q1',
  kind: 'SOCIAL',
  platform: 'tiktok',
  title: 'Theo dõi TikTok',
  url: 'https://www.tiktok.com/@x',
  reward: 1,
  period: 'ONCE',
  max: 1,
  verify: 'link',
  done: 0,
  openedAt: null,
  waitMs: null,
  ...over,
});

describe('questAction', () => {
  it('kênh: chưa mở → Mở; vừa mở → chờ đếm ngược theo giờ máy chủ; đủ chờ → Nhận', () => {
    expect(questAction(quest({}), 0)).toMatchObject({ kind: 'open', label: 'Mở' });
    expect(questAction(quest({ waitMs: 4_000 }), 1_000)).toMatchObject({ kind: 'wait', label: 'Chờ 3 giây' });
    expect(questAction(quest({ waitMs: 4_000 }), 4_000)).toMatchObject({ kind: 'claim', label: 'Nhận +1 lượt' });
  });

  it('đã nhận đủ trong kỳ → Đã nhận, không bấm được', () => {
    expect(questAction(quest({ done: 1 }), 0)).toMatchObject({ kind: 'done', label: 'Đã nhận' });
  });

  it('chia sẻ thẻ trúng → nút Chia sẻ; mời bạn → Nhận lượt (máy chủ đếm bạn)', () => {
    expect(questAction(quest({ kind: 'SHARE_WIN', verify: 'share', url: null }), 0)).toMatchObject({ kind: 'share', label: 'Chia sẻ' });
    expect(questAction(quest({ kind: 'INVITE', verify: 'invite', url: null, max: 3, reward: 2 }), 0)).toMatchObject({
      kind: 'claim',
      label: 'Nhận +2 lượt',
    });
  });
});

describe('questSub', () => {
  it('nói số lượt, mỗi ngày hay một lần, và giới hạn bạn mời', () => {
    expect(questSub(quest({}))).toBe('+1 lượt quay');
    expect(questSub(quest({ period: 'DAILY' }))).toBe('+1 lượt quay mỗi ngày');
    expect(questSub(quest({ kind: 'INVITE', verify: 'invite', max: 3, done: 1 }))).toBe('+1 lượt mỗi bạn mới đã quay · 1/3 bạn');
  });
});

describe('todayLine', () => {
  it('nêu số lượt thêm còn nhận được hôm nay', () => {
    expect(todayLine({ usedToday: 1, roomToday: 2 }, 3)).toBe('Hôm nay còn nhận thêm được 2/3 lượt.');
    expect(todayLine({ usedToday: 3, roomToday: 0 }, 3)).toBe(questsCopy.capReached);
  });
});

describe('Phân loại rác', () => {
  it('đủ 4 thùng có tên tiếng Việt', () => {
    expect(Object.keys(SORT_BIN_LABELS).sort()).toEqual(['food', 'hazard', 'other', 'recycle']);
  });

  it('đếm giờ không âm', () => {
    expect(gameSecondsLeft(40, 0, 12_400)).toBe(28);
    expect(gameSecondsLeft(40, 0, 99_000)).toBe(0);
  });

  it('nhịp chạm không nhanh hơn máy chủ chấp nhận (400 ms/món tính từ lúc bắt đầu)', () => {
    expect(canTapSort(0, 0, 399)).toBe(false);
    expect(canTapSort(0, 0, 400)).toBe(true);
    expect(canTapSort(74, 0, 30_000)).toBe(true);
    expect(canTapSort(75, 0, 30_399)).toBe(false);
  });
});
