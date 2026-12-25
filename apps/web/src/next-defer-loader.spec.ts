// @vitest-environment jsdom
import { createRequire } from 'node:module';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const load = createRequire(join(__dirname, 'next-defer-loader.spec.ts'));
const { deferOnlyWhenDifferent, ROUTER_FILES } = load('../next-defer-loader.cjs') as {
  deferOnlyWhenDifferent: (source: string, file: string) => string;
  ROUTER_FILES: RegExp;
};
// Đúng bản React mà Next đóng gói cho App Router, không phải gói `react` trong package.json.
const React = load('next/dist/compiled/react') as typeof import('react');
const { hydrateRoot } = load('next/dist/compiled/react-dom/client') as typeof import('react-dom/client');

const NEXT = realpathSync(dirname(load.resolve('next/package.json')));
const FILES = ['dist', 'dist/esm'].flatMap((dir) => ['layout-router', 'app-router'].map((name) => join(NEXT, dir, 'client/components', `${name}.js`)));
const APP_ROUTER = join(NEXT, 'dist/esm/client/components/app-router.js');
const original = readFileSync(APP_ROUTER, 'utf8');

type HeadFn = (props: { headCacheNode: { head: unknown; prefetchHead: unknown } }) => unknown;

/** Lấy nguyên hàm `Head` trong mã Next để chạy thật. */
function headOf(source: string, useDeferredValue: unknown): HeadFn {
  const body = /function Head\(param\) \{[\s\S]*?\n\}/.exec(source)?.[0];
  if (!body) throw new Error('Next đã đổi hàm Head của app-router.js');
  return new Function('useDeferredValue', `${body}; return Head;`)(useDeferredValue) as HeadFn;
}

/** Số lần React dựng khung trang trong `ms` (dừng sớm khi quá 20 lần) lúc thân trang còn đợi tệp mã và không khối Suspense nào bọc nó, như lúc hydrate. */
async function framesWhileWaiting(source: string, ms: number): Promise<number> {
  const Head = headOf(source, React.useDeferredValue);
  const headCacheNode = { head: null, prefetchHead: null };
  let frames = 0;
  let arrive!: (text: string) => void;
  const code = new Promise<string>((done) => (arrive = done));
  const Body = () => React.createElement('p', null, React.use(code));
  const Frame = () => {
    frames += 1;
    return React.createElement(React.Fragment, null, React.createElement(Head as never, { headCacheNode }), React.createElement(Body));
  };

  const box = document.createElement('div');
  box.innerHTML = '<p>Trang</p>';
  document.body.append(box);
  let root!: ReturnType<typeof hydrateRoot>;
  React.startTransition(() => {
    root = hydrateRoot(box, React.createElement(Frame));
  });
  const until = Date.now() + ms;
  while (Date.now() < until && frames <= 20) await new Promise((done) => setTimeout(done, 20));
  const waiting = frames;
  arrive('Trang');
  await new Promise((done) => setTimeout(done, 50));
  expect(box.innerHTML).toBe('<p>Trang</p>');
  root.unmount();
  box.remove();
  return waiting;
}

describe('bộ định tuyến Next: trang đợi mã thì khung trang không bị dựng lại liên tục', () => {
  it('mã gốc của Next còn lỗi (đỏ ở đây nghĩa là Next đã tự sửa: gỡ loader)', async () => {
    expect(await framesWhileWaiting(original, 4_000)).toBeGreaterThan(20);
  });

  it('mã đã qua loader: chỉ dựng vài lần rồi đứng chờ', async () => {
    const frames = await framesWhileWaiting(deferOnlyWhenDifferent(original, APP_ROUTER), 500);
    expect(frames).toBeGreaterThan(0);
    expect(frames).toBeLessThanOrEqual(5);
  });

  it('có bản đầu khác bản cuối: vẫn đưa bản đầu cho React như Next định; trùng nhau thì không đưa', () => {
    const calls: unknown[][] = [];
    const Head = headOf(deferOnlyWhenDifferent(original, APP_ROUTER), (...args: unknown[]) => calls.push(args));
    Head({ headCacheNode: { head: 'cuối', prefetchHead: 'đầu' } });
    Head({ headCacheNode: { head: 'cuối', prefetchHead: null } });
    expect(calls).toEqual([
      ['cuối', 'đầu'],
      ['cuối', undefined],
    ]);
  });

  it.each(FILES)('%s: loader nhận đúng tệp và sửa đúng một lời gọi', (file) => {
    const source = readFileSync(file, 'utf8');
    expect(ROUTER_FILES.test(file)).toBe(true);
    const out = deferOnlyWhenDifferent(source, file);
    expect(out).toMatch(/useDeferredValue\)?\((cacheNode\.rsc|head), resolvedPrefetchRsc === \1 \? undefined : resolvedPrefetchRsc\)/);
    expect(out.split('\n')).toHaveLength(source.split('\n').length);
  });

  it('Next đổi mã nên không thấy lời gọi: dừng bản dựng thay vì lặng lẽ mất bản vá', () => {
    expect(() => deferOnlyWhenDifferent('export default 1;', 'app-router.js')).toThrow(/app-router\.js/);
  });

  it('bản dựng cho trình duyệt có gắn loader', () => {
    expect(readFileSync(join(__dirname, '../next.config.mjs'), 'utf8')).toContain("loader: path.join(dirname, 'next-defer-loader.cjs')");
  });
});
