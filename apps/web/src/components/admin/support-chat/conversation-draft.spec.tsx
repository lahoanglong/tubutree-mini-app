// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { ConversationDetail } from './conversation-detail';
import { byText, click, flush, remount, render, typeInto, type Rendered } from '@/test-utils/dom';

const detail = (id: string) => ({ id, code: id, blocked: false, blockedAt: null, blockedByUserId: null, user: { id: `u-${id}`, fullName: 'Lan', phone: '0900000001' }, truncated: false, messages: [] });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const box = () => document.querySelector<HTMLTextAreaElement>('textarea[name="reply"]')!;

let mounted: Rendered | null = null;
let qc: QueryClient;
let release: (r: Response) => void;

const show = async (id: string, settle: () => Promise<unknown> = flush) => {
  const ui = <ConversationDetail key={id} id={id} />;
  if (mounted) remount(mounted, ui, qc);
  else mounted = render(ui, qc);
  await settle();
};
const start = async (settle?: () => Promise<unknown>) => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Promise<Response>((r) => (release = r));
      return json(detail(url.includes('c2') ? 'c2' : 'c1'));
    }),
  );
  await show('c1', settle);
};
const sendDraft = async () => {
  typeInto(box(), 'Dạ đơn mai giao');
  click(byText(mounted!.container, 'button', 'Gửi trả lời'));
  await flush();
};
const answer = async (r: Response) => {
  release(r);
  await flush();
};

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Chat CSKH: chữ trả lời đang gõ', () => {
  it('gửi rồi sang khách khác ngay: quay lại lúc đang gửi hay đã gửi xong, ô đều trống để không gửi hai lần', async () => {
    await start();
    await sendDraft();
    await show('c2');
    expect(box().value).toBe('');
    await show('c1');
    expect(box().value).toBe('');
    await show('c2');
    await answer(json({ id: 'm9' }));
    await show('c1');
    expect(box().value).toBe('');
  });

  it('gửi hỏng sau khi đã sang khách khác: quay lại thì chữ còn nguyên để gửi lại', async () => {
    await start();
    await sendDraft();
    await show('c2');
    await answer(json({ message: 'hỏng' }, 500));
    await show('c1');
    expect(box().value).toBe('Dạ đơn mai giao');
  });

  it('ở lại màn: đang gửi thì chữ còn trong ô, gửi xong thì ô trống, mở lại vẫn trống', async () => {
    await start();
    await sendDraft();
    expect(box().value).toBe('Dạ đơn mai giao');
    await answer(json({ id: 'm9' }));
    expect(box().value).toBe('');
    await show('c2');
    await show('c1');
    expect(box().value).toBe('');
  });

  it('để yên sáu phút rồi sang chỗ khác: chữ gõ dở vẫn còn', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const tick = () => act(() => vi.advanceTimersByTimeAsync(10));
    await start(tick);
    typeInto(box(), 'Dạ em kiểm tra');
    await act(() => vi.advanceTimersByTimeAsync(6 * 60_000));
    await show('c2', tick);
    await show('c1', tick);
    expect(box().value).toBe('Dạ em kiểm tra');
  });

  it('mở hội thoại đã lâu mới gõ: sang chỗ khác vài phút rồi về, chữ vẫn còn', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const tick = () => act(() => vi.advanceTimersByTimeAsync(10));
    await start(tick);
    await act(() => vi.advanceTimersByTimeAsync(28 * 60_000));
    typeInto(box(), 'Dạ em kiểm tra');
    await show('c2', tick);
    await act(() => vi.advanceTimersByTimeAsync(3 * 60_000));
    await show('c1', tick);
    expect(box().value).toBe('Dạ em kiểm tra');
  });
});
