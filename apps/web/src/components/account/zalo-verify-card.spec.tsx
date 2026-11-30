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
const EMAIL_ME = { zaloId: 'email_3f9a0c1d2e', phone: null, phoneVerified: false } as Me;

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

  it('mở Zalo lỗi: hiện lỗi, nút bấm lại được', async () => {
    mocks.auth.startZaloLink.mockRejectedValue(new Error('Đăng nhập Zalo chưa được cấu hình.'));
    const r = mount(EMAIL_ME);
    await flush();
    click(button(r));
    await flush();
    expect(r.container.querySelector('[role="alert"]')?.textContent).toBe('Đăng nhập Zalo chưa được cấu hình.');
    expect(button(r)).not.toBeNull();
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
