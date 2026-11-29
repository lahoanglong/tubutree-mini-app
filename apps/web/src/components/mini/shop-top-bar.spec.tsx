// @vitest-environment jsdom
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mount } from './harness';
import { ShopTopBar } from './shop-top-bar';

const css = readFileSync(join(__dirname, 'mini.css'), 'utf8');
const bar = () => document.querySelector<HTMLElement>('[data-testid="shop-top-bar"]')!;
function scrollWindowTo(y: number) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
}

describe('ShopTopBar (web)', () => {
  it('chưa cuộn qua bìa: tên shop ẩn khỏi trình đọc và mờ', () => {
    scrollWindowTo(0);
    mount(<ShopTopBar title="Gian hàng Lan" threshold={100} />);
    expect(bar().getAttribute('aria-hidden')).toBe('true');
    expect(bar().style.opacity).toBe('0');
  });

  it('cuộn quá ngưỡng thì hiện tên shop, cuộn về thì ẩn', () => {
    scrollWindowTo(0);
    mount(<ShopTopBar title="Gian hàng Lan" threshold={100} />);
    scrollWindowTo(140);
    expect(bar().getAttribute('aria-hidden')).toBe('false');
    expect(bar().style.opacity).toBe('1');
    expect(bar().textContent).toBe('Gian hàng Lan');
    scrollWindowTo(10);
    expect(bar().getAttribute('aria-hidden')).toBe('true');
  });

  it('nằm đúng mốc `--z-web-back`: trên nền thanh (mốc − 1) của BackButton, dưới nút lùi (mốc + 1)', () => {
    scrollWindowTo(0);
    mount(<ShopTopBar title="Shop" threshold={100} />);
    expect(bar().style.zIndex).toBe('var(--z-web-back)');
  });

  it('chừa 64px bên trái cho nút lùi và 96px bên phải cho nút Zalo như Mini, để tên shop không lệch tâm (G6 #31)', () => {
    scrollWindowTo(0);
    mount(<ShopTopBar title="Shop" threshold={100} />);
    expect(bar().className).toContain('tubu-shop-top-bar');
    expect(css).toMatch(/\.tubu-shop-top-bar \{\s*padding: 0 96px 0 64px;/);
  });

  it('không chặn chạm vào nút lùi nằm dưới; chỉ hiện ở khổ điện thoại', () => {
    scrollWindowTo(0);
    mount(<ShopTopBar title="Shop" threshold={100} />);
    expect(bar().style.pointerEvents).toBe('none');
    expect(bar().className).toContain('md:hidden');
    // style nội tuyến `display` sẽ thắng `md:hidden` và thanh hiện cả ở máy tính
    expect(bar().style.display).toBe('');
  });

  it('đặt đúng vị trí ban đầu khi trang đã cuộn sẵn (quay lại từ trang khác)', () => {
    scrollWindowTo(300);
    mount(<ShopTopBar title="Shop" threshold={100} />);
    expect(bar().getAttribute('aria-hidden')).toBe('false');
  });
});
