import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { wheelDecor } from '@tubutree/app-core/commerce/wheel-decor';
import { wheelFacePalette, wheelLights } from '@tubutree/app-core/commerce/wheel-face';
import { FORBIDDEN_TERMS } from '@tubutree/app-core/shop-copy';
import { getOpenWheel } from './api';
import { WHEEL_SHARE_VARIANT, wheelPageMetadata, wheelShareMetadata,wheelShareText, wheelShareVersion, type OpenWheel } from './wheel-share-meta';

const NOW = Date.parse('2026-12-24T03:00:00Z');
const prize = (type: string, i: number) => ({ id: `p${i}`, label: `Giải ${i}`, type });
const wheel = (event: Partial<OpenWheel['event']> = {}, types = ['PHYSICAL_GIFT', 'POINTS', 'NONE']): OpenWheel =>
  ({
    event: {
      slug: 'giang-sinh-xanh-2026',
      title: 'Giáng sinh xanh',
      themeKey: 'christmas',
      hero: '#8c1c13',
      accent: '#1f4d35',
      startsAt: '2026-12-21T10:30:00.000Z',
      endsAt: '2026-12-31T16:59:00.000Z',
      welcomeTickets: 3,
      open: true,
      ...event,
    },
    prizes: types.map(prize),
  }) as OpenWheel;

const plain = { title: 'Quay quà', robots: { index: false }, alternates: { canonical: '/quay-qua' } };
const imageOf = async (w: OpenWheel) =>
  ((await wheelPageMetadata(async () => w)).openGraph as { images: { url: string }[] }).images[0]!;

describe('wheelPageMetadata — thẻ chia sẻ chung của /quay-qua', () => {
  it('sự kiện đang mở: tiêu đề, mô tả và ảnh theo sự kiện; noindex; canonical không mang tham số', async () => {
    const meta = await wheelPageMetadata(async () => wheel());
    const { title, description } = wheelShareText(wheel(), WHEEL_SHARE_VARIANT);
    expect(meta).toMatchObject({
      title: { absolute: title },
      description,
      robots: { index: false },
      alternates: { canonical: '/quay-qua' },
      openGraph: { title, description, siteName: 'Tubu Tree', locale: 'vi_VN' },
      twitter: { card: 'summary_large_image', title, description },
    });
    const image = await imageOf(wheel());
    expect(image).toMatchObject({ width: 1200, height: 630, type: 'image/png', alt: title });
    expect(image.url).toMatch(/^\/quay-qua\/anh-chia-se\?v=[0-9a-f]{12}$/);
    expect(meta.openGraph).not.toHaveProperty('url');
  });

  it('đổi nội dung thẻ thì đổi địa chỉ ảnh (Facebook, Zalo nhớ ảnh theo địa chỉ), không đổi thì giữ nguyên', async () => {
    const base = (await imageOf(wheel())).url;
    expect((await imageOf(wheel())).url).toBe(base);
    expect((await imageOf(wheel({ endsAt: '2027-01-03T16:59:00.000Z' }))).url).not.toBe(base);
    expect((await imageOf(wheel({}, ['PHYSICAL_GIFT', 'NONE']))).url).not.toBe(base);
  });

  it('không có sự kiện mở: thẻ mặc định của cửa hàng, vẫn noindex và canonical', async () => {
    expect(await wheelPageMetadata(async () => null)).toEqual(plain);
  });

  it('API lỗi: thẻ mặc định, trang không hỏng', async () => {
    expect(await wheelPageMetadata(async () => Promise.reject(new Error('api down')))).toEqual(plain);
  });
});

