import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { isPrivateAddress, safeLookup } from '../image-resize';
import type { ProbeOutcome } from './catalog-hygiene.rules';

export const PROBE_TIMEOUT_MS = 6_000;
export const PROBE_TOTAL_MS = 10_000;
export const PROBE_MAX_REDIRECTS = 3;
export const PROBE_RETRY_DELAY_MS = 1_500;

/** Chỉ đọc dòng trạng thái và đầu trả lời; thân không bao giờ được đọc. */
export interface ProbeResponse {
  status: number;
  contentType: string;
  location: string | null;
}

export type ProbeFetch = (url: URL, method: 'HEAD' | 'GET') => Promise<ProbeResponse>;

/** Lỗi mạng (DNS, kết nối, hết giờ), khác với máy chủ ảnh đã trả lời. `blocked` = DNS trỏ vào địa chỉ nội bộ, không thử lại. */
export class ProbeNetworkError extends Error {
  constructor(
    readonly code: 'timeout' | 'network' | 'blocked',
    message = code,
  ) {
    super(message);
  }
}

const IMAGE_TYPE_RE = /^(image\/[a-z0-9.+-]+|application\/octet-stream|binary\/octet-stream)(;|$)/i;

/**
 * Tải thử thật bằng https: HEAD (hoặc GET chỉ xin byte đầu, `Range: bytes=0-0`), kết nối qua `safeLookup` nên DNS trỏ vào mạng trong bị chặn
 * ngay ở bước phân giải. Đọc xong đầu trả lời là huỷ kết nối, không tải thân ảnh.
 */
export const httpsProbeFetch: ProbeFetch = (url, method) =>
  new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method,
        headers: { Accept: 'image/*', 'User-Agent': 'TubuTree-CatalogHygiene/1', ...(method === 'GET' ? { Range: 'bytes=0-0' } : {}) },
        timeout: PROBE_TIMEOUT_MS,
        signal: AbortSignal.timeout(PROBE_TOTAL_MS),
        lookup: safeLookup,
      },
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          contentType: String(res.headers['content-type'] ?? ''),
          location: typeof res.headers.location === 'string' ? res.headers.location : null,
        });
        res.destroy();
      },
    );
    req.on('timeout', () => req.destroy(new ProbeNetworkError('timeout')));
    req.on('error', (err) => {
      if (err instanceof ProbeNetworkError) return reject(err);
      const name = (err as { name?: string }).name;
      if (err.message.includes('blocked address')) return reject(new ProbeNetworkError('blocked'));
      if (name === 'AbortError' || name === 'TimeoutError') return reject(new ProbeNetworkError('timeout'));
      reject(new ProbeNetworkError('network'));
    });
    req.end();
  });

type Attempt = ProbeOutcome & { transient?: boolean };

/** Nơi chuyển hướng phải vẫn là https công khai; IP nội bộ viết thẳng trong link bị chặn ở đây vì `safeLookup` không chạy với địa chỉ IP. */
export function safeProbeTarget(raw: string, base?: URL): URL | null {
  let next: URL;
  try {
    next = new URL(raw, base);
  } catch {
    return null;
  }
  if (next.protocol !== 'https:' || next.username || next.password) return null;
  const host = next.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0 && isPrivateAddress(host)) return null;
  next.hash = '';
  return next;
}

async function attempt(start: URL, fetch: ProbeFetch): Promise<Attempt> {
  let url = start;
  for (let hop = 0; hop <= PROBE_MAX_REDIRECTS; hop++) {
    let res: ProbeResponse;
    try {
      res = await fetch(url, 'HEAD');
      // Vài CDN không nhận HEAD (405/501) hoặc chặn HEAD (403): hỏi lại bằng GET chỉ xin byte đầu.
      if (res.status === 405 || res.status === 501 || res.status === 403) res = await fetch(url, 'GET');
    } catch (err) {
      if (err instanceof ProbeNetworkError && err.code === 'blocked') return { ok: false, reason: 'link ảnh trỏ vào địa chỉ nội bộ' };
      const timeout = err instanceof ProbeNetworkError && err.code === 'timeout';
      return { ok: false, reason: timeout ? 'máy chủ ảnh không trả lời kịp' : 'không kết nối được máy chủ ảnh', transient: true };
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      const next = safeProbeTarget(res.location, url);
      if (!next) return { ok: false, reason: 'ảnh chuyển hướng sang link không an toàn' };
      url = next;
      continue;
    }
    if (res.status === 200 || res.status === 206) {
      return IMAGE_TYPE_RE.test(res.contentType.trim()) ? { ok: true } : { ok: false, reason: 'link không trả về ảnh' };
    }
    if (res.status === 429 || res.status >= 500 || res.status === 0) return { ok: false, reason: `máy chủ ảnh lỗi (HTTP ${res.status})`, transient: true };
    return { ok: false, reason: res.status === 404 || res.status === 410 ? `ảnh không còn (HTTP ${res.status})` : `không mở được ảnh (HTTP ${res.status})` };
  }
  return { ok: false, reason: 'ảnh chuyển hướng quá nhiều lần' };
}

/**
 * Kết luận một link ảnh. Lỗi tạm (hết giờ, lỗi mạng, 5xx, 429) được thử lại một lần sau `retryDelayMs`; vẫn lỗi thì coi là hỏng, lượt quét sau
 * tự gỡ nếu máy chủ ảnh trở lại.
 */
export async function probeImage(url: string, opts: { fetch?: ProbeFetch; retryDelayMs?: number } = {}): Promise<ProbeOutcome> {
  const fetch = opts.fetch ?? httpsProbeFetch;
  const start = safeProbeTarget(url);
  if (!start) return { ok: false, reason: 'link ảnh sai dạng' };
  const first = await attempt(start, fetch);
  if (first.ok) return { ok: true };
  if (!first.transient) return { ok: false, reason: first.reason };
  await new Promise((r) => setTimeout(r, opts.retryDelayMs ?? PROBE_RETRY_DELAY_MS));
  const second = await attempt(start, fetch);
  return second.ok ? { ok: true } : { ok: false, reason: second.reason };
}

/** Chạy `fn` trên từng phần tử với tối đa `limit` việc cùng lúc; giữ thứ tự kết quả. */
export async function mapWithLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(0, Math.min(limit, items.length)) }, worker));
  return out;
}
