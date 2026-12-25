// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { dropSeenLoginIntent, LOGIN_INTENT_KEY, LOGIN_INTENT_TTL_MS, openLoginIntent, rememberLoginIntent, takeLoginIntent } from './login-intent';

const INTENT = { kind: 'group', id: 'p1', path: '/san-pham/a' } as const;
beforeEach(() => sessionStorage.clear());

describe('việc khách bấm trước khi đăng nhập', () => {
  it('lấy đúng một lần, đúng loại và đúng trang', () => {
    rememberLoginIntent(INTENT);
    expect(takeLoginIntent('wishlist')).toBeNull();
    expect(takeLoginIntent('group', '/san-pham/b')).toBeNull();
    expect(takeLoginIntent('group', '/san-pham/a')).toEqual(INTENT);
    expect(takeLoginIntent('group', '/san-pham/a')).toBeNull();
  });

  it('quá hạn, hỏng hay sai dạng thì bỏ', () => {
    rememberLoginIntent(INTENT, 1_000);
    expect(takeLoginIntent('group', undefined, 1_000 + LOGIN_INTENT_TTL_MS + 1)).toBeNull();
    for (const bad of ['{', 'null', '{"kind":"x","id":"1","path":"/","at":1}', JSON.stringify({ ...INTENT, id: 5, at: Date.now() })]) {
      sessionStorage.setItem(LOGIN_INTENT_KEY, bad);
      expect(openLoginIntent('/san-pham/a')).toBeNull();
    }
  });

  it('trang đăng nhập chỉ nhận việc của đúng nơi quay lại, không khớp thì xoá', () => {
    rememberLoginIntent(INTENT);
    expect(openLoginIntent('/san-pham/a')).toEqual(INTENT);
    expect(openLoginIntent(null)).toBeNull();
    expect(takeLoginIntent('group')).toBeNull();
  });

  it('bỏ dở đăng nhập mới xoá; chưa tới trang đăng nhập thì giữ', () => {
    rememberLoginIntent(INTENT);
    dropSeenLoginIntent();
    expect(openLoginIntent('/san-pham/a')).toEqual(INTENT);
    dropSeenLoginIntent();
    expect(takeLoginIntent('group')).toBeNull();
  });
});
