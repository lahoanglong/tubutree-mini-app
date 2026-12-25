// @vitest-environment node
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dựng ảnh thật bằng satori và font thật (không giả ImageResponse): khối thiếu `display:flex` chỉ lộ khi dựng thật.
const mocks = vi.hoisted(() => ({ load: vi.fn(), fetchImage: vi.fn() }));
vi.mock('./load', () => ({ loadSharedCart: mocks.load }));
vi.mock('@/lib/og-image-fetch', () => ({ fetchOgImage: mocks.fetchImage }));

import Image from './opengraph-image';

function solidPng(rgb: [number, number, number]): string {
  const size = 64;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: size }, () => Buffer.from(rgb)))]);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

const COLORS: [number, number, number][] = [[178, 201, 171], [214, 188, 150], [120, 150, 130], [230, 214, 190]];
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ variationId: `v${i}`, thumbnail: `https://img/${i}.jpg`, available: i === 0 ? 0 : 1 }));
const open = (n: number) => mocks.load.mockResolvedValue({ state: 'open', share: { code: 'X', items: items(n) } });
const call = async () => {
  const res = await Image({ params: Promise.resolve({ code: 'GKW7M2QXRD' }) });
  return { res, png: Buffer.from(await res.arrayBuffer()) };
};
const width = (png: Buffer) => png.readUInt32BE(16);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.load.mockReset();
  mocks.fetchImage.mockReset().mockImplementation(async (src: string) => solidPng(COLORS[Number(/(\d+)\.jpg/.exec(src)![1]) % COLORS.length]!));
});

describe('ảnh xem trước link giỏ', () => {
  it('dựng thẻ 1200x630, tối đa bốn ảnh, món còn hàng trước món hết', async () => {
    open(7);
    const { res, png } = await call();
    expect(res.status).toBe(200);
    expect([width(png), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(console.error).not.toHaveBeenCalled();
    expect(mocks.fetchImage.mock.calls.map((c) => c[0])).toEqual(['https://img/1.jpg', 'https://img/2.jpg', 'https://img/3.jpg', 'https://img/4.jpg']);
    if (process.env.OG_OUT_DIR) {
      mkdirSync(process.env.OG_OUT_DIR, { recursive: true });
      writeFileSync(`${process.env.OG_OUT_DIR}/og-gio.png`, png);
    }
  });

  it('ảnh Pancake, hai khu và Cloudinary đều vào thẻ qua bản đổi cỡ của API (bộ lọc host thật)', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://api.tubutree.com/api');
    const real = await vi.importActual<typeof import('@/lib/og-image-fetch')>('@/lib/og-image-fetch');
    const got: (string | null)[] = [];
    mocks.fetchImage.mockImplementation(async (src: string) => {
      got.push(await real.fetchOgImage(src));
      return got.at(-1);
    });
    const png = Buffer.from(solidPng(COLORS[0]!).split(',')[1]!, 'base64');
    const fetched = vi.fn(async (_url: string) => new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png' } }));
    vi.stubGlobal('fetch', fetched);
    const sources = ['https://content.pancake.vn/a.jpg', 'https://erp.chodeli.com/b.jpg', 'https://cdn.lavieestbelle.vn/c.webp', 'https://res.cloudinary.com/d.jpg'];
    mocks.load.mockResolvedValue({ state: 'open', share: { code: 'X', items: sources.map((thumbnail, i) => ({ variationId: `v${i}`, thumbnail, available: 1 })) } });
    try {
      const { res } = await call();
      expect(res.status).toBe(200);
      expect(got.map((g) => g !== null)).toEqual([true, true, true, true]);
      expect(fetched.mock.calls.map((c) => c[0])).toEqual(sources.map((s) => `https://api.tubutree.com/api/img?w=480&u=${encodeURIComponent(s)}`));
      expect(console.error).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    ['link hết hạn', () => mocks.load.mockResolvedValue({ state: 'gone' })],
    ['cờ tắt', () => mocks.load.mockResolvedValue({ state: 'off' })],
    ['API lỗi', () => mocks.load.mockRejectedValue(new Error('x'))],
    ['không tải được ảnh món nào', () => { open(2); mocks.fetchImage.mockResolvedValue(null); }],
  ])('%s: ảnh mặc định, mã 200', async (_n, arrange) => {
    arrange();
    const { res, png } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(width(png)).toBeGreaterThan(600);
  });
});
