import { afterEach, describe, expect, it, vi } from 'vitest';
import { miniAppBarBootScript } from '@/lib/mini-app-auto-open';
import { isOpenButtonLevel, MiniAppBarBoot } from './mini-app-bar-boot';

const ON = { miniappLiveEnabled: true, mobileMiniappOpenButtonEnabled: true, mobileMiniappRedirectEnabled: false };

afterEach(() => vi.unstubAllGlobals());

describe('isOpenButtonLevel', () => {
  it('chỉ bật khi Mini App đã phát hành, cờ nút bật và cờ tự mở tắt', () => {
    expect(isOpenButtonLevel(ON)).toBe(true);
    expect(isOpenButtonLevel({ ...ON, mobileMiniappRedirectEnabled: undefined })).toBe(true);
  });

  it.each([
    ['Mini App chưa phát hành', { ...ON, miniappLiveEnabled: false }],
    ['cờ nút tắt', { ...ON, mobileMiniappOpenButtonEnabled: false }],
    ['cờ tự mở thắng cờ nút', { ...ON, mobileMiniappRedirectEnabled: true }],
    ['giá trị không phải boolean', { ...ON, mobileMiniappOpenButtonEnabled: 'true' }],
    ['API cũ thiếu cờ', { miniappLiveEnabled: true }],
    ['không đọc được cấu hình', null],
  ])('tắt: %s', (_name, config) => {
    expect(isOpenButtonLevel(config)).toBe(false);
  });
});

describe('MiniAppBarBoot', () => {
  const htmlOf = async () => (await MiniAppBarBoot({ siteHost: 'tubutree.com' })).props.dangerouslySetInnerHTML.__html as string;

  it('cờ nút bật thì script giữ chỗ cho nút; API lỗi thì về script như cũ', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(ON), { status: 200 })));
    expect(await htmlOf()).toBe(miniAppBarBootScript('tubutree.com', true));
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await htmlOf()).toBe(miniAppBarBootScript('tubutree.com', false));
    expect(miniAppBarBootScript('tubutree.com', true)).not.toBe(miniAppBarBootScript('tubutree.com', false));
  });
});
