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
  it.each(['christmas', 'tet', 'tet-am'])('đang mở, mùa "%s": PNG 1200x630 dựng theo sự kiện, dưới 300 KB, khác ảnh mặc định', async (themeKey) => {
    const { GET } = await import('./anh-chia-se/route');
    mocks.getOpenWheel.mockResolvedValue({ ...WHEEL, event: { ...WHEEL.event, themeKey } });
    const res = await GET();
    const png = await bytesOf(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(png.length).toBeLessThan(300_000);
    expect(png.equals(DEFAULT_PNG)).toBe(false);
    expect(console.error).not.toHaveBeenCalled();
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

  it('API chớp lỗi sau khi đã dựng ảnh: vẫn trả ảnh sự kiện tới giờ kết thúc, sau đó về ảnh mặc định', async () => {
    const { GET } = await import('./anh-chia-se/route');
    vi.useFakeTimers({ now: Date.parse('2026-12-24T03:00:00Z'), toFake: ['Date'] });
    try {
      mocks.getOpenWheel.mockResolvedValue(WHEEL);
      const good = await bytesOf(await GET());
      expect(good.equals(DEFAULT_PNG)).toBe(false);
      mocks.getOpenWheel.mockRejectedValue(new Error('api down'));
      expect((await bytesOf(await GET())).equals(good)).toBe(true);
      vi.setSystemTime(Date.parse(WHEEL.event.endsAt));
      expect((await bytesOf(await GET())).equals(DEFAULT_PNG)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);

  it('nội dung thẻ đổi thì dựng ảnh mới', async () => {
    const { GET } = await import('./anh-chia-se/route');
    mocks.getOpenWheel.mockResolvedValue(WHEEL);
    const first = await bytesOf(await GET());
    mocks.getOpenWheel.mockResolvedValue({ ...WHEEL, event: { ...WHEEL.event, welcomeTickets: 5 } });
    expect((await bytesOf(await GET())).equals(first)).toBe(false);
  }, 30_000);
});

describe('trang /quay-qua', () => {
  it('đang mở: thẻ theo sự kiện; canonical /quay-qua, noindex', async () => {
    const { generateMetadata, dynamic } = await import('./page');
    // Dựng sẵn lúc build thì thẻ là thẻ mặc định, vì API chưa lên.
    expect(dynamic).toBe('force-dynamic');
    mocks.getOpenWheel.mockResolvedValue(WHEEL);
    const meta = await generateMetadata();
    expect(meta.alternates).toEqual({ canonical: '/quay-qua' });
    expect(meta.robots).toEqual({ index: false });
    expect(JSON.stringify(meta.openGraph)).toContain('Giáng sinh');
  });
});
