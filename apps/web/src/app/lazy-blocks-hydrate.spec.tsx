// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createContext, useContext, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Vitest phân giải `next/dynamic` ra bản của Pages Router; trang thật dùng bản App Router (khác nhau ở ranh giới Suspense, đúng thứ ca này kiểm).
vi.mock('next/dynamic', async () => {
  const mod = (await import('next/dist/shared/lib/app-dynamic')) as unknown as { default: { default?: unknown } };
  return { default: mod.default.default ?? mod.default };
});

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null }));
vi.mock('./not-found-view', async () => {
  await gate.wait;
  return { NotFoundView: () => <main data-testid="body">Nội dung từ máy chủ</main> };
});
vi.mock('./san-pham/[slug]/not-found-view', async () => {
  await gate.wait;
  return { ProductNotFoundView: () => <main data-testid="body">Nội dung từ máy chủ</main> };
});
vi.mock('./san-pham/[slug]/pdp-story-band', async () => {
  await gate.wait;
  return { PdpStoryBand: () => <main data-testid="body">Nội dung từ máy chủ</main> };
});
vi.mock('./san-pham/[slug]/pdp-rails', async () => {
  await gate.wait;
  return { PdpRails: () => <main data-testid="body">Nội dung từ máy chủ</main> };
});

const Ctx = createContext(0);
/** Như AuthProvider: đổi giá trị context ngay sau khi khung trang sống. */
function Provider({ children }: { children: ReactNode }) {
  const [n, setN] = useState(0);
  useEffect(() => setN(1), []);
  return <Ctx.Provider value={n}>{children}</Ctx.Provider>;
}
const Reader = () => <i>{useContext(Ctx)}</i>;
const page = (Block: ComponentType) => (
  <Provider>
    <Reader />
    <Block />
  </Provider>
);

const CASES: [string, () => Promise<ComponentType>][] = [
  ['not-found-lazy.tsx', async () => (await import('./not-found-lazy')).NotFoundLazy],
  ['san-pham/[slug]/not-found-lazy.tsx', async () => (await import('./san-pham/[slug]/not-found-lazy')).ProductNotFoundLazy],
  ['san-pham/[slug]/pdp-story-lazy.tsx', async () => (await import('./san-pham/[slug]/pdp-story-lazy')).PdpStoryBand as unknown as ComponentType],
  ['san-pham/[slug]/pdp-below-lazy.tsx', async () => (await import('./san-pham/[slug]/pdp-below-lazy')).PdpRails as unknown as ComponentType],
];

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  gate.wait = null;
  vi.resetModules();
  document.body.innerHTML = '';
});

const tick = () => new Promise((r) => setTimeout(r, 30));

describe('khối tải riêng có sẵn HTML từ máy chủ: không lúc nào biến mất trong lúc chờ chunk', () => {
  it.each(CASES)('%s', async (file, load) => {
    let arrive = () => {};
    gate.wait = new Promise((r) => (arrive = r));
    const Block = await load();
    const box = document.body.appendChild(document.createElement('div'));
    // HTML như máy chủ dựng: `lazy` + Suspense có cặp dấu `<!--$-->`, `next/dynamic` không `loading` thì không có.
    const usesSuspense = /<Suspense|loading:/.test(readFileSync(join(__dirname, file), 'utf8'));
    const body = '<main data-testid="body">Nội dung từ máy chủ</main>';
    box.innerHTML = `<i>0</i>${usesSuspense ? `<!--$-->${body}<!--/$-->` : body}`;
    const server = box.querySelector('[data-testid="body"]');
    await act(async () => {
      root = hydrateRoot(box, page(Block));
      await tick();
    });
    expect(box.querySelector('[data-testid="body"]')).toBe(server);

    await act(async () => {
      arrive();
      await tick();
    });
    expect(box.querySelector('i')?.textContent).toBe('1');
    expect(box.querySelector('[data-testid="body"]')).toBe(server);
  });
});
