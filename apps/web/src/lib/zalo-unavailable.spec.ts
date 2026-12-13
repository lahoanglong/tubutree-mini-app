// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { clearZaloUnavailable, rememberZaloUnavailable, zaloUnavailableRemembered, ZALO_UNAVAILABLE_TTL_MS } from './zalo-unavailable';

const T0 = 1_800_000_000_000;

describe('zalo-unavailable', () => {
  beforeEach(() => localStorage.clear());

  it('chưa ghi gì thì không nhớ', () => {
    expect(zaloUnavailableRemembered(T0)).toBe(false);
  });

  it('nhớ đúng 3 ngày rồi hết hạn và tự xoá', () => {
    rememberZaloUnavailable(T0);
    expect(zaloUnavailableRemembered(T0 + ZALO_UNAVAILABLE_TTL_MS - 1)).toBe(true);
    expect(zaloUnavailableRemembered(T0 + ZALO_UNAVAILABLE_TTL_MS)).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it('giá trị hỏng hoặc hạn xa hơn 3 ngày (bị sửa tay) không được tin', () => {
    localStorage.setItem('tubu_zalo_unavailable_until', 'abc');
    expect(zaloUnavailableRemembered(T0)).toBe(false);
    localStorage.setItem('tubu_zalo_unavailable_until', String(T0 + 30 * 24 * 3600_000));
    expect(zaloUnavailableRemembered(T0)).toBe(false);
  });

  it('clear xoá phần nhớ', () => {
    rememberZaloUnavailable(T0);
    clearZaloUnavailable();
    expect(zaloUnavailableRemembered(T0)).toBe(false);
  });
});
