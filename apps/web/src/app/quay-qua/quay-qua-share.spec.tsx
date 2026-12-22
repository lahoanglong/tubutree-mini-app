// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenWheel } from '@/lib/wheel-share-meta';

const mocks = vi.hoisted(() => ({ getOpenWheel: vi.fn() }));
vi.mock('@/lib/api', () => ({ getOpenWheel: mocks.getOpenWheel }));
vi.mock('@/components/event-wheel/wheel-view', () => ({ EventWheelView: () => null }));

const WHEEL = {
  event: {
    slug: 'giang-sinh-xanh-2026',
    title: 'Giáng sinh xanh',
    themeKey: 'christmas',
    hero: '#8c1c13',
    accent: '#1f4d35',
    endsAt: '2026-12-31T16:59:00.000Z',
    welcomeTickets: 3,
    freeshipThresholdVnd: 199_000,
    open: true,
  },
  prizes: ['PHYSICAL_GIFT', 'POINTS', 'NONE'].map((type, i) => ({ id: `p${i}`, label: `Giải ${i}`, type })),
} as unknown as OpenWheel;
const DEFAULT_PNG = readFileSync(path.join(process.cwd(), 'src/assets/og-default.png'));
const bytesOf = async (r: Response) => Buffer.from(await r.arrayBuffer());

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('/quay-qua/anh-chia-se', () => {
  it('đang mở: PNG 1200x630 dựng theo sự kiện, dưới 300 KB, khác ảnh mặc định', async () => {
    const { GET } = await import('./anh-chia-se/route');
    mocks.getOpenWheel.mockResolvedValue(WHEEL);
    const res = await GET();
    const png = await bytesOf(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(png.length).toBeLessThan(300_000);
    expect(png.equals(DEFAULT_PNG)).toBe(false);
  }, 30_000);

  it('đã đóng hoặc API lỗi: ảnh mặc định, mã 200', async () => {
    const { GET } = await import('./anh-chia-se/route');
    mocks.getOpenWheel.mockResolvedValue(null);
    expect((await bytesOf(await GET())).equals(DEFAULT_PNG)).toBe(true);
    mocks.getOpenWheel.mockRejectedValue(new Error('api down'));
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await bytesOf(res)).equals(DEFAULT_PNG)).toBe(true);
  });
});

describe('trang /quay-qua', () => {
  it('đang mở: thẻ theo sự kiện; canonical /quay-qua, noindex', async () => {
    const { generateMetadata } = await import('./page');
    mocks.getOpenWheel.mockResolvedValue(WHEEL);
    const meta = await generateMetadata();
    expect(meta.alternates).toEqual({ canonical: '/quay-qua' });
    expect(meta.robots).toEqual({ index: false });
    expect(JSON.stringify(meta.openGraph)).toContain('Giáng sinh');
  });
});
