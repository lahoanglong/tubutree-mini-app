// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngagementTab } from './engagement-tab';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';

const MISSION = { id: 'm1', code: 'FIRST_ORDER', title: 'Đơn đầu tiên', description: 'Hoàn tất đơn đầu', rewardPoints: 30_000, goal: 1, isRepeatable: true, kind: 'ORDER_COUNT', disabled: true, claimedCount: 12 };
const SEASON = { id: 's1', name: 'Mùa Xuân', theme: 'Hoa', region: 'Hà Nội', startAt: '2026-03-01T00:00:00.000Z', endAt: '2026-04-01T00:00:00.000Z', status: 'ENDED' };
const QUIZ = { id: 'q1', question: 'Chai nhựa phân huỷ sau bao lâu?', options: ['5 năm', '450 năm', '10 ngày'], correct: 1, category: 'tai_che', difficulty: 2, explanation: 'Khoảng 450 năm.', waterReward: 10 };

let mounted: Rendered[] = [];
let patches: unknown[] = [];
beforeEach(() => {
  patches = [];
  const m = mockFetch({
    '/admin/engagement/seasons': { body: [SEASON] },
    '/admin/engagement/quiz': { body: { data: [QUIZ], meta: { page: 1, limit: 20, total: 1 } } },
    '/admin/engagement/missions': (init) => {
      if (init?.method !== 'PATCH') return { body: [MISSION] };
      patches.push(JSON.parse(String(init.body)));
      return { body: MISSION };
    },
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  window.history.replaceState(null, '', '/admin');
  vi.unstubAllGlobals();
});

const until = async (ready: () => unknown) => {
  for (let i = 0; i < 40 && !ready(); i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
};
const open = async (hash = '') => {
  window.history.replaceState(null, '', `/admin?tab=engagement${hash}`);
  const r = render(<EngagementTab />);
  mounted.push(r);
  await flush();
  return r.container;
};
const tab = (c: HTMLElement, name: string) => byText(c, '[role="tab"]', name);
const drawer = () => document.querySelector<HTMLElement>('[role="dialog"]');

describe('Nhiệm vụ: ba tab con', () => {
  it('mở sẵn Nhiệm vụ; Mùa và Câu đố chỉ hiện khi bấm, có dấu # trên URL', async () => {
    const c = await open();
    expect([...c.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['Nhiệm vụ', 'Mùa', 'Câu đố']);
    expect(c.querySelector('[data-mission]')).not.toBeNull();
    expect(c.querySelector('[data-season]')).toBeNull();
    expect(c.querySelector('[data-quiz]')).toBeNull();
    click(tab(c, 'Mùa'));
    await flush();
    expect(window.location.hash).toBe('#mua');
    expect(c.querySelector('[data-season="s1"]')).not.toBeNull();
    click(tab(c, 'Câu đố'));
    await until(() => c.querySelector('[data-quiz]'));
    expect(window.location.hash).toBe('#cau-do');
    expect(c.querySelector('[data-quiz="q1"]')).not.toBeNull();
  });

  it('link #cau-do mở thẳng Câu đố', async () => {
    const c = await open('#cau-do');
    await until(() => c.querySelector('[data-quiz]'));
    expect(c.querySelector('[data-quiz="q1"]')).not.toBeNull();
    expect(c.querySelector('[data-mission]')).toBeNull();
  });

  it.each([
    ['', 'Thêm nhiệm vụ', 'input[name="rewardPoints"]'],
    ['#mua', 'Thêm mùa', 'input[name="season-name"]'],
    ['#cau-do', 'Thêm câu đố', 'textarea[name="question"]'],
  ])('nút Thêm ở %s mở ngăn "%s"', async (hash, name, field) => {
    const c = await open(hash);
    expect(c.querySelector(field)).toBeNull();
    click(c.querySelector(`button[aria-label="${name}"]`));
    await until(() => document.querySelector(field));
    expect(drawer()!.querySelector('h2')!.textContent).toBe(name);
    expect(drawer()!.querySelector(field)).not.toBeNull();
  });
});

describe('Nhiệm vụ: mỗi nhiệm vụ một dòng', () => {
  it('dòng đủ tiêu đề, điểm, loại, mục tiêu, lặp lại, lượt nhận, mô tả, nhãn tạm dừng; không có ô nhập', async () => {
    const row = (await open()).querySelector<HTMLElement>('[data-mission="FIRST_ORDER"]')!;
    for (const part of ['Đơn đầu tiên', '30.000 điểm', 'Mục tiêu 1', 'lặp lại', '12 lượt đã nhận', 'Hoàn tất đơn đầu', 'Đang tạm dừng']) expect(row.textContent).toContain(part);
    expect(row.querySelector('input, textarea, select')).toBeNull();
    expect(row.querySelectorAll('button')).toHaveLength(2);
  });

  it('"Sửa" mở ngăn với chữ hiện có và lời nhắc điểm mới chỉ cho lượt sau; lưu xong ngăn đóng, dòng báo Đã lưu', async () => {
    const c = await open();
    const row = c.querySelector<HTMLElement>('[data-mission="FIRST_ORDER"]')!;
    click(byText(row, 'button', 'Sửa'));
    await flush();
    expect(drawer()!.querySelector<HTMLInputElement>('input[name="title"]')!.value).toBe('Đơn đầu tiên');
    expect(drawer()!.textContent).toContain('lượt nhận sau khi lưu');
    typeInto(drawer()!.querySelector('input[name="rewardPoints"]'), '40000');
    click(byText(drawer()!, 'button', 'Lưu'));
    await flush();
    expect(drawer()).toBeNull();
    expect(row.textContent).toContain('Đã lưu');
  });

  it('sửa hai lần liền khi danh sách chưa tải mới: lần sau chỉ gửi ô đã đổi, không kéo điểm về số cũ', async () => {
    const c = await open();
    const row = c.querySelector<HTMLElement>('[data-mission="FIRST_ORDER"]')!;
    const edit = async (field: string, value: string) => {
      click(byText(row, 'button', 'Sửa'));
      await flush();
      typeInto(drawer()!.querySelector(`input[name="${field}"]`), value);
      click(byText(drawer()!, 'button', 'Lưu'));
      await flush();
    };
    await edit('rewardPoints', '40000');
    await edit('title', 'Đơn đầu');
    expect(patches).toEqual([{ rewardPoints: 40000 }, { title: 'Đơn đầu' }]);
  });
});
