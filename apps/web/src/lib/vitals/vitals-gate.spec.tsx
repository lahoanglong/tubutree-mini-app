// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const start = vi.hoisted(() => vi.fn());
const rum = vi.hoisted(() => ({ value: { enabled: true, samplePct: 40 } }));
vi.mock('./web-vitals', () => ({ startWebVitals: start }));
vi.mock('./rum-config', () => ({ getRumConfig: async () => rum.value }));

import { VitalsGate } from './vitals-gate';
import { EarlyWebVitals } from './web-vitals-reporter';

/** Trình duyệt chạy script trong HTML ngay khi đọc tới, không chờ React. */
const runGateScript = async () => {
  const html = renderToStaticMarkup(await VitalsGate());
  const code = /<script>(.*?)<\/script>/s.exec(html)?.[1];
  if (code) new Function(code)();
  return code;
};

let root: Root;
const mount = () => act(() => root.render(<EarlyWebVitals />));
beforeEach(() => {
  start.mockClear();
  rum.value = { enabled: true, samplePct: 40 };
  delete (window as { __tubuRum?: number }).__tubuRum;
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

describe('bộ đo chạy từ khung trang, không chờ React dựng xong khối cờ', () => {
  it('HTML có cờ trước khi khung trang chạy: bắt đầu đo ngay', async () => {
    await runGateScript();
    mount();
    expect(start).toHaveBeenCalledWith(40);
  });

  it('HTML có cờ sau khi khung trang chạy (khối cờ tới muộn): bắt đầu đo lúc cờ tới', async () => {
    mount();
    expect(start).not.toHaveBeenCalled();
    await runGateScript();
    expect(start).toHaveBeenCalledWith(40);
  });

  it('cờ tắt: HTML không có script, không đo', async () => {
    rum.value = { enabled: false, samplePct: 0 };
    expect(await runGateScript()).toBeUndefined();
    mount();
    expect(start).not.toHaveBeenCalled();
  });

  it('khung trang dựng EarlyWebVitals trực tiếp, ngoài ranh giới Suspense của khối cờ', () => {
    const shell = readFileSync(join(__dirname, '../../app/layout-shell.tsx'), 'utf8');
    expect(shell).toMatch(/<EarlyWebVitals \/>\s*\{vitals\}/);
    expect(shell).not.toContain('<Suspense');
    expect(readFileSync(join(__dirname, '../../app/layout.tsx'), 'utf8')).toMatch(/<Suspense fallback=\{null\}>\s*<VitalsGate \/>/);
  });
});
