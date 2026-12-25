// @vitest-environment jsdom
import { startTransition, Suspense, use, useEffect, useState, type ReactNode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * React 19 tự hydrate rồi chạy handler ngay trong cú chạm rơi vào lúc đang hydrate. Script ở <head> phải nhận ra và không bấm lại; còn cú chạm vào khối Suspense chưa
 * hydrate thì React chặn và bỏ hẳn, nên script phải giữ. Dùng `hydrateRoot` thật vì giả lập bằng thuộc tính không thấy được cả hai chuyện đó.
 */
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('@/lib/use-chunk-recovery', () => ({ serverAnswers: async () => false }));

import { NavProgress } from '@/components/nav-progress';
import { QuantitySelector } from '@/components/ui/quantity-selector';
import { onRouterTransitionStart } from '../instrumentation-client';
import { NAV_PENDING_ATTR, TAP_WAIT_ATTR, tapBootScript } from './tap-boot';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const tap = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

let root: Root | null = null;
beforeAll(() => {
  new Function(tapBootScript())();
});
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = '';
  delete document.body.dataset.hydrated;
  document.documentElement.removeAttribute(NAV_PENDING_ATTR);
  window.history.replaceState({}, '', '/');
});

function Shell({ children }: { children: ReactNode }) {
  useEffect(() => {
    document.body.dataset.hydrated = 'true';
  }, []);
  return children;
}
function paint(ui: ReactNode): { box: HTMLElement; hydrate: (next?: ReactNode) => void } {
  const box = document.createElement('div');
  document.body.append(box);
  box.innerHTML = renderToString(<Shell>{ui}</Shell>);
  return { box, hydrate: (next = ui) => startTransition(() => void (root = hydrateRoot(box, <Shell>{next}</Shell>))) };
}

describe('chạm quanh lúc hydrate', () => {
  it('chạm lúc React đang hydrate: tăng số lượng đúng một, không nhảy hai', async () => {
    const Qty = () => {
      const [n, setN] = useState(1);
      return <QuantitySelector value={n} max={9} onChange={setN} />;
    };
    const { box, hydrate } = paint(<Qty />);
    const plus = box.querySelector('[aria-label="Tăng số lượng"]')!;
    const shown = () => box.querySelector('[aria-live]')!.textContent;
    hydrate();
    tap(plus);
    await sleep(20);
    expect(shown()).toBe('2');
    expect(plus.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
    await sleep(500);
    expect(shown()).toBe('2');
  });

  it('chạm trước cả hydrate: vẫn được làm, đúng một lần', async () => {
    const calls = vi.fn();
    const { box, hydrate } = paint(<button onClick={calls}>Lọc</button>);
    const el = box.querySelector('button')!;
    tap(el);
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(true);
    hydrate();
    await sleep(500);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
  });

  it.each([
    ['trước khi khung trang sống', false],
    ['khung trang đã sống, khối vẫn chưa', true],
  ])('nút trong Suspense chưa hydrate, chạm %s: giữ lại và làm đúng một lần khi khối sống', async (_name, afterLive) => {
    const calls = vi.fn();
    let load!: () => void;
    const chunk = new Promise<void>((resolve) => (load = resolve));
    const Late = ({ wait }: { wait: boolean }) => {
      if (wait) use(chunk);
      return <i>khối tải muộn</i>;
    };
    // Nút đứng TRƯỚC phần đang treo: lượt hydrate dở đã gắn props lên nút dù khối chưa sống.
    const block = (wait: boolean) => (
      <Suspense fallback={null}>
        <button onClick={calls}>Mua</button>
        <Late wait={wait} />
      </Suspense>
    );
    const { box, hydrate } = paint(block(false));
    const el = box.querySelector('button')!;
    hydrate(block(true));
    if (afterLive) {
      await sleep(150);
      expect(document.body.dataset.hydrated).toBe('true');
    }
    tap(el);
    await sleep(200);
    expect(calls).not.toHaveBeenCalled();
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(true);
    load();
    await sleep(500);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(el.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
  });

  it('gửi form lúc React đang hydrate: đúng một lần', async () => {
    const sent = vi.fn();
    const { box, hydrate } = paint(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sent();
        }}
      >
        <button>Gửi</button>
      </form>,
    );
    hydrate();
    box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await sleep(500);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('chạm link lúc React đang hydrate: tới trang mới thì thanh và dấu chờ đều tắt', async () => {
    const client = new QueryClient();
    const go = () => {
      startTransition(() => onRouterTransitionStart('/uu-dai', 'push'));
      setTimeout(() => window.history.pushState({}, '', '/uu-dai'), 200);
    };
    const { box, hydrate } = paint(
      <QueryClientProvider client={client}>
        <NavProgress />
        <a
          href="/uu-dai"
          onClick={(e) => {
            e.preventDefault();
            go();
          }}
        >
          Ưu đãi
        </a>
      </QueryClientProvider>,
    );
    hydrate();
    const link = box.querySelector('a')!;
    tap(link);
    await sleep(700);
    expect(window.location.pathname).toBe('/uu-dai');
    expect(document.documentElement.hasAttribute(NAV_PENDING_ATTR)).toBe(false);
    expect(link.hasAttribute(TAP_WAIT_ATTR)).toBe(false);
  });
});
