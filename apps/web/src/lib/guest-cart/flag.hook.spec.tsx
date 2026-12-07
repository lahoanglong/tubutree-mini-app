// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { useGuestCartFlag } from './flag';

/** P-T-TG-WEB-GUEST-CART: useGuestCartFlag (trang giỏ chờ thay vì chớp tường đăng nhập). */
const KEY = ['public-config'];
let mounted: Rendered | null = null;
afterEach(() => { mounted?.unmount(); mounted = null; });

function Probe({ enabled }: { enabled?: boolean }) {
  const f = useGuestCartFlag(enabled === undefined ? undefined : { enabled });
  return <span data-testid="f">{JSON.stringify(f)}</span>;
}
const read = () => JSON.parse(mounted!.container.querySelector('[data-testid="f"]')!.textContent!) as { enabled: boolean; pending: boolean };
const mount = async (qc: QueryClient, enabled?: boolean) => { mounted = render(<Probe enabled={enabled} />, qc); await flush(); return read(); };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe('useGuestCartFlag', () => {
  it('đã có cấu hình bật: enabled true, không chờ', async () => {
    const qc = client();
    qc.setQueryData(KEY, { webGuestCartEnabled: true });
    expect(await mount(qc)).toEqual({ enabled: true, pending: false });
  });

  it('đã có cấu hình tắt hoặc API cũ không có trường: enabled false, không chờ', async () => {
    const off = client();
    off.setQueryData(KEY, { webGuestCartEnabled: false });
    expect(await mount(off)).toEqual({ enabled: false, pending: false });
    mounted!.unmount();
    const old = client();
    old.setQueryData(KEY, {});
    expect(await mount(old)).toEqual({ enabled: false, pending: false });
  });

  it('cấu hình chưa về (đang tải lần đầu): pending true, enabled false (không chớp tường đăng nhập rồi đổi)', async () => {
    const qc = client();
    expect(await mount(qc, false)).toEqual({ enabled: false, pending: true });
  });
});
