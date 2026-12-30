// @vitest-environment jsdom
import { act } from 'react';
import { createTestRoot as createRoot } from '@/test-utils/teardown';
import { afterEach, describe, expect, it } from 'vitest';
import { CardPeek } from './product-card-peek';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
afterEach(() => host?.remove());

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  act(() => createRoot(host).render(<CardPeek src="/public-image/product/p1/1" />));
  return host;
}
const fire = (el: Element, type: string, pointerType: string) => act(() => void el.dispatchEvent(Object.assign(new Event(type, { bubbles: false }), { pointerType })));

describe('CardPeek', () => {
  it('chưa rê chuột thì không có ảnh nào được tải', () => {
    expect(mount().querySelector('img')).toBeNull();
  });

  it('chuột rê vào khung ảnh: tải ảnh thứ hai và hiện; rời khung: mờ đi', () => {
    const h = mount();
    fire(h, 'pointerenter', 'mouse');
    const img = h.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/public-image/product/p1/1');
    expect(img.style.opacity).toBe('1');
    fire(h, 'pointerleave', 'mouse');
    expect(h.querySelector('img')!.style.opacity).toBe('0');
  });

  it('trong thẻ sản phẩm: nghe trên cả thẻ (liên kết phủ kín nằm trên khung ảnh), không cần chuột chạm đúng khung ảnh', () => {
    const tile = document.createElement('div');
    tile.setAttribute('data-ds', 'product-tile');
    const frame = document.createElement('div');
    tile.appendChild(frame);
    document.body.appendChild(tile);
    host = tile;
    act(() => createRoot(frame).render(<CardPeek src="/public-image/product/p1/1" />));
    fire(frame, 'pointerenter', 'mouse');
    expect(tile.querySelector('img')).toBeNull();
    fire(tile, 'pointerenter', 'mouse');
    expect(tile.querySelector('img')!.style.opacity).toBe('1');
  });

  it('chạm trên điện thoại không kích hoạt', () => {
    const h = mount();
    fire(h, 'pointerenter', 'touch');
    expect(h.querySelector('img')).toBeNull();
  });

  it('ảnh thứ hai không có (404): bỏ ảnh, thẻ giữ ảnh đầu', () => {
    const h = mount();
    fire(h, 'pointerenter', 'mouse');
    act(() => void h.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(h.querySelector('img')).toBeNull();
  });
});
