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

describe('onChange nghe cả `input` lẫn `change` như React, mỗi lần đổi gọi một lần', () => {
  function DateField({ calls }: { calls: string[] }) {
    const [v, setV] = useState('2026-12-24');
    return h('input', {
      type: 'date',
      value: v,
      onChange: (e: Event) => {
        const next = (e.currentTarget as HTMLInputElement).value;
        calls.push(next);
        setV(next);
      },
    });
  }

  it('WebView chỉ phát `change` khi chọn xong ngày: onChange vẫn chạy, ô giữ ngày mới', async () => {
    const calls: string[] = [];
    mount(h(DateField, { calls }));
    const input = host.querySelector('input')!;
    input.value = '2026-12-25';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(calls).toEqual(['2026-12-25']);
    expect(input.value).toBe('2026-12-25');
  });

  it('hàm onChange gọi từ `change` vẫn nhận `nativeEvent` như mọi sự kiện compat', () => {
    let native: unknown = null;
    mount(h('input', { type: 'time', value: '09:00', onChange: (e: Event & { nativeEvent?: Event }) => (native = e.nativeEvent) }));
    const input = host.querySelector('input')!;
    input.value = '10:30';
    const ev = new Event('change', { bubbles: true });
    input.dispatchEvent(ev);
    expect(native).toBe(ev);
  });

  it('phát cả `input` rồi `change`: onChange chỉ chạy một lần', async () => {
    const calls: string[] = [];
    mount(h(DateField, { calls }));
    const input = host.querySelector('input')!;
    input.value = '2026-12-26';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(calls).toEqual(['2026-12-26']);
    expect(input.value).toBe('2026-12-26');
  });

  it('ô chữ: gõ nhiều lần rồi rời ô (`change`) không gọi thêm', async () => {
    const calls: string[] = [];
    function Name() {
      const [v, setV] = useState('');
      return h('input', { value: v, onChange: (e: Event) => (calls.push((e.currentTarget as HTMLInputElement).value), setV((e.currentTarget as HTMLInputElement).value)) });
    }
    mount(h(Name, null));
    const input = host.querySelector('input')!;
    type(input, 'A');
    type(input, 'An');
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(calls).toEqual(['A', 'An']);
  });

  it('hàm xử lý gọi stopPropagation vẫn được trả ô về giá trị đã render', async () => {
    function Stop() {
      const [v, setV] = useState('1');
      return h('input', {
        value: v,
        onChange: (e: Event) => {
          e.stopPropagation();
          setV((e.currentTarget as HTMLInputElement).value.replace(/\D/g, ''));
        },
      });
    }
    mount(h(Stop, null));
    const input = host.querySelector('input')!;
    type(input, '1x');
    await flush();
    expect(input.value).toBe('1');
  });

  it('`value={undefined}` kèm `defaultValue` là ô không kiểm soát như React: gõ được', async () => {
    mount(h('input', { value: undefined, defaultValue: 'a' }));
    const input = host.querySelector('input')!;
    type(input, 'ab');
    await flush();
    expect(input.value).toBe('ab');
  });
});

describe('autoFocus như React: ô được focus khi gắn vào trang, chỉ một lần', () => {
  it('ô mới gắn có autoFocus thì được focus; render lại không giật focus về', async () => {
    let rerender: () => void = () => undefined;
    function Form() {
      const [n, setN] = useState(0);
      rerender = () => setN((x) => x + 1);
      return h('div', null, h('input', { autoFocus: true, 'data-n': n }), h('button', { type: 'button' }));
    }
    mount(h(Form, null));
    await flush();
    expect(document.activeElement).toBe(host.querySelector('input'));
    host.querySelector('button')!.focus();
    rerender();
    await flush();
    expect(document.activeElement).toBe(host.querySelector('button'));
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

  it('lượt render do cú chạm gây ra: effect chạy xong trước khi trình duyệt vẽ (trước tác vụ kế), như React 18', async () => {
    let measured = 0;
    function Panel() {
      const [open, setOpen] = useState(false);
      useEffect(() => {
        if (open) measured += 1;
      }, [open]);
      return h('button', { type: 'button', onClick: () => setOpen(true) });
    }
    mount(h(Panel, null));
    await new Promise((r) => setTimeout(r, 60));
    host.querySelector('button')!.click();
    await flush();
    expect(measured).toBe(1);
  });

  it('effect cứ đặt state mỗi lần chạy (vòng lặp) sau cú chạm: không chiếm hết microtask, tác vụ kế vẫn tới lượt', async () => {
    let runs = 0;
    function Loop() {
      const [on, setOn] = useState(false);
      const [n, setN] = useState(0);
      useEffect(() => {
        if (!on) return;
        runs += 1;
        if (runs < 10_000) setN(n + 1);
      }, [on, n]);
      return h('button', { type: 'button', onClick: () => setOn(true) });
    }
    mount(h(Loop, null));
    await new Promise((r) => setTimeout(r, 60));
    host.querySelector('button')!.click();
    await flush();
    expect(runs).toBeGreaterThan(0);
    expect(runs).toBeLessThanOrEqual(60);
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
