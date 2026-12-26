// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupportChatTab } from '../support-chat-tab';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';

const BRIDGE = {
  state: 'CONNECTED',
  since: '2026-10-23T03:05:00.000Z',
  lastError: null as string | null,
  zaloUid: 'z1',
  displayName: 'CSKH Tubu',
  avatar: null,
  checkedAt: '2026-10-23T03:06:00.000Z',
  groupId: 'G1',
  enabled: true,
  deaf: false,
  waitingCount: 0,
};

let mounted: Rendered[] = [];
let bridge: { status?: number; body: unknown };
const onOpenBridge = vi.fn();

const open = async (patch: Partial<typeof BRIDGE>, admin = true) => {
  bridge = { body: { ...BRIDGE, ...patch } };
  const r = render(<SupportChatTab isAdmin={admin} onOpenBridge={admin ? onOpenBridge : undefined} />);
  mounted.push(r);
  await flush();
  return r.container;
};
const alert = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-bridge-alert]');

const CUSTOMER = { id: 'u1', fullName: 'Lan', phone: '0900000001' };
let conversations: unknown[] = [];
beforeEach(() => {
  conversations = [];
  onOpenBridge.mockReset();
  const m = mockFetch({
    'support-chat/bridge': () => bridge,
    'support-chat/conversations/c1': { body: { id: 'c1', code: 'K7Q2', blocked: false, blockedAt: null, blockedByUserId: null, user: CUSTOMER, truncated: false, messages: [] } },
    'support-chat/conversations': () => ({ body: { items: conversations, nextCursor: null } }),
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

describe('Chat CSKH: dòng báo cầu nối Zalo', () => {
  it('đang kết nối: không có thẻ cầu nối, không có dòng báo, không nút đăng nhập hay công tắc', async () => {
    const c = await open({});
    expect(alert(c)).toBeNull();
    expect(c.querySelector('#bridge-h')).toBeNull();
    expect(c.querySelector('[role="switch"]')).toBeNull();
    expect(byText(c, 'button', 'Đăng nhập Zalo')).toBeNull();
    expect(c.textContent).toContain('Chưa có hội thoại nào.');
  });

  it('mất kết nối quá 10 phút: một dòng nói từ lúc nào, mấy cuộc đang chờ; chủ bấm "Nối lại" sang Cấu hình', async () => {
    const c = await open({ state: 'UNREACHABLE', waitingCount: 3 });
    expect(c.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(alert(c)!.textContent).toContain('Mất kết nối Zalo từ 10:05');
    expect(alert(c)!.textContent).toContain('3 cuộc chat chờ chuyển');
    click(byText(alert(c)!, 'button', 'Nối lại'));
    expect(onOpenBridge).toHaveBeenCalledTimes(1);
  });

  it('đang gõ dở câu trả lời mà sang Cấu hình nối lại: quay về Chat thì chữ còn nguyên', async () => {
    function Host() {
      const [away, setAway] = useState(false);
      return away ? <button type="button" onClick={() => setAway(false)}>Về Chat</button> : <SupportChatTab isAdmin onOpenBridge={() => setAway(true)} />;
    }
    bridge = { body: { ...BRIDGE, state: 'UNREACHABLE' } };
    conversations = [{ id: 'c1', code: 'K7Q2', blocked: false, lastMessageAt: null, user: CUSTOMER, lastMessage: null, needsAttention: false }];
    const r = render(<Host />);
    mounted.push(r);
    await flush();
    const replyBox = async () => {
      click(r.container.querySelector('[data-conv="c1"]'));
      await flush();
      return document.querySelector<HTMLTextAreaElement>('textarea[name="reply"]')!;
    };
    typeInto(await replyBox(), 'Dạ đơn mai giao');
    click(byText(r.container, 'button', 'Nối lại'));
    click(byText(r.container, 'button', 'Về Chat'));
    await flush();
    expect((await replyBox()).value).toBe('Dạ đơn mai giao');
  });

  it('nhân viên không mở được Cấu hình: dòng báo nhờ quản trị viên, không có nút', async () => {
    const c = await open({ state: 'KICKED' }, false);
    expect(alert(c)!.textContent).toContain('Nhờ quản trị viên nối lại');
    expect(alert(c)!.querySelector('button')).toBeNull();
  });

  it('chập chờn dưới 10 phút, hoặc chat với khách đang tắt: không báo động', async () => {
    expect(alert(await open({ state: 'CONNECTING', since: new Date(Date.now() - 60_000).toISOString() }))).toBeNull();
    expect(alert(await open({ state: 'NEED_QR', enabled: false }))).toBeNull();
    expect(alert(await open({ deaf: true, enabled: false }))).toBeNull();
    expect(alert(await open({ lastError: 'Không lưu được phiên', enabled: false }))).toBeNull();
  });

  it('đang báo mất kết nối mà lượt hỏi sau hỏng: giữ dòng báo và nút Nối lại', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    try {
      bridge = { body: { ...BRIDGE, state: 'UNREACHABLE', waitingCount: 3 } };
      const r = render(<SupportChatTab isAdmin onOpenBridge={onOpenBridge} />);
      mounted.push(r);
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(alert(r.container)!.textContent).toContain('3 cuộc chat chờ chuyển');
      bridge = { status: 500, body: {} };
      await act(() => vi.advanceTimersByTimeAsync(40_000));
      expect(alert(r.container)!.textContent).toContain('3 cuộc chat chờ chuyển');
      expect(byText(alert(r.container)!, 'button', 'Nối lại')).not.toBeNull();
      expect(r.container.textContent).toContain('Không tải được trạng thái cầu nối Zalo.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('báo đang kết nối mà không nhận được tin nhóm, hoặc còn lỗi: vẫn có dòng báo', async () => {
    expect(alert(await open({ deaf: true }))!.textContent).toContain('không nhận được tin từ nhóm Zalo');
    expect(alert(await open({ lastError: 'Không lưu được phiên' }))!.textContent).toContain('Không lưu được phiên');
  });

  it('không tải được trạng thái: nói rõ và có nút Thử lại', async () => {
    bridge = { status: 500, body: {} };
    const r = render(<SupportChatTab isAdmin onOpenBridge={onOpenBridge} />);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).toContain('Không tải được trạng thái cầu nối Zalo.');
    expect(byText(r.container, 'button', 'Thử lại')).not.toBeNull();
  });
});
