// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backWouldLoop, climbOnNextReplace, historyDepth, pathMatchesPrevious, previousPath, previousPath2, pushOrBack, resetToRootTab, stepsBackTo } from './nav-depth';

// Next ghi lịch sử bằng pushState/replaceState với state riêng của nó; spec giả lại đúng cách đó.
const nextPush = (path: string) => window.history.pushState({ __NA: true }, '', path);
const nextReplace = (path: string) => window.history.replaceState({ __NA: true }, '', path);
const popped = () => new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true }));
const go = async (delta: number) => {
  const p = popped();
  window.history.go(delta);
  await p;
};

beforeEach(() => {
  // Bản gốc của trình duyệt (không qua lớp đóng dấu): mỗi test bắt đầu ở một mục "vào thẳng" độ sâu 0.
  Object.getPrototypeOf(window.history).replaceState.call(window.history, { __NA: true }, '', '/gio-hang');
});

describe('nav-depth: đóng dấu tubuPrev', () => {
  it('mục vào thẳng không có trang trước', () => {
    expect(historyDepth()).toBe(0);
    expect(previousPath()).toBeUndefined();
  });

  it('push ghi đường dẫn đang đứng (kèm query) thành trang trước của mục mới', () => {
    nextReplace('/gio-hang?tab=a');
    nextPush('/thanh-toan');
    expect(historyDepth()).toBe(1);
    expect(previousPath()).toBe('/gio-hang?tab=a');
    nextPush('/chuyen-khoan/TB1');
    expect(historyDepth()).toBe(2);
    expect(previousPath()).toBe('/thanh-toan');
  });

  it('replace giữ nguyên độ sâu và trang trước của mục hiện tại', () => {
    nextPush('/thanh-toan');
    nextReplace('/thanh-toan?x=1');
    expect(historyDepth()).toBe(1);
    expect(previousPath()).toBe('/gio-hang');
  });

  it('replace ở mục vào thẳng không bịa ra trang trước', () => {
    nextReplace('/san-pham');
    expect(historyDepth()).toBe(0);
    expect(previousPath()).toBeUndefined();
  });

  it('lùi và tiến đứng đúng mục: mỗi mục giữ trang trước riêng của nó', async () => {
    nextPush('/thanh-toan');
    nextPush('/chuyen-khoan/TB1');
    await go(-1);
    expect(previousPath()).toBe('/gio-hang');
    await go(-1);
    expect(previousPath()).toBeUndefined();
    await go(2);
    expect(previousPath()).toBe('/thanh-toan');
  });

  it('tải lại: lúc hydrate Next ghi lại state mục hiện tại bằng replaceState trần, dấu vẫn còn', () => {
    nextPush('/thanh-toan');
    nextReplace('/thanh-toan');
    expect(historyDepth()).toBe(1);
    expect(previousPath()).toBe('/gio-hang');
  });

  it('state không phải object (trang ngoài Next) không bị đổi', () => {
    window.history.pushState(null, '', '/x');
    expect(window.history.state).toBeNull();
    expect(previousPath()).toBeUndefined();
  });
});

