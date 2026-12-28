// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  auth: { zaloLoginConfigured: true, startZaloLink: vi.fn() },
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));

import { ZaloVerifyCard } from './zalo-verify-card';
import { saveZaloLinkResult, zaloVerifyCopy } from '@/lib/zalo-link';

type Me = Parameters<typeof ZaloVerifyCard>[0]['me'];
// Tester (W81-03): /me trả zaloLinkOpen true khi cờ auth.zalo_link_public bật hoặc mã tài khoản nằm trong auth.zalo_link_tester_ids.
const EMAIL_ME = { zaloId: 'email_3f9a0c1d2e', phone: null, phoneVerified: false, zaloLinkOpen: true } as Me;

let mounted: Rendered[] = [];
const mount = (me: Me) => {
  const r = render(<ZaloVerifyCard me={me} />);
  mounted.push(r);
  return r;
};
const card = (r: Rendered) => r.container.querySelector('[data-testid="zalo-verify-card"]');
const button = (r: Rendered) => byText(r.container, 'button', zaloVerifyCopy.button);

beforeEach(() => {
  sessionStorage.clear();
  mocks.auth.zaloLoginConfigured = true;
  mocks.auth.startZaloLink.mockReset().mockReturnValue(new Promise(() => undefined));
});
afterEach(() => {
  act(() => mounted.forEach((m) => m.unmount()));
  mounted = [];
});