describe('wheelShareText — chữ 2 phương án', () => {
  it('phương án A và B với sự kiện Giáng sinh đang chạy', () => {
    expect(wheelShareText(wheel(), 'A')).toEqual({
      title: 'Quay quà Giáng sinh cùng Tubu Tree',
      description: '3 lượt quay miễn phí đến hết 31/12. Quà giao kèm đơn với giá 0đ.',
    });
    expect(wheelShareText(wheel(), 'B')).toEqual({
      title: 'Vòng quay Giáng sinh Tubu Tree: 3 lượt miễn phí',
      description: 'Đăng nhập để quay, đến hết 31/12. Quà giao kèm đơn với giá 0đ.',
    });
  });

  it('không dính từ cấm, không hứa miễn phí giao (kiện của gian đối tác không theo mức của sự kiện)', () => {
    for (const v of ['A', 'B'] as const) {
      const text = Object.values(wheelShareText(wheel(), v)).join(' ');
      for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(text), `${v}: ${t.use}`).toBe(false);
      expect(text).not.toMatch(/miễn phí giao/i);
    }
  });

  it('kết thúc đúng 00:00 thì ngày cuối là hôm trước theo giờ Việt Nam', () => {
    expect(wheelShareText(wheel({ endsAt: '2026-12-31T17:00:00.000Z' }), 'A').description).toContain('đến hết 31/12.');
  });

  it('chủ đề khác không bị gọi là Giáng sinh', () => {
    expect(wheelShareText(wheel({ themeKey: 'tet' }), 'A').title).toBe('Quay quà Tết cùng Tubu Tree');
    for (const themeKey of ['womens_day', 'custom', '']) {
      expect(wheelShareText(wheel({ themeKey }), 'A').title).toBe('Quay quà cùng Tubu Tree');
      expect(wheelShareText(wheel({ themeKey }), 'B').title).toBe('Vòng quay Tubu Tree: 3 lượt miễn phí');
    }
  });

  it('mã ảnh gồm cả màu, hình và cách xếp đèn: đổi cách vẽ thì địa chỉ ảnh đổi', () => {
    const drawn = (w: OpenWheel) => {
      const decor = wheelDecor(w.event.themeKey);
      const parts = [
        wheelShareText(w, WHEEL_SHARE_VARIANT),
        w.event.themeKey,
        w.prizes.map((p) => p.type),
        wheelFacePalette(w.event.themeKey),
        wheelLights(22, 156, !!decor),
        decor?.corners ?? [],
        decor?.rim ?? [],
      ];
      return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 12);
    };
    for (const themeKey of ['christmas', 'tet', 'womens_day', 'custom']) expect(wheelShareVersion(wheel({ themeKey }))).toBe(drawn(wheel({ themeKey })));
  });

  it('tiêu đề thẻ lượt trúng của 8/3 và "Khác" lấy tên sự kiện', async () => {
    for (const themeKey of ['womens_day', 'custom']) {
      const meta = await wheelShareMetadata('s', 'ckspin0000000000000001', async () => ({ prize: 'Ly tre', themeKey, eventTitle: 'Quà tặng nàng', image: null }));
      expect(meta.title).toEqual({ absolute: 'Mình vừa trúng Ly tre ở Quà tặng nàng' });
    }
  });

  it('không hứa điều sự kiện không có: lượt chào mừng, quà hiện vật', () => {
    const bare = wheel({ welcomeTickets: 0 }, ['POINTS', 'NONE']);
    expect(wheelShareText(bare, 'A').description).toBe('Quay miễn phí đến hết 31/12.');
    expect(wheelShareText(bare, 'B')).toEqual({ title: 'Vòng quay Giáng sinh Tubu Tree', description: 'Đăng nhập để quay, đến hết 31/12.' });
  });
});

describe('getOpenWheel — sự kiện đang mở', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const stubApi = (active: () => Response, view: () => Response = () => json(wheel())) => {
    const f = vi.fn(async (url: string | URL | Request) => (String(url).endsWith('/event-wheel/active') ? active() : view()));
    vi.stubGlobal('fetch', f);
    return f;
  };
  afterEach(() => vi.unstubAllGlobals());

  it('đang mở: trả sự kiện của slug đang chạy', async () => {
    const f = stubApi(() => json({ slug: 'giang-sinh-xanh-2026' }));
    expect((await getOpenWheel(NOW))?.event.slug).toBe('giang-sinh-xanh-2026');
    expect(String(f.mock.calls[1]![0])).toMatch(/\/event-wheel\/events\/giang-sinh-xanh-2026$/);
  });

  it('đã đóng: không slug, 404, open = false, hoặc quá giờ kết thúc dù API còn nhớ bản cũ', async () => {
    const f = stubApi(() => json({ slug: null }));
    expect(await getOpenWheel(NOW)).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
    const on = () => json({ slug: 'x' });
    stubApi(on, () => json({}, 404));
    expect(await getOpenWheel(NOW)).toBeNull();
    stubApi(on, () => json(wheel({ open: false })));
    expect(await getOpenWheel(NOW)).toBeNull();
    stubApi(on);
    expect(await getOpenWheel(Date.parse('2026-12-31T16:59:00.000Z'))).toBeNull();
  });

  it('API treo: bỏ cuộc sau 3 giây, tính chung cho cả hai lần gọi', async () => {
    const stop = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(stop.signal);
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_ok, fail) => init?.signal?.addEventListener('abort', () => fail(new Error('quá giờ'))))));
    const pending = getOpenWheel(NOW);
    stop.abort();
    await expect(pending).rejects.toThrow('không sẵn sàng');
    expect(timeout.mock.calls).toEqual([[3000]]);
    timeout.mockRestore();
  });

  it('API 500 hoặc mất kết nối: ném lỗi để nơi gọi về thẻ mặc định', async () => {
    stubApi(() => json({}, 500));
    await expect(getOpenWheel(NOW)).rejects.toThrow('không sẵn sàng');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(getOpenWheel(NOW)).rejects.toThrow('không sẵn sàng');
  });
});
