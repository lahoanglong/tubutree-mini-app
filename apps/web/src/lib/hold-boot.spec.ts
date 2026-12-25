// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_ATTR, HOLD_MAX_MS, holdBootScript, releaseHeldImages } from './hold-boot';

const held = () => document.documentElement.hasAttribute(HOLD_ATTR);
const boot = () => new Function(holdBootScript())();

describe('holdBootScript: ảnh tải lười nhường đường truyền cho JS tới khi nút sống', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.removeAttribute(HOLD_ATTR);
  });

  it('giữ từ lúc đọc <head>, nhả ngay khi trang sống', () => {
    boot();
    expect(held()).toBe(true);
    releaseHeldImages();
    expect(held()).toBe(false);
  });

  it('chỉ giữ ở trang mua hàng; trang có ảnh đầu màn hình là ảnh tải lười (Hoa tươi, Bộ quà) thì không', () => {
    for (const [path, want] of [['/', true], ['/san-pham', true], ['/san-pham/xa-phong', true], ['/gio-hang', true], ['/thanh-toan', true], ['/hoa-tuoi', false], ['/bo-qua-tang', false], ['/cam-nang/a', false], ['/san-pham-moi', false]] as const) {
      window.history.replaceState(null, '', path);
      boot();
      expect([path, held()]).toEqual([path, want]);
      releaseHeldImages();
    }
    window.history.replaceState(null, '', '/');
  });

  it('JS của trang hỏng: sự kiện load vẫn nhả, khách vẫn thấy ảnh', () => {
    boot();
    window.dispatchEvent(new Event('load'));
    expect(held()).toBe(false);
  });

  it('tải treo mãi: hết hạn thì nhả', () => {
    boot();
    vi.advanceTimersByTime(HOLD_MAX_MS - 1);
    expect(held()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(held()).toBe(false);
  });
});

describe('globals.css: luật giữ ảnh', () => {
  const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = new RegExp(`html\\[${HOLD_ATTR}\\] img\\[loading='lazy'\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

  it('chỉ áp lên ảnh tải lười (ảnh LCP là eager) và chỉ khi script đã đặt dấu', () => {
    expect(rule).toMatch(/translate:/);
  });

  it('không đổi bố cục, không đụng transform (ảnh có transition transform sẽ bay vào)', () => {
    expect(rule).not.toMatch(/display|position|margin|width|height|(^|[^-])transform\s*:/);
  });
});