describe('ZaloVerifyCard: ô "Xác minh SĐT để nhận quà" ở trang hồ sơ', () => {
  it.each([
    ['tài khoản Email chưa có SĐT', EMAIL_ME, true],
    ['tài khoản Email có SĐT tự gõ chưa xác minh', { ...EMAIL_ME, phone: '0912345678', phoneVerified: false } as Me, true],
    ['tài khoản Email SĐT đã xác minh', { ...EMAIL_ME, phone: '0912345678', phoneVerified: true } as Me, false],
    ['tài khoản Zalo', { zaloId: '7812345678', phone: null, phoneVerified: false } as Me, false],
    ['phiên khách guest_', { zaloId: 'guest_abc', phone: null } as Me, false],
    ['hồ sơ chưa về', undefined as Me, false],
  ])('%s: hiện ô = %s', async (_label, me, shown) => {
    const r = mount(me);
    await flush();
    expect(!!card(r)).toBe(shown);
  });

  it('bản build không có NEXT_PUBLIC_ZALO_APP_ID: không hiện nút không bấm được', async () => {
    mocks.auth.zaloLoginConfigured = false;
    const r = mount(EMAIL_ME);
    await flush();
    expect(card(r)).toBeNull();
  });

  it('chữ đúng quyết định PO, một nút; bấm thì đi Zalo và quay lại đúng ô; khoá khi đang mở Zalo', async () => {
    const r = mount(EMAIL_ME);
    await flush();
    expect(card(r)!.id).toBe('xac-minh-zalo');
    expect(card(r)!.textContent).toContain('Xác minh SĐT để nhận quà');
    expect(r.container.querySelectorAll('button')).toHaveLength(1);
    click(button(r));
    await flush();
    expect(mocks.auth.startZaloLink).toHaveBeenCalledWith('/tai-khoan/ho-so#xac-minh-zalo');
    expect(r.container.textContent).toContain(zaloVerifyCopy.redirecting);
    click(r.container.querySelector('button'));
    expect(mocks.auth.startZaloLink).toHaveBeenCalledTimes(1);
  });

  it('Zalo không mở nổi, trang không rời đi: 5 giây sau bấm lại được và có lời chỉ cách', async () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
    );
    const r = mount(EMAIL_ME);
    await flush();
    expect(card(r)!.textContent).not.toContain('Không thấy nút đó?');
    vi.useFakeTimers();
    click(button(r));
    act(() => void vi.advanceTimersByTime(5_000));
    vi.useRealTimers();
    ua.mockRestore();
    expect(card(r)!.textContent).toContain('Không thấy nút đó?');
    click(button(r));
    expect(mocks.auth.startZaloLink).toHaveBeenCalledTimes(2);
  });

  it('mở Zalo lỗi: hiện lỗi, nút bấm lại được', async () => {
    mocks.auth.startZaloLink.mockRejectedValue(new Error('Đăng nhập Zalo đang tạm ngưng. Bạn chọn cách đăng nhập khác nhé.'));
    const r = mount(EMAIL_ME);
    await flush();
    click(button(r));
    await flush();
    expect(r.container.querySelector('[role="alert"]')?.textContent).toBe('Đăng nhập Zalo đang tạm ngưng. Bạn chọn cách đăng nhập khác nhé.');
    expect(button(r)).not.toBeNull();
  });

  it('mở Zalo lỗi chữ kỹ thuật tiếng Anh: khách chỉ thấy câu tiếng Việt chung', async () => {
    mocks.auth.startZaloLink.mockRejectedValue(new TypeError("Failed to execute 'setItem' on 'Storage': quota"));
    const r = mount(EMAIL_ME);
    await flush();
    click(button(r));
    await flush();
    expect(r.container.querySelector('[role="alert"]')?.textContent).toBe(zaloVerifyCopy.generic);
  });

  it('quay về khi Zalo thuộc tài khoản khác: hiện nguyên câu, vẫn giữ nút để thử Zalo khác', async () => {
    saveZaloLinkResult({ kind: 'conflict', message: 'Tài khoản Zalo này đang dùng cho một tài khoản Tubu Tree khác.' });
    const r = mount(EMAIL_ME);
    await flush();
    expect(r.container.querySelector('[data-testid="zalo-verify-error"]')?.textContent).toBe('Tài khoản Zalo này đang dùng cho một tài khoản Tubu Tree khác.');
    expect(button(r)).not.toBeNull();
    expect(sessionStorage.getItem('tubu_zalo_link_result')).toBeNull();
  });

  it('tài khoản đã có Zalo mà lượt vừa rồi chọn Zalo khác: ô ẩn nhưng vẫn hiện lời báo, không có nút', async () => {
    saveZaloLinkResult({ kind: 'failed', message: 'Tài khoản này đã xác minh bằng một tài khoản Zalo khác.' });
    const r = mount({ zaloId: '7812345678', phone: null, phoneVerified: false } as Me);
    await flush();
    expect(card(r)).toBeNull();
    expect(r.container.querySelector('[role="alert"]')?.textContent).toBe('Tài khoản này đã xác minh bằng một tài khoản Zalo khác.');
    expect(r.container.querySelector('button')).toBeNull();
  });

  it('quay về sau khi gắn xong: báo thành công, không còn nút, kể cả khi hồ sơ cũ chưa tải lại', async () => {
    saveZaloLinkResult({ kind: 'linked' });
    const r = mount(EMAIL_ME);
    await flush();
    expect(r.container.querySelector('[data-testid="zalo-verify-done"]')?.textContent).toContain(zaloVerifyCopy.linked);
    expect(button(r)).toBeNull();
  });
});

describe('ZaloVerifyCard: chỉ tester thấy nút Zalo khi Zalo chưa duyệt đăng nhập web (W81-03, -14029)', () => {
  it.each([
    ['máy chủ trả zaloLinkOpen false (không phải tester, cờ tắt)', { ...EMAIL_ME, zaloLinkOpen: false } as Me],
    ['API cũ chưa trả trường', { zaloId: 'email_3f9a0c1d2e', phone: null, phoneVerified: false } as Me],
    ['SĐT tự gõ chưa xác minh, không phải tester', { ...EMAIL_ME, phone: '0912345678', zaloLinkOpen: false } as Me],
  ])('%s: không có ô, không có nút Zalo (khách dùng ô SĐT liên hệ sẵn có)', async (_label, me) => {
    const r = mount(me);
    await flush();
    expect(card(r)).toBeNull();
    expect(button(r)).toBeNull();
    expect(r.container.textContent).not.toContain(zaloVerifyCopy.title);
  });

  it('không phải tester mà vẫn có lời báo từ lượt trước: vẫn hiện lời báo, không có nút', async () => {
    saveZaloLinkResult({ kind: 'failed', message: zaloVerifyCopy.notApproved });
    const r = mount({ ...EMAIL_ME, zaloLinkOpen: false } as Me);
    await flush();
    expect(r.container.querySelector('[role="alert"]')?.textContent).toBe(zaloVerifyCopy.notApproved);
    expect(r.container.querySelector('button')).toBeNull();
  });

  it('Zalo đã gắn vẫn hiện tên và "Không phải tôi?" dù không còn trong danh sách tester', async () => {
    const r = mount({ zaloId: '7812345678', phone: '0912345678', phoneVerified: true, zaloLinkOpen: false, linkedZalo: { name: 'An Zalo', avatarUrl: null } } as Me);
    await flush();
    expect(r.container.querySelector('[data-testid="zalo-linked"]')?.textContent).toContain('An Zalo');
  });
});

