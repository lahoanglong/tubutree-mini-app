/**
 * Read-only client for Chodeli's public storefront-menu and B2C catalog. It sends GET only: there is no way to write to Chodeli from here.
 * The fetch implementation is injected so a spec can prove the method and URL without the network.
 */
export type ChodeliFetch = (url: string, init: { method: 'GET'; headers: Record<string, string>; signal: AbortSignal; redirect: 'error' }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ChodeliClientError extends Error {
  constructor(
    readonly kind: 'not_configured' | 'bad_branch' | 'http' | 'timeout' | 'network' | 'bad_json',
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ChodeliClientError';
  }
}

const BRANCH = /^[A-Za-z0-9_-]{1,16}$/;
const DEFAULT_TIMEOUT_MS = 15_000;

export class ChodeliMenuClient {
  constructor(
    private readonly baseUrl: string | undefined,
    private readonly fetchImpl: ChodeliFetch = (url, init) => fetch(url, init) as ReturnType<ChodeliFetch>,
    private readonly timeoutMs = DEFAULT_TIMEOUT_MS,
  ) {}

  /** The raw feed body. Shape is judged by planChodeliSync (a broken answer throws there, it never reads as an empty menu). */
  async fetchMenu(branchCode: string): Promise<unknown> {
    return this.getJson('/api/public/storefront-menu', branchCode);
  }

  /** Danh mục B2C đã duyệt trên ERP (ảnh thương mại, mô tả, `catalogType`, `isIllustrativeImage`); bộ đồng bộ Mua hộ chỉ lấy dòng `MUA_HO`. */
  async fetchB2cCatalog(branchCode: string): Promise<unknown> {
    return this.getJson('/api/public/b2c-catalog', branchCode);
  }

  private async getJson(
    path: '/api/public/storefront-menu' | '/api/public/b2c-catalog',
    branchCode: string,
  ): Promise<unknown> {
    const base = (this.baseUrl ?? '').trim().replace(/\/+$/, '');
    if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base))
      throw new ChodeliClientError(
        'not_configured',
        'CHODELI_BASE_URL chưa đặt, hoặc không phải https (http chỉ cho localhost)',
      );
    if (!BRANCH.test(branchCode))
      throw new ChodeliClientError('bad_branch', 'mã chi nhánh không hợp lệ');
    const url = `${base}${path}?branch=${encodeURIComponent(branchCode)}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' }, signal: ctl.signal, redirect: 'error' });
      if (!res.ok) throw new ChodeliClientError('http', `Chodeli trả HTTP ${res.status}`, res.status);
      try {
        return await res.json();
      } catch {
        throw new ChodeliClientError('bad_json', 'Chodeli trả nội dung không phải JSON');
      }
    } catch (err) {
      if (err instanceof ChodeliClientError) throw err;
      if (ctl.signal.aborted) throw new ChodeliClientError('timeout', `Chodeli không trả lời trong ${this.timeoutMs} ms`);
      throw new ChodeliClientError('network', 'không gọi được Chodeli');
    } finally {
      clearTimeout(timer);
    }
  }
}
