// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLY_TAP_KEEP_MS, NAV_PENDING_ATTR, TAP_WAIT_ATTR, tapBootScript } from './tap-boot';

const wire = (el: Element) => Object.assign(el, { __reactProps$x: {} });
const goLive = () => (document.body.dataset.hydrated = 'true');
const tap = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

beforeAll(() => {
  new Function(tapBootScript())();
});
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  delete document.body.dataset.hydrated;
  document.documentElement.removeAttribute(NAV_PENDING_ATTR);
});
afterEach(() => {
  vi.advanceTimersByTime(EARLY_TAP_KEEP_MS + 1_000);
  vi.useRealTimers();
});

function button(attrs = ''): { el: HTMLButtonElement; clicks: () => number } {
  document.body.insertAdjacentHTML('beforeend', `<button type="button" ${attrs}><span>Lọc</span></button>`);
  const el = document.body.lastElementChild as HTMLButtonElement;
  let n = 0;
  el.addEventListener('click', () => {
    if (document.body.dataset.hydrated) n += 1;
  });
  return { el, clicks: () => n };
}

describe('cú chạm trước khi trang sống', () => {
  it('nút: báo đang chờ ngay, rồi bấm lại đúng một lần khi React gắn xong', () => {
    const { el, clicks } = button();
    tap(el.firstElementChild!);
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(true);
    vi.advanceTimersByTime(3_000);
    expect(clicks()).toBe(0);
    wire(el);
    goLive();
    vi.advanceTimersByTime(500);
    expect(clicks()).toBe(1);
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(clicks()).toBe(1);
  });

  it('khung trang sống mà nút chưa được React gắn thì còn chờ', () => {
    const { el, clicks } = button();
    tap(el);
    goLive();
    vi.advanceTimersByTime(1_000);
    expect(clicks()).toBe(0);
    wire(el);
    vi.advanceTimersByTime(500);
    expect(clicks()).toBe(1);
  });

  it('chạm nhiều nút: chỉ làm việc của cú cuối', () => {
    const a = button();
    const b = button();
    tap(a.el);
    tap(b.el);
    expect(a.el.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
    [a.el, b.el].forEach(wire);
    goLive();
    vi.advanceTimersByTime(500);
    expect([a.clicks(), b.clicks()]).toEqual([0, 1]);
  });

  it('quá hạn thì bỏ, không bấm muộn', () => {
    const { el, clicks } = button();
    tap(el);
    vi.advanceTimersByTime(EARLY_TAP_KEEP_MS + 200);
    wire(el);
    goLive();
    vi.advanceTimersByTime(1_000);
    expect(clicks()).toBe(0);
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
  });

  it('nút đang khoá thì không giữ', () => {
    const { el } = button('aria-disabled="true"');
    tap(el);
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
  });

  it('link trong trang: bật thanh tiến độ, để trình duyệt tự đi; link ngoài và link tới chính trang này thì không', () => {
    document.body.innerHTML = '<a id="in" href="/uu-dai">Ưu đãi</a><a id="out" href="https://zalo.me/x">Zalo</a><a id="self" href="/">Trang chủ</a>';
    document.body.addEventListener('click', (e) => e.preventDefault(), { once: false });
    tap(document.getElementById('out')!);
    tap(document.getElementById('self')!);
    expect(document.documentElement.hasAttribute(NAV_PENDING_ATTR)).toBe(false);
    tap(document.getElementById('in')!);
    expect(document.documentElement.hasAttribute(NAV_PENDING_ATTR)).toBe(true);
  });

  it('form không khai action: chặn trình duyệt đưa chữ khách gõ lên địa chỉ, gửi lại khi trang sống', () => {
    document.body.innerHTML = '<form><input name="phone" value="x"><button>Gửi</button></form>';
    const form = document.querySelector('form')!;
    let sent = 0;
    form.addEventListener('submit', (e) => {
      if (document.body.dataset.hydrated) sent += 1;
      e.preventDefault();
    });
    const early = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(early);
    expect(early.defaultPrevented).toBe(true);
    expect(sent).toBe(0);
    wire(form);
    goLive();
    vi.advanceTimersByTime(500);
    expect(sent).toBe(1);
  });

  it('trang đã sống: không đụng tới gì', () => {
    goLive();
    const { el, clicks } = button();
    tap(el);
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(clicks()).toBe(1);
  });
});
