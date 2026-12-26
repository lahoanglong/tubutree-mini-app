// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { ConversationDetail } from './conversation-detail';
import { byText, click, flush, remount, render, typeInto, type Rendered } from '@/test-utils/dom';

let viewer = 'nv-a';
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => ({ user: { id: viewer } }) }));

const detail = (id: string) => ({ id, code: id, blocked: false, blockedAt: null, blockedByUserId: null, user: { id: `u-${id}`, fullName: 'Lan', phone: '0900000001' }, truncated: false, messages: [] });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const box = () => document.querySelector<HTMLTextAreaElement>('textarea[name="reply"]')!;

let mounted: Rendered | null = null;
let qc: QueryClient;
let release: (r: Response) => void;
let posts: { url: string; body: string }[] = [];

const show = async (id: string, settle: () => Promise<unknown> = flush) => {
  const ui = <ConversationDetail key={id} id={id} />;
  if (mounted) remount(mounted, ui, qc);
  else mounted = render(ui, qc);
  await settle();
};
const start = async (settle?: () => Promise<unknown>) => {
  posts = [];
  viewer = 'nv-a';
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push({ url, body: (JSON.parse(String(init.body)) as { body: string }).body });
        return new Promise<Response>((r) => (release = r));
      }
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
const alertText = () => Array.from(document.querySelectorAll('[data-detail-error]')).map((e) => e.textContent).join('|');
const submit = async () => {
  click(document.querySelector('button[type="submit"]'));
  await flush();
};
const failure = () => json({ message: 'Máy chủ đang bận.' }, 503);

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

describe('Chat CSKH: lệnh gửi hỏng hay chậm không làm mất tin', () => {
  it('sang khách khác rồi quay lại lúc đang gửi, máy chủ báo hỏng: chữ trở lại ô, có dòng lỗi, bấm Gửi là gửi lại đúng tin', async () => {
    await start();
    await sendDraft();
    await show('c2');
    await show('c1');
    await answer(failure());
    expect(box().value).toBe('Dạ đơn mai giao');
    expect(alertText()).not.toBe('');
    await submit();
    expect(posts.map((p) => p.body)).toEqual(['Dạ đơn mai giao', 'Dạ đơn mai giao']);
    expect(posts[1]!.url).toContain('/c1/');
    await answer(json({ id: 'm9' }));
    expect(box().value).toBe('');
    expect(alertText()).toBe('');
  });

  it('hỏng lúc đang ở khách khác: khách đang xem không có lỗi hay chữ lạ, quay lại mới thấy dòng lỗi', async () => {
    await start();
    await sendDraft();
    await show('c2');
    await answer(failure());
    expect(box().value).toBe('');
    expect(alertText()).toBe('');
    await show('c1');
    expect(alertText()).not.toBe('');
  });

  it('quay lại lúc tin trước chưa gửi xong: nút vẫn báo Đang gửi, bấm không gửi thêm', async () => {
    await start();
    await sendDraft();
    await show('c2');
    await show('c1');
    typeInto(box(), 'Tin hai');
    expect(byText(mounted!.container, 'button', 'Đang gửi…')).not.toBeNull();
    await submit();
    expect(posts).toHaveLength(1);
    await answer(json({ id: 'm9' }));
    expect(box().value).toBe('Tin hai');
  });

  it('quay lại gõ tin khác rồi tin trước mới báo hỏng: giữ tin đang gõ, dòng lỗi ghi lại tin chưa gửi', async () => {
    await start();
    await sendDraft();
    await show('c2');
    await show('c1');
    typeInto(box(), 'Tin hai');
    await answer(failure());
    expect(box().value).toBe('Tin hai');
    expect(alertText()).toContain('Dạ đơn mai giao');
  });

  it('gõ tin thứ hai lúc tin đầu chưa xong rồi sang khách khác: quay lại tin thứ hai còn nguyên', async () => {
    await start();
    await sendDraft();
    typeInto(box(), 'Tin hai');
    await show('c2');
    await answer(json({ id: 'm9' }));
    await show('c1');
    expect(box().value).toBe('Tin hai');
  });

  it('sửa chữ lúc đang gửi: gửi xong phần vừa sửa còn trong ô', async () => {
    await start();
    await sendDraft();
    typeInto(box(), 'Dạ đơn chiều mai giao');
    await answer(json({ id: 'm9' }));
    expect(box().value).toBe('Dạ đơn chiều mai giao');
    await show('c2');
    await show('c1');
    expect(box().value).toBe('Dạ đơn chiều mai giao');
  });

  it('gõ tiếp xuống dòng dưới tin đang gửi: gửi xong ô chỉ còn phần mới, không gửi lặp phần đã tới khách', async () => {
    await start();
    await sendDraft();
    typeInto(box(), 'Dạ đơn mai giao\nTin hai');
    await answer(json({ id: 'm9' }));
    expect(box().value).toBe('Tin hai');
  });

  it('xoá ô lúc đang gửi rồi lệnh gửi hỏng: chữ trở lại ô và được giữ khi sang khách khác', async () => {
    await start();
    await sendDraft();
    typeInto(box(), '');
    await answer(failure());
    expect(box().value).toBe('Dạ đơn mai giao');
    await show('c2');
    await show('c1');
    expect(box().value).toBe('Dạ đơn mai giao');
  });

  it('gửi rồi đăng xuất, lệnh gửi hỏng sau đó: người kế tiếp không thấy chữ hay dòng lỗi, người gửi đăng nhập lại thì thấy', async () => {
    await start();
    await sendDraft();
    mounted!.unmount();
    mounted = null;
    qc.clear();
    await answer(failure());
    viewer = 'nv-b';
    await show('c1');
    expect(box().value).toBe('');
    expect(alertText()).toBe('');
    mounted!.unmount();
    mounted = null;
    viewer = 'nv-a';
    await show('c1');
    expect(box().value).toBe('Dạ đơn mai giao');
    expect(alertText()).not.toBe('');
  });
});
