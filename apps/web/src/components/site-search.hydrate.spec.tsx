// @vitest-environment jsdom
import { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchQueryBootScript } from '@/lib/search-boot';
import { typeInto } from '@/test-utils/dom';

// Ô tìm thanh đầu lúc trang hydrate: khách chạm hoặc gõ ngay khi thấy ô. Ô trong HTML máy chủ phải là chính ô React dùng tiếp;
// thay bằng ô khác thì cú chạm, chữ gõ rơi đúng lúc thay bị mất và Enter không tìm gì.

const push = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ onServer: false, params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/',
  useSearchParams: () => {
    // Trang tĩnh: Next ném lỗi ở máy chủ để ranh giới Suspense gần nhất dựng lại ở trình duyệt.
    if (nav.onServer) throw new Error('BAILOUT_TO_CLIENT_SIDE_RENDERING');
    return nav.params;
  },
}));

import SiteSearch from './site-search';

let container: HTMLDivElement;
let root: Root | null = null;
const tree = () => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SiteSearch />
  </QueryClientProvider>
);
const field = () => container.querySelector('input')!;
const hydrate = async () => {
  await act(async () => {
    root = hydrateRoot(container, tree(), { onRecoverableError: () => undefined });
  });
};
const submit = () => act(() => void container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));

beforeEach(() => {
  push.mockReset();
  nav.params = new URLSearchParams();
  nav.onServer = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  container.innerHTML = renderToString(tree());
  nav.onServer = false;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
});

describe('SiteSearch lúc hydrate', () => {
  it('giữ nguyên ô nhập của HTML máy chủ, không thay bằng ô khác', async () => {
    const fromServer = field();
    await hydrate();
    expect(field()).toBe(fromServer);
  });

  it('chữ, tiêu điểm và con trỏ có từ trước hydrate còn nguyên, Enter tìm đúng chữ đó', async () => {
    const fromServer = field();
    fromServer.focus();
    fromServer.value = 'xanh';
    fromServer.setSelectionRange(2, 2);
    await hydrate();
    expect(document.activeElement).toBe(fromServer);
    expect(field().value).toBe('xanh');
    expect(field().selectionStart).toBe(2);
    submit();
    expect(push).toHaveBeenCalledWith('/san-pham?q=xanh');
  });

  it('chữ khách gõ trước hydrate thắng từ khoá trên URL', async () => {
    nav.params = new URLSearchParams('q=dầu gội');
    field().value = 'xanh';
    await hydrate();
    expect(field().value).toBe('xanh');
  });

  it('chưa gõ gì thì ô hiện từ khoá trên URL', async () => {
    nav.params = new URLSearchParams('q=dầu gội');
    await hydrate();
    expect(field().value).toBe('dầu gội');
  });

  it('mở /san-pham?q=...: script trong trang điền từ khoá trước hydrate, khách gõ thêm lúc đó thì Enter tìm cả cụm', async () => {
    window.history.replaceState(null, '', '/san-pham?q=xanh');
    nav.params = new URLSearchParams('q=xanh');
    try {
      new Function(searchQueryBootScript())();
      expect(field().value).toBe('xanh');
      field().value += ' la';
      await hydrate();
      expect(field().value).toBe('xanh la');
      submit();
      expect(push).toHaveBeenCalledWith(`/san-pham?${new URLSearchParams({ q: 'xanh la' }).toString()}`);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('script không đè chữ khách đã gõ và không lỗi khi trang không có ô', () => {
    window.history.replaceState(null, '', '/san-pham?q=xanh');
    try {
      field().value = 'dầu gội';
      new Function(searchQueryBootScript())();
      expect(field().value).toBe('dầu gội');
      container.innerHTML = '';
      expect(() => new Function(searchQueryBootScript())()).not.toThrow();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('Enter tìm đúng chữ đang hiện trong ô, kể cả khi React bỏ qua một lần sửa đúng lúc hydrate', async () => {
    await hydrate();
    typeInto(field(), 'xan');
    field().value = 'xa';
    submit();
    expect(push).toHaveBeenCalledWith('/san-pham?q=xa');
  });

  it('ô đang có tiêu điểm lúc hydrate xong thì hộp gợi ý mở như khi khách vừa chạm', async () => {
    window.localStorage.clear();
    const { pushRecentSearch } = await import('@/lib/recent-searches');
    pushRecentSearch('nước giặt');
    field().focus();
    await hydrate();
    expect(field().getAttribute('aria-expanded')).toBe('true');
  });
});