describe('nav-depth: pathMatchesPrevious và pushOrBack', () => {
  it('đích trần khớp trang trước theo pathname, bỏ qua query của trang trước', () => {
    nextReplace('/gio-hang?a=1');
    nextPush('/thanh-toan');
    expect(pathMatchesPrevious('/gio-hang')).toBe(true);
    expect(pathMatchesPrevious('/gio-hang?a=1')).toBe(true);
    expect(pathMatchesPrevious('/san-pham')).toBe(false);
  });

  it('đích có query phải khớp đủ, không lùi nhầm sang tab khác của cùng trang', () => {
    nextReplace('/ma-giam-gia');
    nextPush('/thanh-toan');
    expect(pathMatchesPrevious('/ma-giam-gia?tab=history')).toBe(false);
    expect(pathMatchesPrevious('/ma-giam-gia')).toBe(true);
  });

  it('vào thẳng (độ sâu 0) thì không bao giờ khớp', () => {
    expect(pathMatchesPrevious('/gio-hang')).toBe(false);
  });

  it('pushOrBack: đích là trang trước thì back(), không push', () => {
    nextPush('/thanh-toan');
    const router = { back: vi.fn(), push: vi.fn() };
    pushOrBack(router, '/gio-hang');
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('pushOrBack: đích khác trang trước, hoặc vào thẳng thì push', () => {
    const router = { back: vi.fn(), push: vi.fn() };
    pushOrBack(router, '/gio-hang');
    expect(router.push).toHaveBeenCalledWith('/gio-hang');
    nextPush('/thanh-toan');
    pushOrBack(router, '/san-pham');
    expect(router.push).toHaveBeenCalledWith('/san-pham');
    expect(router.back).not.toHaveBeenCalled();
  });
});

describe('nav-depth: hai mục về trước và nhận ra vòng lùi', () => {
  it('push thứ hai mang trang trước của mục cũ thành tubuPrev2; replace giữ nguyên cả hai', () => {
    nextPush('/thanh-toan');
    expect(previousPath2()).toBeUndefined();
    nextPush('/chuyen-khoan/TB1');
    expect(previousPath()).toBe('/thanh-toan');
    expect(previousPath2()).toBe('/gio-hang');
    nextReplace('/chuyen-khoan/TB1?x=1');
    expect(previousPath2()).toBe('/gio-hang');
  });

  it('stepsBackTo: 1 khi đích là trang ngay trước, 2 khi là trang trước nữa, 0 khi không có trong hai mục', () => {
    nextReplace('/');
    nextPush('/vuon-xanh');
    expect(stepsBackTo('/')).toBe(1);
    nextPush('/vuon-xanh/choi');
    expect(stepsBackTo('/')).toBe(2);
    expect(stepsBackTo('/vuon-xanh')).toBe(1);
    expect(stepsBackTo('/uu-dai')).toBe(0);
  });

  it('backWouldLoop: mục trước cùng trang (chỉ khác tab) là vòng', () => {
    nextReplace('/tai-khoan/don-hang?tab=shipping');
    nextPush('/tai-khoan/don-hang?tab=done');
    expect(backWouldLoop('/tai-khoan/don-hang')).toBe(true);
  });

  it('backWouldLoop: A → B → A là vòng, A → B → C thì không', () => {
    nextReplace('/san-pham/a');
    nextPush('/gio-hang');
    nextPush('/san-pham/a');
    expect(backWouldLoop('/san-pham/a')).toBe(true);
    nextReplace('/san-pham/c');
    expect(backWouldLoop('/san-pham/c')).toBe(false);
  });

  it('vào thẳng thì không có gì để vòng', () => {
    expect(backWouldLoop('/gio-hang')).toBe(false);
    expect(stepsBackTo('/gio-hang')).toBe(0);
  });

  it('climbOnNextReplace: mục thay thế kế tiếp về độ sâu 0 và bỏ trang trước; replace sau đó trở lại bình thường', () => {
    nextPush('/thanh-toan');
    nextPush('/gio-hang');
    climbOnNextReplace('/');
    nextReplace('/');
    expect(historyDepth()).toBe(0);
    expect(previousPath()).toBeUndefined();
    expect(previousPath2()).toBeUndefined();
    nextPush('/san-pham/a');
    nextReplace('/san-pham/a?x=1');
    expect(historyDepth()).toBe(1);
    expect(previousPath()).toBe('/');
  });

  it('climbOnNextReplace chỉ áp cho replace tới đúng đích; replace khác đường dẫn hoặc một push chen vào thì bỏ', () => {
    nextPush('/thanh-toan');
    climbOnNextReplace('/san-pham');
    nextReplace('/thanh-toan?x=1');
    expect(historyDepth()).toBe(1);
    nextPush('/gio-hang');
    nextReplace('/san-pham');
    expect(historyDepth()).toBe(2);
  });

  it('stepsBackTo exact: mục trước còn mang bộ lọc thì không tính là tab trần', () => {
    nextReplace('/san-pham?category=rau');
    nextPush('/uu-dai');
    expect(stepsBackTo('/san-pham')).toBe(1);
    expect(stepsBackTo('/san-pham', true)).toBe(0);
  });

  it('mục trang tự đẩy cho một bước của nó (tubuStep) không tính là vòng; replace trên mục đó vẫn giữ dấu', () => {
    nextReplace('/ctv/gian-hang');
    window.history.pushState({ __NA: true, tubuStep: true }, '', '/ctv/gian-hang?khoi=c1');
    expect(backWouldLoop('/ctv/gian-hang')).toBe(false);
    nextReplace('/ctv/gian-hang?khoi=c2');
    expect(backWouldLoop('/ctv/gian-hang')).toBe(false);
  });
});

describe('nav-depth: resetToRootTab (chạm tab gốc ở thanh đáy)', () => {
  const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

  it('vào thẳng (độ sâu 0): thay mục hiện tại, không lùi', () => {
    const go = vi.spyOn(window.history, 'go');
    const replace = vi.fn();
    resetToRootTab(replace, '/uu-dai');
    expect(replace).toHaveBeenCalledWith('/uu-dai');
    expect(go).not.toHaveBeenCalled();
    go.mockRestore();
  });

  it('sâu 2 mục: lùi thật về mục đầu rồi thay bằng tab đích đúng một lần', async () => {
    nextPush('/san-pham/abc');
    nextPush('/thanh-toan');
    const replace = vi.fn();
    const p = popped();
    resetToRootTab(replace, '/uu-dai');
    await p;
    await settled();
    expect(window.location.pathname).toBe('/gio-hang');
    expect(historyDepth()).toBe(0);
    expect(replace.mock.calls).toEqual([['/uu-dai']]);
  });

  it('mục đầu đã là tab đích (đường dẫn trần): chỉ lùi, không thay', async () => {
    nextPush('/san-pham/abc');
    const replace = vi.fn();
    const p = popped();
    resetToRootTab(replace, '/gio-hang');
    await p;
    await settled();
    expect(window.location.pathname).toBe('/gio-hang');
    expect(replace).not.toHaveBeenCalled();
  });

  it('mục đầu là tab đích nhưng mang query: vẫn thay về đường dẫn trần', async () => {
    nextReplace('/gio-hang?ma=A');
    nextPush('/san-pham/abc');
    const replace = vi.fn();
    const p = popped();
    resetToRootTab(replace, '/gio-hang');
    await p;
    await settled();
    expect(replace.mock.calls).toEqual([['/gio-hang']]);
  });
});
