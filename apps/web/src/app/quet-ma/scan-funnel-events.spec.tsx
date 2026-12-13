// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  cfg: {} as Record<string, unknown>,
  phase: 'authenticated' as string,
  track: vi.fn(),
}));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => mocks.cfg }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({ SessionUnavailable: () => <p /> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: (path: string) => Promise.resolve(path.includes('claims') ? { data: [], meta: { page: 1, limit: 10, total: 0 }, searching: [] } : { phone: '0901234567' }),
    post: () => Promise.reject(new Error('không gọi')),
    patch: () => Promise.reject(new Error('không gọi')),
  },
}));
vi.mock('@/components/points/post-scan-offer-lazy', () => ({ PostScanOffer: () => null }));
vi.mock('@/lib/code-scan-zxing', () => ({ createDecoder: () => ({ decodeSource: () => [] }) }));
vi.mock('@/lib/analytics', () => ({ trackWebEvent: (...a: unknown[]) => mocks.track(...a), trackingDisabled: () => false }));

import { resetScanFunnel } from '@/lib/scan-funnel';
import { ScanView } from './scan-view';

const BASE = { isLoaded: true, miniappLiveEnabled: false };
const loyalty = (over: Record<string, unknown> = {}) => ({ marketplaceEarnPct: 5, marketplaceClaimEnabled: true, ...over });
const steps = () => mocks.track.mock.calls.map((c) => `${c[0]}:${JSON.stringify(c[1])}`);

let mounted: Rendered | null = null;
const mount = async () => {
  mounted = render(<ScanView />);
  await flush(4);
  return mounted.container;
};

beforeEach(() => {
  mocks.track.mockReset();
  mocks.phase = 'authenticated';
  sessionStorage.clear();
  resetScanFunnel();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('/quet-ma: đếm các bước phần trên của phễu (scan_funnel)', () => {
  it('cờ đo tắt (mặc định, kể cả thiếu trường): không gửi sự kiện nào', async () => {
    mocks.cfg = { ...BASE, loyalty: loyalty() };
    await mount();
    mocks.cfg = { ...BASE, loyalty: loyalty({ scanFunnelEventsEnabled: false }) };
    expect(steps()).toEqual([]);
  });

  it('cờ đo bật nhưng tính năng tắt ("sắp mở"): không gửi gì', async () => {
    mocks.cfg = { ...BASE, loyalty: loyalty({ marketplaceClaimEnabled: false, scanFunnelEventsEnabled: true }) };
    await mount();
    expect(steps()).toEqual([]);
  });

  it('cấu hình chưa tải: không gửi gì', async () => {
    mocks.cfg = { isLoaded: false, loyalty: loyalty({ scanFunnelEventsEnabled: true }) };
    await mount();
    expect(steps()).toEqual([]);
  });

  it('bật: mở trang gửi view rồi form, mỗi bước một lần, chỉ có khoá step', async () => {
    mocks.cfg = { ...BASE, loyalty: loyalty({ scanFunnelEventsEnabled: true }) };
    await mount();
    expect(steps()).toEqual(['scan_funnel:{"step":"view"}', 'scan_funnel:{"step":"form"}']);
  });

  it('khách vãng lai cũng đi qua view và form', async () => {
    mocks.phase = 'guest';
    mocks.cfg = { ...BASE, loyalty: loyalty({ scanFunnelEventsEnabled: true }) };
    await mount();
    expect(steps()).toEqual(['scan_funnel:{"step":"view"}', 'scan_funnel:{"step":"form"}']);
  });

  it('mở ô gõ tay gửi manual một lần (đóng rồi mở lại không gửi thêm); gõ mã không gửi gì thêm', async () => {
    mocks.cfg = { ...BASE, loyalty: loyalty({ scanFunnelEventsEnabled: true }) };
    const c = await mount();
    mocks.track.mockReset();
    click(c.querySelector('[data-testid="claim-manual-toggle"]'));
    await flush(2);
    click(c.querySelector('[data-testid="claim-manual-toggle"]'));
    await flush(2);
    click(c.querySelector('[data-testid="claim-manual-toggle"]'));
    await flush(2);
    expect(steps()).toEqual(['scan_funnel:{"step":"manual"}']);
    expect(JSON.stringify(mocks.track.mock.calls)).not.toMatch(/SPX|0901/);
  });
});