describe('ZaloVerifyCard: Zalo đã gắn và "Không phải tôi?" (tubu-w80-01, máy dùng chung)', () => {
  const LINKED_ME = { zaloId: '5544332211', phone: null, phoneVerified: false, linkedZalo: { name: 'Lan Zalo', avatarUrl: 'https://s120-ava-talk.zadn.vn/a.jpg' } } as Me;
  const linked = (r: Rendered) => r.container.querySelector('[data-testid="zalo-linked"]') as HTMLElement | null;
  const notMe = (r: Rendered) => r.container.querySelector('[data-testid="zalo-linked-not-me"]') as HTMLAnchorElement | null;

  it('tài khoản đã gắn Zalo qua web: hiện tên và ảnh Zalo đã lưu; không còn nút xác minh', async () => {
    const r = mount(LINKED_ME);
    await flush();
    expect(linked(r)!.textContent).toContain('Lan Zalo');
    expect(linked(r)!.querySelector('img')!.getAttribute('src')).toBe('https://s120-ava-talk.zadn.vn/a.jpg');
    expect(card(r)).toBeNull();
    expect(button(r)).toBeNull();
  });

  it('"Không phải tôi?" chỉ là đường tới kênh CSKH có sẵn (/ho-tro/chat): không nút gỡ, không gọi API, không ghi gì', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const r = mount(LINKED_ME);
    await flush();
    const a = notMe(r)!;
    expect(a.tagName).toBe('A');
    expect(a.getAttribute('href')).toBe('/ho-tro/chat');
    expect(a.textContent).toBe('Không phải tôi?');
    expect(r.container.querySelectorAll('button')).toHaveLength(0);
    a.addEventListener('click', (e) => e.preventDefault());
    click(a);
    await flush();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.auth.startZaloLink).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('chưa lưu ảnh: hiện chữ cái đầu của tên Zalo; chưa lưu tên: vẫn báo đã gắn Zalo và có "Không phải tôi?"', async () => {
    const noAvatar = mount({ ...LINKED_ME, linkedZalo: { name: 'Lan Zalo', avatarUrl: null } } as Me);
    await flush();
    expect(linked(noAvatar)!.querySelector('img')).toBeNull();
    expect(linked(noAvatar)!.querySelector('[data-testid="profile-avatar-initial"]')!.textContent).toBe('L');
    const noName = mount({ ...LINKED_ME, linkedZalo: { name: null, avatarUrl: null } } as Me);
    await flush();
    expect(linked(noName)!.textContent).toContain('Zalo đã gắn với tài khoản này');
    expect(notMe(noName)).not.toBeNull();
  });

  it('vừa gắn xong: báo thành công kèm tên Zalo vừa gắn khi hồ sơ mới đã về', async () => {
    saveZaloLinkResult({ kind: 'linked' });
    const r = mount(LINKED_ME);
    await flush();
    expect(r.container.querySelector('[data-testid="zalo-verify-done"]')?.textContent).toContain(zaloVerifyCopy.linked);
    expect(linked(r)!.textContent).toContain('Lan Zalo');
    expect(notMe(r)).not.toBeNull();
  });

  it('tài khoản Zalo gốc (không gắn qua web) hay hồ sơ API cũ chưa có trường: không hiện gì', async () => {
    for (const me of [{ zaloId: '5544332211', phone: null, phoneVerified: false } as Me, { zaloId: '5544332211', phone: null, phoneVerified: false, linkedZalo: null } as Me]) {
      const r = mount(me);
      await flush();
      expect(linked(r)).toBeNull();
      expect(r.container.textContent).toBe('');
    }
  });
});
