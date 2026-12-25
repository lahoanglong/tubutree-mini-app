import type { Page } from '@playwright/test';
import { expect } from './mock-api';

/**
 * Các kiểu máy và mạng làm Trang chủ đổi chiều cao SAU khi vị trí cuộn đã khôi phục. Mỗi kiểu dựng có chủ đích, không chờ máy chậm ngẫu nhiên:
 * - `noAnchor`: trình duyệt không tự giữ neo cuộn (Safari trên iPhone đời cũ), nên khối mọc thêm phía trên đẩy hẳn nội dung xuống;
 * - `lateBackPad`: lớp `with-back-btn` (đệm 48px đầu trang của Mini App) gỡ muộn 300ms, như khi effect sau khi vẽ bị luồng chính bận giữ lại;
 * - `padAfterCheck`: luồng chính bận nên app đã đặt vị trí VÀ kiểm lại xong, lớp đệm mới được gỡ, cả ba trước khung hình đầu tiên (đỏ trên CI 25/12: 842 → 794);
 * - `slowNet`: mọi API và ảnh chậm 700ms kể từ lúc Back.
 */
export interface BackScrollEnv {
  noAnchor?: boolean;
  lateBackPad?: boolean;
  padAfterCheck?: boolean;
  slowNet?: boolean;
}

export async function setupBackScrollEnv(page: Page, env: BackScrollEnv): Promise<void> {
  if (env.noAnchor) {
    await page.addInitScript(() => {
      const add = () => {
        const s = document.createElement('style');
        s.textContent = '* { overflow-anchor: none !important; }';
        document.head.append(s);
      };
      if (document.head) add();
      else document.addEventListener('DOMContentLoaded', add);
    });
  }
  if (env.lateBackPad) {
    await page.addInitScript(() => {
      const CLASS = 'with-back-btn';
      const { toggle, remove } = DOMTokenList.prototype;
      const late = (list: DOMTokenList) => setTimeout(() => remove.call(list, CLASS), 300);
      DOMTokenList.prototype.toggle = function (token: string, force?: boolean) {
        if (token === CLASS && force === false && this.contains(CLASS)) {
          late(this);
          return false;
        }
        return force === undefined ? toggle.call(this, token) : toggle.call(this, token, force);
      };
      DOMTokenList.prototype.remove = function (...tokens: string[]) {
        if (tokens.length === 1 && tokens[0] === CLASS && this.contains(CLASS)) late(this);
        else remove.apply(this, tokens);
      };
    });
  }
  if (env.padAfterCheck) {
    await page.addInitScript(() => {
      const CLASS = 'with-back-btn';
      const { toggle, remove } = DOMTokenList.prototype;
      const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
      let waiting: DOMTokenList | null = null;
      let sets = 0;
      const release = () => {
        if (waiting) remove.call(waiting, CLASS);
        waiting = null;
        sets = 0;
      };
      const hold = (list: DOMTokenList) => {
        waiting = list;
        // Trang không khôi phục vị trí (vd. mở từ đầu) thì vẫn phải gỡ đệm.
        setTimeout(release, 1000);
      };
      DOMTokenList.prototype.toggle = function (token: string, force?: boolean) {
        if (token === CLASS && force === false && this.contains(CLASS)) {
          hold(this);
          return false;
        }
        return force === undefined ? toggle.call(this, token) : toggle.call(this, token, force);
      };
      DOMTokenList.prototype.remove = function (...tokens: string[]) {
        if (tokens.length === 1 && tokens[0] === CLASS && this.contains(CLASS)) hold(this);
        else remove.apply(this, tokens);
      };
      Object.defineProperty(Element.prototype, 'scrollTop', {
        ...scrollTop,
        set(this: Element, y: number) {
          scrollTop.set!.call(this, y);
          if (y < 1 || !this.classList.contains('zaui-page') || !document.body.classList.contains(CLASS)) return;
          sets += 1;
          if (sets === 1) {
            const until = performance.now() + 70;
            while (performance.now() < until);
          } else queueMicrotask(release);
        },
      });
    });
  }
}

/**
 * CPU chậm 4 lần khi đặt `E2E_SLOW_CPU=1` (lượt lặp tìm ca chập chờn; CI thường không bật). WebKit không có lệnh bóp CPU như Chromium, nên chiếm luồng chính
 * 15ms trong mỗi 20ms: trang chỉ còn một phần tư thời gian để chạy.
 */
export async function slowCpu(page: Page): Promise<void> {
  if (process.env.E2E_SLOW_CPU !== '1') return;
  if (page.context().browser()?.browserType().name() === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    return;
  }
  await page.addInitScript(() => {
    const burn = () => {
      const until = performance.now() + 15;
      while (performance.now() < until);
      setTimeout(burn, 5);
    };
    burn();
  });
}

/** Gọi ngay trước `page.goBack()`. */
export async function slowNetwork(page: Page): Promise<void> {
  await page.route(
    (u) => /\/api\/|\/img|\/_next\/image|\.(?:png|jpe?g|webp|avif)$/.test(u.pathname),
    async (route) => {
      await new Promise((ok) => setTimeout(ok, 700));
      // Trang có thể đã đóng khi hết 700ms: request huỷ theo, không phải lỗi của ca.
      await route.fallback().catch(() => undefined);
    },
  );
}

/**
 * Đòi vị trí trên màn hình về đúng đích VÀ đứng yên ở đó qua năm lần đọc liền nhau (~1 giây): đọc một lần thì trúng lúc nội dung còn sắp nhảy.
 */
export async function expectSettledAt(read: () => Promise<number | null>, target: number, tolerance: number, timeout = 8_000): Promise<void> {
  let streak = 0;
  let last: number | null = null;
  await expect
    .poll(
      async () => {
        last = await read();
        streak = last !== null && Math.abs(last - target) <= tolerance ? streak + 1 : 0;
        return streak >= 5 ? 'đứng yên đúng chỗ' : `đang ở ${last}, đích ${target} (±${tolerance})`;
      },
      { timeout, intervals: [200] },
    )
    .toBe('đứng yên đúng chỗ');
}
