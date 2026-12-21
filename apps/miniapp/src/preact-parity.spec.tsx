import { createElement as h, render, useEffect, useState } from 'preact/compat';
import { options, type ComponentChild } from 'preact';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installPreactParity } from './preact-parity';

/**
 * Mini App chạy preact/compat (build-preact-alias.ts) nhưng unit test của app chạy React, nên lớp vá hành vi được kiểm ở đây bằng chính Preact.
 * Ô nhập có kiểm soát: React trả ô về giá trị đã render sau mỗi lượt gõ/chọn, kể cả khi hàm xử lý bỏ ký tự và state không đổi.
 */
const flush = () => new Promise((r) => setTimeout(r, 0));

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

let host: HTMLElement;

beforeAll(() => {
  installPreactParity(document);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

function mount(node: ComponentChild) {
  host = document.createElement('div');
  document.body.appendChild(host);
  render(node, host);
}

describe('ô nhập có kiểm soát dưới Preact giữ đúng giá trị đã render như React', () => {
  it('ô chỉ nhận số: gõ chữ thì ô trở về số cũ (state không đổi nên Preact không render lại)', async () => {
    function Digits() {
      const [v, setV] = useState('');
      return h('input', { value: v, onChange: (e: Event) => setV((e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 4)) });
    }
    mount(h(Digits, null));
    const input = host.querySelector('input')!;
    type(input, '12');
    await flush();
    expect(input.value).toBe('12');
    type(input, '12a');
    await flush();
    expect(input.value).toBe('12');
    type(input, '12345');
    await flush();
    expect(input.value).toBe('1234');
    type(input, '1234');
    await flush();
    expect(input.value).toBe('1234');
  });

  it('textarea có kiểm soát cắt độ dài cũng trở về giá trị đã render', async () => {
    function Note() {
      const [v, setV] = useState('ab');
      return h('textarea', { value: v, onChange: (e: Event) => setV((e.currentTarget as HTMLTextAreaElement).value.slice(0, 3)) });
    }
    mount(h(Note, null));
    const ta = host.querySelector('textarea')!;
    type(ta, 'abc');
    await flush();
    expect(ta.value).toBe('abc');
    type(ta, 'abcd');
    await flush();
    expect(ta.value).toBe('abc');
  });

  it('ô không kiểm soát (không có value) giữ nguyên chữ khách gõ', async () => {
    mount(h('input', { defaultValue: 'x' }));
    const input = host.querySelector('input')!;
    type(input, 'xyz');
    await flush();
    expect(input.value).toBe('xyz');
  });

  it('ô đổi từ có kiểm soát sang không kiểm soát thì không còn bị trả về', async () => {
    let setControlled: (v: boolean) => void = () => {};
    function Toggle() {
      const [controlled, set] = useState(true);
      setControlled = set;
      return h('input', controlled ? { value: 'cố định', onChange: () => {} } : { defaultValue: 'cố định' });
    }
    mount(h(Toggle, null));
    const input = host.querySelector('input')!;
    type(input, 'gõ');
    await flush();
    expect(input.value).toBe('cố định');
    setControlled(false);
    await flush();
    type(input, 'gõ tiếp');
    await flush();
    expect(input.value).toBe('gõ tiếp');
  });

  it('checkbox có kiểm soát mà state không đổi thì trở về trạng thái đã render', async () => {
    mount(h('input', { type: 'checkbox', checked: false, onChange: () => {} }));
    const box = host.querySelector('input')!;
    box.click();
    await flush();
    expect(box.checked).toBe(false);
  });

  it('checkbox có kiểm soát đổi theo state như thường', async () => {
    function Box() {
      const [on, setOn] = useState(false);
      return h('input', { type: 'checkbox', checked: on, onChange: () => setOn(!on) });
    }
    mount(h(Box, null));
    const box = host.querySelector('input')!;
    box.click();
    await flush();
    expect(box.checked).toBe(true);
  });

  it('gọi lại installPreactParity không gắn thêm móc', () => {
    const before = [options.diffed, options.vnode, options.requestAnimationFrame];
    installPreactParity(document);
    expect([options.diffed, options.vnode, options.requestAnimationFrame]).toEqual(before);
  });
});

describe('thuộc tính inert viết kiểu React 18 (`inert: ""`)', () => {
  // jsdom không có `HTMLElement.inert`; trình duyệt thật (Chromium 102+, Safari 15.5+) có, và Preact gán qua thuộc tính DOM khi phần tử có nó.
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'inert', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('inert');
      },
      set(this: HTMLElement, on: boolean) {
        this.toggleAttribute('inert', Boolean(on));
      },
    });
  });

  it('`inert: ""` làm phần tử inert như React 18 ghi `inert=""`, bỏ prop thì hết inert', async () => {
    let setOn: (v: boolean) => void = () => {};
    function Dot() {
      const [on, set] = useState(true);
      setOn = set;
      return h('span', { 'data-testid': 'dot', ...(on ? { inert: '' } : {}) });
    }
    mount(h(Dot, null));
    const dot = host.querySelector('span')!;
    expect(dot.hasAttribute('inert')).toBe(true);
    setOn(false);
    await flush();
    expect(dot.hasAttribute('inert')).toBe(false);
  });
});

describe('useEffect của lượt render trước chạy xong trước sự kiện chạm/phím kế tiếp (như React 18)', () => {
  it('mở tấm rồi bấm Escape ngay: trình nghe phím gắn trong useEffect đã có mặt', async () => {
    const seen: string[] = [];
    let open: () => void = () => {};
    function Sheet() {
      const [shown, setShown] = useState(false);
      open = () => setShown(true);
      useEffect(() => {
        if (!shown) return;
        const onKey = (e: KeyboardEvent) => seen.push(e.key);
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [shown]);
      return shown ? h('div', { role: 'dialog' }) : null;
    }
    mount(h(Sheet, null));
    open();
    await Promise.resolve();
    await Promise.resolve();
    expect(host.querySelector('[role=dialog]')).not.toBeNull();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(seen).toEqual(['Escape']);
  });

  it('không có sự kiện nào thì effect vẫn chạy sau khung hình như thường', async () => {
    let ran = 0;
    function Probe() {
      useEffect(() => {
        ran += 1;
      }, []);
      return null;
    }
    mount(h(Probe, null));
    expect(ran).toBe(0);
    await new Promise((r) => setTimeout(r, 150));
    expect(ran).toBe(1);
  });
});
