// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SELLER_LINK_KEY, SELLER_LINK_PATTERN, captureSellerLink, isSellerLink, readSellerLink } from './seller-link';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-24T02:00:00Z');

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('link người bán gửi tay (web)', () => {
  it('khuôn trùng với API', () => {
    const api = readFileSync(resolve(process.cwd(), '../api/src/common/attribution.ts'), 'utf8');
    expect(api).toContain(`SELLER_LINK_PATTERN = ${SELLER_LINK_PATTERN};`);
  });

  it.each(['ban-zalo-0912345678', 'ban-zalo-0912-345-678', 'ban-sms-a', 'xmas-wheel-2026', 'ban-zalo-', null])('%j không phải link gửi tay', (v) => {
    expect(isSellerLink(v)).toBe(false);
  });

  it('mở link thì nhớ 7 ngày; link mở sau thay link trước', () => {
    expect(captureSellerLink('?src=zalo&utm_campaign=ban-zalo-a', T0)).toBe('ban-zalo-a');
    expect(readSellerLink(T0 + 7 * DAY - 1)).toBe('ban-zalo-a');
    expect(readSellerLink(T0 + 7 * DAY)).toBeUndefined();
    captureSellerLink('?utm_campaign=ban-fb-b', T0 + DAY);
    expect(readSellerLink(T0 + 2 * DAY)).toBe('ban-fb-b');
  });

  it('trang mở không có link gửi tay thì giữ link đang nhớ', () => {
    captureSellerLink('?utm_campaign=ban-zalo-a', T0);
    expect(captureSellerLink('?src=shopee&utm_campaign=card-2612', T0 + DAY)).toBeUndefined();
    expect(readSellerLink(T0 + DAY)).toBe('ban-zalo-a');
  });

  it.each(['{hỏng', 'null', JSON.stringify({ link: 'xmas', at: T0 }), JSON.stringify({ link: 'ban-zalo-a' }), JSON.stringify({ link: 'ban-zalo-a', at: T0 + 30 * DAY })])(
    'giá trị lưu %s không dùng được thì bỏ qua',
    (raw) => {
      localStorage.setItem(SELLER_LINK_KEY, raw);
      expect(readSellerLink(T0)).toBeUndefined();
    },
  );

  it('trình duyệt chặn lưu trữ: không ném, vẫn trả link vừa mở', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(captureSellerLink('?utm_campaign=ban-zalo-a', T0)).toBe('ban-zalo-a');
    expect(readSellerLink(T0)).toBeUndefined();
  });
});
