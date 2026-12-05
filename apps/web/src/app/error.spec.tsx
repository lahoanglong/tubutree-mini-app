// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ report: vi.fn(), reload: vi.fn(), clientError: vi.fn(async () => 'sent') }));
vi.mock('@/lib/client-error-report', () => ({ reportClientError: mocks.clientError }));
vi.mock('@/lib/error-report', () => ({ reportError: mocks.report, reportErrorSettled: async (e: unknown) => mocks.report(e) }));

import ErrorPage from './error';

let mounted: Rendered | null = null;
beforeEach(() => {
  sessionStorage.clear();
  mocks.report.mockReset();
  mocks.reload.mockReset();
  mocks.clientError.mockClear();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200 }));
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload: mocks.reload } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  mounted?.unmount();
  mounted = null;
});

const chunkErr = Object.assign(new Error('Loading chunk 6710 failed.'), { name: 'ChunkLoadError' });

describe('app/error.tsx', () => {
  it('lỗi thường: báo lỗi, nút "Thử lại" gọi reset', async () => {
    const reset = vi.fn();
    mounted = render(<ErrorPage error={new Error('x')} reset={reset} />);
    await flush();
    expect(mocks.report).toHaveBeenCalled();
    click(mounted.container.querySelector('button')!);
    expect(reset).toHaveBeenCalled();
    expect(mocks.reload).not.toHaveBeenCalled();
  });
  it('lỗi chunk lần đầu: tải lại một lần, không vẽ khối lỗi', async () => {
    mounted = render(<ErrorPage error={chunkErr} reset={vi.fn()} />);
    await vi.waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
    expect(mounted.container.innerHTML).toBe('');
  });
  it('lỗi chunk sau khi đã tải lại: hiện "Tải lại trang", bấm là tải lại chứ không reset', async () => {
    sessionStorage.setItem('tubu_chunk_reload_at', String(Date.now()));
    const reset = vi.fn();
    mounted = render(<ErrorPage error={chunkErr} reset={reset} />);
    await flush();
    expect(mocks.reload).not.toHaveBeenCalled();
    const btn = mounted.container.querySelector('button')!;
    expect(btn.textContent).toBe('Tải lại trang');
    click(btn);
    expect(mocks.reload).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });
  it('có dòng hỗ trợ "Cần hỗ trợ? Gọi 0984 606 774" (link tel: số gốc) và mã tham chiếu lấy từ error.digest', async () => {
    mounted = render(<ErrorPage error={Object.assign(new Error('x'), { digest: '1234567890' })} reset={vi.fn()} />);
    await flush();
    const c = mounted.container;
    expect(c.textContent).toContain('Cần hỗ trợ?');
    const tel = c.querySelector<HTMLAnchorElement>('a[href^="tel:"]')!;
    expect(tel.getAttribute('href')).toBe('tel:0984606774');
    expect(tel.textContent).toBe('Gọi 0984 606 774');
    expect(c.textContent).toContain('Mã tham chiếu: 1234567890');
    expect(c.querySelector('button')?.textContent).toBe('Thử lại');
  });
  it('không có digest (lỗi phía trình duyệt) hoặc digest lạ: không in mã, không có chữ "undefined" hay "null"', async () => {
    for (const digest of [undefined, '', 'a b<script>', 'x'.repeat(100)]) {
      mounted = render(<ErrorPage error={Object.assign(new Error('x'), { digest })} reset={vi.fn()} />);
      await flush();
      const text = mounted.container.textContent!;
      expect(text).not.toContain('Mã tham chiếu');
      expect(text).not.toMatch(/undefined|null/);
      expect(text).toContain('Cần hỗ trợ?');
      mounted.unmount();
    }
    mounted = null;
  });
  it('digest dài chỉ lấy 10 ký tự đầu', async () => {
    mounted = render(<ErrorPage error={Object.assign(new Error('x'), { digest: '0123456789ABCDEF' })} reset={vi.fn()} />);
    await flush();
    expect(mounted.container.textContent).toContain('Mã tham chiếu: 0123456789');
    expect(mounted.container.textContent).not.toContain('0123456789A');
  });
  it('lỗi chunk, nút "Tải lại trang": vẫn có dòng hỗ trợ', async () => {
    sessionStorage.setItem('tubu_chunk_reload_at', String(Date.now()));
    mounted = render(<ErrorPage error={chunkErr} reset={vi.fn()} />);
    await flush();
    expect(mounted.container.querySelector('a[href="tel:0984606774"]')).not.toBeNull();
  });
  it('W346: màn lỗi hiện thì báo client_error một lần cho lỗi đó (mô-đun nạp lười, cờ do mô-đun tự kiểm)', async () => {
    const err = new Error('x');
    mounted = render(<ErrorPage error={err} reset={vi.fn()} />);
    await vi.waitFor(() => expect(mocks.clientError).toHaveBeenCalledTimes(1));
    expect(mocks.clientError).toHaveBeenCalledWith(err);
    await flush();
    expect(mocks.clientError).toHaveBeenCalledTimes(1);
  });
  it('W346: lỗi chunk lần đầu (đang tự tải lại, chưa vẽ gì) thì chưa báo; sau khi đã tải lại và màn hiện thì báo', async () => {
    mounted = render(<ErrorPage error={chunkErr} reset={vi.fn()} />);
    await vi.waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
    expect(mocks.clientError).not.toHaveBeenCalled();
    mounted.unmount();
    sessionStorage.setItem('tubu_chunk_reload_at', String(Date.now()));
    mounted = render(<ErrorPage error={chunkErr} reset={vi.fn()} />);
    await vi.waitFor(() => expect(mocks.clientError).toHaveBeenCalledTimes(1));
  });
});
