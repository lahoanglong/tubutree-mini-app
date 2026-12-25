// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render as mount, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), zaloLink: vi.fn(async () => {}), logout: vi.fn(async () => {}), push: vi.fn(), cfg: { zaloLinkPublic: true } as Record<string, unknown> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => m.cfg }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ startZaloLink: m.zaloLink, logout: m.logout }) }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message, loadErrorText: (e: Error) => e.message }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({ AuthLoading: () => null, SessionUnavailable: () => null, LoginRequired: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { loginHref } from '@/lib/return-to';
import { saveZaloLinkResult, takeZaloLinkResult } from '@/lib/zalo-link';
import { EcoQuizView } from './eco-quiz-view';
import { SortGameView } from './sort-game-view';

const needZalo = () => Object.assign(new Error('Bạn đăng nhập bằng Zalo để quay nhé.'), { status: 400, code: 'NEED_ZALO' });
const quiz = { done: false, passScore: 1, tickets: 1, questions: [{ id: 'c1', question: 'Câu một', options: ['A', 'B'] }] };

let mounted: Rendered[] = [];
const render = async (ui: React.ReactElement) => {
  const r = mount(ui);
  mounted.push(r);
  await flush();
  return r.container;
};
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
const LINK = 'Đăng nhập bằng Zalo';

beforeEach(() => {
  vi.clearAllMocks();
  m.cfg = { zaloLinkPublic: true };
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('sự kiện bắt buộc Zalo, tài khoản chưa nối Zalo (web)', () => {
  it('Đố vui: hiện nút nối Zalo quay lại đúng trang, không hiện lỗi trần', async () => {
    m.get.mockRejectedValue(needZalo());
    const root = await render(<EcoQuizView slug="noel-2026" />);
    expect(root.querySelector('[role=alert]')).toBeNull();
    await act(async () => click(button(root, LINK)));
    expect(m.zaloLink).toHaveBeenCalledWith('/su-kien/noel-2026/do-vui');
  });

  it('Đố vui: sự kiện vừa bật bắt buộc Zalo lúc khách đang làm, nộp bài thì hiện nút nối Zalo', async () => {
    m.get.mockResolvedValue(quiz);
    m.post.mockRejectedValue(needZalo());
    const root = await render(<EcoQuizView slug="noel-2026" />);
    await act(async () => click(root.querySelector('input')!));
    await act(async () => click(button(root, 'Nộp bài')));
    await flush();
    expect(root.querySelector('[role=alert]')).toBeNull();
    expect(button(root, LINK)).toBeDefined();
  });

  it('Phân loại rác: bấm Bắt đầu thì hiện nút nối Zalo thay cho lỗi và nút Bắt đầu', async () => {
    m.post.mockRejectedValue(needZalo());
    const root = await render(<SortGameView slug="noel-2026" />);
    await act(async () => click(button(root, 'Bắt đầu')));
    await flush();
    expect(root.querySelector('[role=alert]')).toBeNull();
    expect(button(root, 'Bắt đầu')).toBeUndefined();
    await act(async () => click(button(root, LINK)));
    expect(m.zaloLink).toHaveBeenCalledWith('/su-kien/noel-2026/phan-loai-rac');
  });

  it('Zalo mở ở ứng dụng, trang này không rời đi: nút khoá trong lúc mở rồi bấm lại được', async () => {
    m.get.mockRejectedValue(needZalo());
    const root = await render(<EcoQuizView slug="noel-2026" />);
    vi.useFakeTimers();
    try {
      await act(async () => click(button(root, LINK)));
      expect(button(root, 'Đang mở Zalo…').disabled).toBe(true);
      await act(async () => vi.advanceTimersByTime(5_000));
      expect(button(root, LINK).disabled).toBe(false);
      await act(async () => click(button(root, LINK)));
      expect(m.zaloLink).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('từ Zalo quay lại mà nối không được: thẻ nói lý do một lần', async () => {
    saveZaloLinkResult({ kind: 'failed', message: 'Zalo này đã gắn với tài khoản khác.' });
    m.get.mockRejectedValue(needZalo());
    const root = await render(<EcoQuizView slug="noel-2026" />);
    expect(root.querySelector('[role=alert]')?.textContent).toBe('Zalo này đã gắn với tài khoản khác.');
    expect(takeZaloLinkResult()).toBeNull();
  });

  it('Zalo đã thuộc tài khoản khác: nút đăng xuất rồi vào trang đăng nhập, quay lại đúng trang đố vui', async () => {
    saveZaloLinkResult({ kind: 'conflict', message: 'Zalo này đã gắn với tài khoản khác.' });
    m.get.mockRejectedValue(needZalo());
    const root = await render(<EcoQuizView slug="noel-2026" />);
    await act(async () => click(button(root, 'Đăng xuất và vào bằng Zalo')));
    await flush();
    expect(m.zaloLink).not.toHaveBeenCalled();
    expect(m.logout).toHaveBeenCalledTimes(1);
    expect(m.push).toHaveBeenCalledWith(loginHref('/su-kien/noel-2026/do-vui'));
  });

  it('cờ nối Zalo trên web tắt: vẫn có nút đăng nhập Zalo quay lại đúng trang, không để khách ở ngõ cụt chỉ có chữ', async () => {
    m.cfg = { zaloLinkPublic: false };
    m.get.mockRejectedValue(needZalo());
    const root = await render(<EcoQuizView slug="noel-2026" />);
    expect(root.textContent).toContain('dành cho tài khoản Zalo');
    await act(async () => click(button(root, LINK)));
    expect(m.zaloLink).toHaveBeenCalledWith('/su-kien/noel-2026/do-vui');
  });

  it('lỗi khác vẫn báo như cũ', async () => {
    m.get.mockRejectedValue(Object.assign(new Error('Đố vui chưa mở.'), { status: 400, code: null }));
    const root = await render(<EcoQuizView slug="noel-2026" />);
    expect(root.querySelector('[role=alert]')?.textContent).toBe('Đố vui chưa mở.');
    expect(button(root, LINK)).toBeUndefined();
  });
});
