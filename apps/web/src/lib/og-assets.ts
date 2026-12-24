import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { OG_IMAGE } from './og';

export const OG_SIZE = { width: OG_IMAGE.width, height: OG_IMAGE.height };

// Đọc từ đĩa, không `fetch(new URL(..., import.meta.url))`: cách đó chỉ chạy được trên Edge, còn Node báo "fetch failed" và cả
// route trả 500. Route nào dùng tệp này phải khai hai tệp dưới đây ở `outputFileTracingIncludes` trong next.config.mjs.
const ASSETS = path.join(process.cwd(), 'src', 'assets');
const FONT_FILE = path.join(ASSETS, 'fonts', 'BeVietnamPro-SemiBold.ttf');
const DEFAULT_IMAGE_FILE = path.join(ASSETS, 'og-default.png');

// PNG 1x1, chỗ dựa cuối cùng khi cả ảnh mặc định cũng không đọc được: thẻ chia sẻ hỏng thì thiếu ảnh chứ trang không được 500.
const PIXEL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export const pngHeaders = (maxAgeSeconds: number) => ({
  'content-type': 'image/png',
  'cache-control': `public, max-age=${maxAgeSeconds}, s-maxage=${maxAgeSeconds}`,
});

// Font có đủ dấu tiếng Việt: font mặc định của satori chỉ có Latin cơ bản nên tên gian hàng có dấu sẽ ra ô vuông.
let fontPromise: Promise<Buffer> | null = null;
export function loadOgFont(): Promise<Buffer> {
  fontPromise ??= readFile(FONT_FILE).catch((err: unknown) => {
    fontPromise = null;
    throw err;
  });
  return fontPromise;
}

export async function defaultOgImage(): Promise<Response> {
  let bytes = PIXEL_PNG;
  try {
    bytes = await readFile(DEFAULT_IMAGE_FILE);
  } catch (err) {
    console.error('opengraph-image: không đọc được ảnh mặc định, dùng PNG nhúng sẵn', err);
  }
  return new Response(bytes, { headers: pngHeaders(60) });
}
