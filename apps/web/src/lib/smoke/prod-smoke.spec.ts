import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MIN_PAGE_TEXT,
  MIN_SITEMAP_LOCS,
  get,
  isCancelledPrefetch,
  recheckAborted,
  judgeConfig,
  judgePage,
  installWriteBlock,
  judgeSitemap,
  openBrowser,
  parseArgs,
  parseSitemapLocs,
  pathOf,
  pickPdpPath,
  probeZmp,
  runSmoke,
  summaryLines,
  type FetchResult,
  type PageAudit,
  type SmokeBrowser,
  type SmokeOptions,
} from '../../../../../scripts/smoke/prod-smoke.mjs';

const SITE = 'https://tubutree.com';
const cleanAudit = (over: Partial<PageAudit> = {}): PageAudit => {
  const audit: PageAudit = {
    url: `${SITE}/`,
    status: 200,
    console: [],
    pageErrors: [],
    failed: [],
    bad: [],
    scrollWidth: 360,
    clientWidth: 360,
    emailForm: true,
    finalPath: '',
    textLength: 500,
    controls: 12,
    ...over,
  };
  return { ...audit, finalPath: over.finalPath ?? pathOf(audit.url) };
};
const sitemapXml = (locs: string[]) => `<?xml version="1.0"?><urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;
const manyLocs = [SITE, `${SITE}/san-pham/a-1`, ...Array.from({ length: MIN_SITEMAP_LOCS }, (_, i) => `${SITE}/chinh-sach/p${i}`)];

describe('prod-smoke: đối số', () => {
  it('mặc định là web PROD, API PROD, hai khổ 360 và 375, không --expect', () => {
    expect(parseArgs([])).toEqual({ web: 'https://tubutree.com', api: 'https://api.tubutree.com', widths: [360, 375], expect: {} });
  });
  it('web khác thì API mặc định cùng host với web; bỏ dấu / cuối', () => {
    const o = parseArgs(['--web', 'http://127.0.0.1:3112/']);
    expect(o.web).toBe('http://127.0.0.1:3112');
    expect(o.api).toBe('http://127.0.0.1:3112');
  });
  it('--expect đọc boolean và chữ; khoá lạ, thiếu giá trị, --widths hỏng, đối số lạ đều báo lỗi', () => {
    expect(parseArgs(['--expect', 'emailLoginConfigured=false', '--expect', 'seasonalTheme=none']).expect).toEqual({ emailLoginConfigured: false, seasonalTheme: 'none' });
    expect(() => parseArgs(['--expect', 'chat.enabled=true'])).toThrow(/--expect/);
    expect(() => parseArgs(['--expect', 'seasonalTheme'])).toThrow(/--expect/);
    expect(() => parseArgs(['--widths', '360,abc'])).toThrow(/--widths/);
    expect(() => parseArgs(['--widths', '100'])).toThrow(/--widths/);
    expect(() => parseArgs(['--post'])).toThrow(/đối số không biết/);
    expect(() => parseArgs(['--web', 'tubutree.com'])).toThrow(/--web/);
  });
});

describe('prod-smoke: sitemap', () => {
  it('đọc <loc>, giải thực thể &amp; và chọn trang sản phẩm đầu tiên (bỏ ?category, bỏ /san-pham gốc)', () => {
    const locs = parseSitemapLocs(sitemapXml([`${SITE}/san-pham?category=a&amp;x=1`, `${SITE}/san-pham`, `${SITE}/san-pham/gel-1`, `${SITE}/san-pham/gel-2`]));
    expect(locs[0]).toBe(`${SITE}/san-pham?category=a&x=1`);
    expect(pickPdpPath(locs)).toBe('/san-pham/gel-1');
    expect(pickPdpPath(['not a url', `${SITE}/brand/x`])).toBeNull();
  });
  it('đạt khi đủ địa chỉ, cùng gốc, có trang chủ và sản phẩm', () => {
    const r = judgeSitemap({ status: 200, text: sitemapXml(manyLocs) }, SITE);
    expect(r.ok).toBe(true);
    expect(r.pdp).toBe('/san-pham/a-1');
  });
  it.each([
    ['HTTP 500', { status: 500, text: '' }, /HTTP 500/],
    ['không phải sitemap', { status: 200, text: '<html></html>' }, /urlset/],
    ['quá ít địa chỉ', { status: 200, text: sitemapXml([SITE, `${SITE}/san-pham/a`]) }, /chỉ 2 địa chỉ/],
    ['lệch gốc', { status: 200, text: sitemapXml([...manyLocs, 'https://app.tubutree.com/x']) }, /lệch gốc/],
    ['thiếu trang chủ', { status: 200, text: sitemapXml(manyLocs.filter((l) => l !== SITE)) }, /thiếu trang chủ/],
    ['thiếu sản phẩm', { status: 200, text: sitemapXml(manyLocs.filter((l) => !l.includes('/san-pham/'))) }, /không có trang sản phẩm/],
  ])('đỏ: %s', (_name, res, why) => {
    const r = judgeSitemap(res, SITE);
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(why);
  });
});

describe('prod-smoke: cấu hình công khai', () => {
  const cfg = (over: Record<string, unknown> = {}) => ({ status: 200, text: JSON.stringify({ emailLoginConfigured: true, seasonalTheme: 'christmas', webGuestCheckoutEnabled: true, ...over }) });
  it('đạt: emailLoginConfigured boolean, seasonalTheme hợp lệ; in cả cờ khách vãng lai để so đầu/cuối', () => {
    const r = judgeConfig(cfg());
    expect(r.ok).toBe(true);
    expect(r.detail).toContain('webGuestCheckoutEnabled=true');
  });
  it('mặc định đòi emailLoginConfigured=true; --expect đổi được', () => {
    expect(judgeConfig(cfg({ emailLoginConfigured: false })).ok).toBe(false);
    expect(judgeConfig(cfg({ emailLoginConfigured: false }), { emailLoginConfigured: false }).ok).toBe(true);
  });
  it('--expect so cờ khác; cờ đổi so với lúc đầu thì đỏ', () => {
    expect(judgeConfig(cfg(), { webGuestCheckoutEnabled: true }).ok).toBe(true);
    expect(judgeConfig(cfg({ webGuestCheckoutEnabled: false }), { webGuestCheckoutEnabled: true }).ok).toBe(false);
  });
  it.each([
    ['HTTP 502', { status: 502, text: '' }],
    ['không phải JSON', { status: 200, text: 'nope' }],
    ['mảng', { status: 200, text: '[]' }],
    ['seasonalTheme lạ', cfg({ seasonalTheme: 'halloween' })],
    ['emailLoginConfigured không boolean', cfg({ emailLoginConfigured: 'yes' })],
  ])('đỏ: %s', (_name, res) => {
    expect(judgeConfig(res).ok).toBe(false);
  });
});

describe('prod-smoke: phán một lượt mở trang', () => {
  it('sạch thì đạt', () => {
    expect(judgePage(cleanAudit(), { needEmailForm: true })).toEqual({ ok: true, problems: [] });
  });
  it('mỗi loại lỗi đều làm đỏ và nêu đúng chỗ', () => {
    const r = judgePage(cleanAudit({ status: 500, console: ['boom'], pageErrors: ['x is not defined'], failed: ['GET https://x/y.js net::ERR_FAILED'], bad: ['404 GET https://x/a.png'], scrollWidth: 420, emailForm: false }), {
      needEmailForm: true,
    });
    expect(r.ok).toBe(false);
    const all = r.problems.join(' | ');
    for (const want of ['HTTP 500', '1 lỗi console', '1 lỗi script', '2 request hỏng', 'cuộn ngang: rộng 420px', 'ô Email']) expect(all).toContain(want);
  });
  it('trang bị chuyển hướng sang trang khác, hay chỉ còn khung trống, đều đỏ dù HTTP 200 và không lỗi console', () => {
    const moved = judgePage(cleanAudit({ url: `${SITE}/vuon-xanh`, finalPath: '/dang-nhap' }));
    expect(moved.ok).toBe(false);
    expect(moved.problems.join(' | ')).toContain('chuyển hướng: mở /vuon-xanh nhưng dừng ở /dang-nhap');
    expect(judgePage(cleanAudit({ url: `${SITE}/vuon-xanh/`, finalPath: '/vuon-xanh' })).ok).toBe(true);
    for (const empty of [{ textLength: MIN_PAGE_TEXT - 1 }, { controls: 0 }]) {
      const r = judgePage(cleanAudit(empty));
      expect(r.ok).toBe(false);
      expect(r.problems.join(' | ')).toContain('trang gần như trống');
    }
  });
  it('ô Email chỉ đòi khi needEmailForm', () => {
    expect(judgePage(cleanAudit({ emailForm: false })).ok).toBe(true);
    expect(judgePage(cleanAudit({ emailForm: false }), { needEmailForm: true }).ok).toBe(false);
  });
  it('chỉ miễn yêu cầu nạp trước ?_rsc= bị huỷ, không miễn ERR_ABORTED khác', () => {
    expect(isCancelledPrefetch('https://tubutree.com/don?_rsc=abc', 'net::ERR_ABORTED')).toBe(true);
    expect(isCancelledPrefetch('https://tubutree.com/a.png', 'net::ERR_ABORTED')).toBe(false);
    expect(isCancelledPrefetch('https://tubutree.com/don?_rsc=abc', 'net::ERR_CONNECTION_RESET')).toBe(false);
  });
  it('miễn chunk /_next/static/ nạp trước bị huỷ (đỏ giả ở W70-03, W73-01, W74-01), chỉ khi ERR_ABORTED và đúng đường dẫn', () => {
    for (const chunk of [
      'https://tubutree.com/_next/static/chunks/4375-76b0dee415aed518.js',
      'https://tubutree.com/_next/static/chunks/app/channels/page-28950e1900a0c3dd.js',
      'https://tubutree.com/_next/static/chunks/app/chinh-sach/%5Bloai%5D/page-c93f53ca314b5ef5.js',
    ]) {
      expect(isCancelledPrefetch(chunk, 'net::ERR_ABORTED')).toBe(true);
      expect(isCancelledPrefetch(chunk, 'net::ERR_CONNECTION_RESET')).toBe(false);
      expect(isCancelledPrefetch(chunk, 'net::ERR_FAILED')).toBe(false);
    }
    expect(isCancelledPrefetch('https://api.tubutree.com/api/flash-sales/active', 'net::ERR_ABORTED')).toBe(false);
    expect(isCancelledPrefetch('https://tubutree.com/api/img?u=/_next/static/x.js', 'net::ERR_ABORTED')).toBe(false);
    expect(isCancelledPrefetch('https://tubutree.com/static/_next/static/x.js', 'net::ERR_ABORTED')).toBe(false);
    expect(isCancelledPrefetch('không phải URL /_next/static/x.js', 'net::ERR_ABORTED')).toBe(false);
  });
});

describe('prod-smoke: zmp CLI', () => {
  it('chỉ chạy `zmp --version`, đọc số bản, không bao giờ làm đỏ', () => {
    const calls: string[][] = [];
    const out = probeZmp((cmd, args) => {
      calls.push([cmd, ...args]);
      return { status: 0, stdout: '  ___\n Version: 4.0.7\n' };
    });
    expect(calls).toEqual([['zmp', '--version']]);
    expect(out).toContain('zmp CLI 4.0.7');
    expect(out).toContain('không có lệnh chỉ đọc');
  });
  it('không có CLI thì báo bỏ qua', () => {
    expect(probeZmp(() => ({ error: new Error('ENOENT'), status: null }))).toContain('bỏ qua');
  });
});

describe('prod-smoke: runSmoke với bản giả', () => {
  const opts = (over: Partial<SmokeOptions> = {}): SmokeOptions => ({ ...parseArgs([]), ...over });
  const okFetch = async (url: string) =>
    url.endsWith('/api/config/public')
      ? { status: 200, bytes: 0, text: JSON.stringify({ emailLoginConfigured: true, seasonalTheme: 'none', webGuestCheckoutEnabled: true }) }
      : { status: 200, bytes: 0, text: sitemapXml(manyLocs) };
  const fakeBrowser = (audit: (width: number, url: string) => PageAudit, blocked: string[] = []): ((w: number[]) => Promise<SmokeBrowser>) => {
    return async () => ({ audit: async (w, u) => audit(w, u), blockedCount: () => blocked.length, blockedList: () => blocked, close: async () => undefined });
  };

  it('mọi thứ sạch: 5 trang x 2 khổ đều đạt, cuối cùng đúng 6 dòng tóm tắt, không mục đỏ', async () => {
    const urls: string[] = [];
    const out = await runSmoke(opts(), {
      fetchGet: okFetch,
      openBrowser: fakeBrowser((_w, u) => {
        urls.push(u);
        return cleanAudit({ url: u });
      }),
      probeZmp: () => 'zmp CLI 4.0.7; bỏ qua',
    });
    expect(out.results.filter((r) => r.ok === false)).toEqual([]);
    expect(out.facts.pages).toMatchObject({ total: 10, ok: 10, paths: 5, blocked: 0 });
    expect(new Set(urls)).toEqual(new Set([`${SITE}/`, `${SITE}/dang-nhap`, `${SITE}/quet-ma`, `${SITE}/vuon-xanh`, `${SITE}/san-pham/a-1`]));
    const lines = summaryLines(opts(), out, '2026-11-29T00:00:00.000Z');
    expect(lines).toHaveLength(6);
    expect(lines[5]).toMatch(/ĐẠT.*thoát 0/);
  });

  it('chỉ gọi mạng ngoài trình duyệt tới đúng hai địa chỉ; web khác dùng API cùng host', async () => {
    const seen: string[] = [];
    await runSmoke(opts({ ...parseArgs(['--web', 'http://127.0.0.1:3112']) }), {
      fetchGet: async (u) => {
        seen.push(u);
        const r = await okFetch(u);
        return { ...r, text: r.text.replaceAll(SITE, 'http://127.0.0.1:3112') };
      },
      openBrowser: fakeBrowser(() => cleanAudit()),
      probeZmp: () => 'x',
    });
    expect(seen).toEqual(['http://127.0.0.1:3112/api/config/public', 'http://127.0.0.1:3112/sitemap.xml']);
  });

  it('một trang có lỗi console: mục đó đỏ, tóm tắt báo KHÔNG ĐẠT thoát 1 và đếm lỗi', async () => {
    const out = await runSmoke(opts(), {
      fetchGet: okFetch,
      openBrowser: fakeBrowser((w, u) => cleanAudit({ url: u, console: u.endsWith('/quet-ma') && w === 375 ? ['TypeError: x'] : [] })),
      probeZmp: () => 'x',
    });
    expect(out.results.filter((r) => r.ok === false).map((r) => r.name)).toEqual(['Quét mã /quet-ma @375px']);
    const lines = summaryLines(opts(), out, 'now');
    expect(lines[1]).toContain('9/10');
    expect(lines[1]).toContain('lỗi console 1');
    expect(lines[5]).toMatch(/KHÔNG ĐẠT, 1 mục đỏ, thoát 1/);
  });

  it('trình duyệt không mở được là đỏ chứ không bỏ qua im lặng', async () => {
    const out = await runSmoke(opts(), {
      fetchGet: okFetch,
      openBrowser: async () => {
        throw new Error("browserType.launch: Executable doesn't exist");
      },
      probeZmp: () => 'x',
    });
    expect(out.results.some((r) => r.name === 'Trình duyệt' && r.ok === false)).toBe(true);
    expect(summaryLines(opts(), out, 'now')).toHaveLength(6);
  });

  it('sitemap hỏng: đỏ cả sitemap lẫn trang sản phẩm, và vẫn mở bốn trang còn lại', async () => {
    const out = await runSmoke(opts(), {
      fetchGet: async (u) => (u.endsWith('/sitemap.xml') ? { status: 500, bytes: 0, text: '' } : okFetch(u)),
      openBrowser: fakeBrowser(() => cleanAudit()),
      probeZmp: () => 'x',
    });
    expect(out.results.filter((r) => r.ok === false).map((r) => r.name)).toEqual(['GET /sitemap.xml', 'Trang sản phẩm']);
    expect(out.facts.pages.paths).toBe(4);
  });

  it('ghi bị chặn được đếm và nêu trong kết quả, nhưng không làm đỏ', async () => {
    const out = await runSmoke(opts(), {
      fetchGet: okFetch,
      openBrowser: fakeBrowser(() => cleanAudit(), ['POST https://api.tubutree.com/api/analytics/events']),
      probeZmp: () => 'x',
    });
    expect(out.facts.pages.blocked).toBe(1);
    expect(out.results.some((r) => r.ok === false)).toBe(false);
    expect(out.results.find((r) => r.name.startsWith('Ghi bị chặn'))?.detail).toContain('POST');
  });

  it('chunk /_next/static/ bị huỷ: tải lại một lần mỗi địa chỉ; 200 thì trang đạt, 404 hay quá giờ thì trang đỏ', async () => {
    const chunk = `${SITE}/_next/static/chunks/app/channels/page-28950e1900a0c3dd.js`;
    const gone = `${SITE}/_next/static/chunks/4375-76b0dee415aed518.js`;
    const hung = `${SITE}/_next/static/css/27e782d218c214cb.css`;
    const refetched: string[] = [];
    const out = await runSmoke(opts(), {
      fetchGet: async (u, accept) => {
        if (!u.includes('/_next/static/')) return okFetch(u);
        refetched.push(`${accept} ${u}`);
        if (u === gone) return { status: 404, bytes: 0, text: '' };
        if (u === hung) throw new Error('The operation was aborted due to timeout');
        return { status: 200, bytes: 10, text: 'x' };
      },
      openBrowser: fakeBrowser((w, u) =>
        cleanAudit({ url: u, abortedStatic: u === `${SITE}/` ? [chunk, chunk] : u.endsWith('/vuon-xanh') && w === 375 ? [chunk, gone, hung] : [] }),
      ),
      probeZmp: () => 'x',
    });
    expect(refetched.sort()).toEqual([chunk, gone, hung].map((u) => `*/* ${u}`).sort());
    const red = out.results.filter((r) => r.ok === false);
    expect(red.map((r) => r.name)).toEqual(['Vườn Xanh /vuon-xanh @375px']);
    expect(red[0]!.detail).toBe(
      `2 request hỏng: GET ${gone} net::ERR_ABORTED, tải lại: HTTP 404 | GET ${hung} net::ERR_ABORTED, tải lại: The operation was aborted due to timeout`,
    );
    expect(out.facts.pages).toMatchObject({ total: 10, ok: 9, failed: 2 });
  });
});

describe('prod-smoke: ảnh bị huỷ', () => {
  const img = (n: string) => `https://api.tubutree.com/api/img?w=320&u=${n}`;
  const run = async (reply: Partial<FetchResult> | Error, asked: string[] = []) => {
    const out = await runSmoke(parseArgs(['--widths', '360']), {
      fetchGet: async (u) => {
        if (u.endsWith('/api/config/public')) return { status: 200, bytes: 9, text: JSON.stringify({ emailLoginConfigured: true, seasonalTheme: 'none' }) };
        if (u.endsWith('/sitemap.xml')) return { status: 200, bytes: 9, text: sitemapXml(manyLocs) };
        asked.push(u);
        if (reply instanceof Error) throw reply;
        return { status: 200, bytes: 10, type: 'image/webp', text: '', ...reply };
      },
      openBrowser: async () => ({
        audit: async (_w, u) => cleanAudit({ url: u, abortedImages: u === `${SITE}/` ? [img('a'), img('a'), img('b')] : [] }),
        blockedCount: () => 0,
        blockedList: () => [],
        close: async () => undefined,
      }),
      probeZmp: () => 'x',
    });
    return out.results.find((r) => r.name.startsWith('Trang chủ'))!;
  };

  it('tải lại ra ảnh thật thì trang đạt, và dòng kết quả nói rõ mấy ảnh đã tải lại', async () => {
    const asked: string[] = [];
    const home = await run({}, asked);
    expect(home.ok).toBe(true);
    expect(home.detail).toContain('2 ảnh bị huỷ, tải lại được');
    expect(asked).toEqual([img('a'), img('b')]);
  });

  it.each<[string, Partial<FetchResult> | Error]>([
    ['HTTP 502', { status: 502 }],
    ['không phải ảnh (text/html)', { type: 'text/html' }],
    ['ảnh rỗng', { bytes: 0 }],
    ['quá giờ', new Error('quá giờ')],
  ])('tải lại hỏng (%s) thì trang đỏ', async (why, reply) => {
    const home = await run(reply);
    expect(home.ok).toBe(false);
    expect(home.detail).toContain(`2 request hỏng: GET ${img('a')} net::ERR_ABORTED, tải lại: ${why}`);
  });
});

describe('prod-smoke: chặn ghi ngay trong trang (không phụ thuộc route của trình duyệt)', () => {
  const setup = () => {
    const sent: string[] = [];
    const reported: string[] = [];
    class Xhr {
      method = '';
      url = '';
      open(method: string, url: string) {
        this.method = method;
        this.url = url;
      }
      send() {
        sent.push(`XHR ${this.method} ${this.url}`);
      }
    }
    const win = {
      fetch: async (input: unknown, init?: { method?: string }) => {
        const url = typeof input === 'string' ? input : (input as { url: string }).url;
        sent.push(`fetch ${init?.method ?? (input as { method?: string }).method ?? 'GET'} ${url}`);
        return { ok: true };
      },
      XMLHttpRequest: Xhr,
      navigator: { sendBeacon: (url: string) => (sent.push(`beacon ${url}`), true) },
    };
    installWriteBlock(win, (method: string, url: string) => reported.push(`${method} ${url}`));
    return { win, sent, reported };
  };

  it('fetch POST/PUT/DELETE/PATCH (kể cả keepalive và Request) không tới mạng và được báo; GET/HEAD đi qua', async () => {
    const { win, sent, reported } = setup();
    await win.fetch('/a', { method: 'POST', keepalive: true } as never).catch(() => undefined);
    await win.fetch('/b', { method: 'put' } as never).catch(() => undefined);
    await win.fetch({ url: '/c', method: 'DELETE' } as never).catch(() => undefined);
    await win.fetch('/d', { method: 'PATCH' } as never).catch(() => undefined);
    await win.fetch('/e');
    await win.fetch('/f', { method: 'HEAD' } as never);
    expect(sent).toEqual(['fetch GET /e', 'fetch HEAD /f']);
    expect(reported).toEqual(['POST /a', 'PUT /b', 'DELETE /c', 'PATCH /d']);
  });

  it('XMLHttpRequest ghi không gửi đi; đọc vẫn gửi', () => {
    const { win, sent, reported } = setup();
    const w = new win.XMLHttpRequest();
    w.open('POST', '/x');
    w.send();
    const r = new win.XMLHttpRequest();
    r.open('GET', '/y');
    r.send();
    expect(sent).toEqual(['XHR GET /y']);
    expect(reported).toEqual(['POST /x']);
  });

  it('gọi sendBeacon qua Navigator.prototype cũng bị chặn', () => {
    const sent: string[] = [];
    const reported: string[] = [];
    const proto = { sendBeacon: (url: string) => (sent.push(`beacon ${url}`), true) };
    const win = { navigator: Object.create(proto), Navigator: { prototype: proto } };
    installWriteBlock(win, (m: string, u: string) => reported.push(`${m} ${u}`));
    expect(proto.sendBeacon('/via-proto')).toBe(true);
    expect(sent).toEqual([]);
    expect(reported).toEqual(['POST /via-proto']);
  });

  it('iframe sinh ra trong trang (cửa sổ con) cũng bị bọc: fetch ghi trong khung con không tới mạng', async () => {
    const sent: string[] = [];
    const reported: string[] = [];
    const child = { fetch: async (url: string, init?: { method?: string }) => (sent.push(`child ${init?.method ?? 'GET'} ${url}`), { ok: true }) };
    class Frame {
      get contentWindow() {
        return child;
      }
    }
    const win = { HTMLIFrameElement: Frame };
    installWriteBlock(win, (m: string, u: string) => reported.push(`${m} ${u}`));
    const w = new Frame().contentWindow as typeof child;
    await w.fetch('/p', { method: 'POST' }).catch(() => undefined);
    await w.fetch('/g');
    expect(sent).toEqual(['child GET /g']);
    expect(reported).toEqual(['POST /p']);
  });

  it('sendBeacon không gửi gì, trả true như thật và được báo', () => {
    const { win, sent, reported } = setup();
    expect(win.navigator.sendBeacon('/beacon')).toBe(true);
    expect(sent).toEqual([]);
    expect(reported).toEqual(['POST /beacon']);
  });
});

describe('prod-smoke: trình duyệt thật chặn ghi (máy chủ cục bộ, không chạm PROD)', () => {
  let server: Server;
  let base = '';
  const seen: string[] = [];
  let browser: SmokeBrowser | null = null;

  beforeAll(async () => {
    const meta = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">';
    server = createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      const url = req.url ?? '/';
      if (url.startsWith('/sink')) return void res.writeHead(204).end();
      if (url.startsWith('/gone.png')) return void res.writeHead(404).end();
      // Chunk treo: không bao giờ trả lời, tới khi smoke rời trang thì trình duyệt huỷ (ERR_ABORTED).
      if (url.startsWith('/_next/static/') || url.startsWith('/hang.')) return;
      if (url === '/moved.svg') return void res.writeHead(302, { location: '/slow.svg' }).end();
      if (url === '/moved-gone.svg') return void res.writeHead(302, { location: '/gone.png' }).end();
      if (url === '/slow.svg') return void setTimeout(() => res.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'), 1500);
      if (url === '/slow.json') return void setTimeout(() => res.writeHead(200, { 'content-type': 'application/json' }).end('{}'), 1500);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (url.startsWith('/clean')) return void res.end(`${meta}<title>ok</title><main><h1>Trang sạch của máy chủ cục bộ</h1><p>Nội dung đủ dài để qua ngưỡng trang trống.</p><a href="/clean">về trang sạch</a></main>`);
      if (url.startsWith('/writes'))
        return void res.end(
          `${meta}<title>w</title><script>fetch('/sink/post',{method:'POST',body:'a=1'}).catch(()=>{});fetch('/sink/put',{method:'PUT'}).catch(()=>{});navigator.sendBeacon('/sink/beacon','x');</script><main><h1>Trang ghi dữ liệu khi tải</h1><p>Nội dung đủ dài để qua ngưỡng trang trống.</p><a href="/clean">về trang sạch</a></main>`,
        );
      if (url.startsWith('/unload'))
        return void res.end(
          `${meta}<title>u</title><main><h1>Trang gửi dữ liệu lúc rời đi</h1><p>Nội dung đủ dài để qua ngưỡng trang trống.</p><a href="/clean">về trang sạch</a></main>` +
            `<script>const send=()=>{fetch('/sink/unload-fetch',{method:'POST',body:'a=1',keepalive:true}).catch(()=>{});};` +
            `addEventListener('pagehide',send);addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')send();});addEventListener('beforeunload',send);</script>`,
        );
      if (url.startsWith('/lazy-chunk'))
        return void res.end(
          `${meta}<title>l</title><main><h1>Trang nạp chunk sau khi tải xong</h1><p>Nội dung đủ dài để qua ngưỡng trang trống.</p><a href="/clean">về trang sạch</a></main>` +
            `<script>addEventListener('load',()=>{fetch('/_next/static/chunks/hang.js').catch(()=>{});});</script>`,
        );
      // Ảnh và API chỉ được gọi sau khi cuộn, như các khối dựng muộn của Trang chủ.
      if (url.startsWith('/late-')) {
        const kind = url.slice('/late-'.length);
        return void res.end(
          `${meta}<title>s</title><main><h1>Trang tải thêm sau khi cuộn</h1><p>Nội dung đủ dài để qua ngưỡng trang trống.</p><a href="/clean">về trang sạch</a><div style="height:3000px"></div></main>` +
            `<script>addEventListener('scroll',()=>{const i=new Image();i.src='/${kind}.svg';document.body.append(i);fetch('/${kind}.json').catch(()=>{});},{once:true});</script>`,
        );
      }
      if (url.startsWith('/login'))
        return void res.end(
          `${meta}<title>d</title><main><h1>Đăng nhập</h1><p>Nội dung đủ dài để qua ngưỡng trang trống của smoke.</p><div style="position:relative"><button>Đăng nhập với Zalo</button>${url === '/login-zalo-covered' ? '<div style="position:absolute;inset:0;background:#ccc"></div>' : ''}</div>` +
            (url === '/login-none' ? '' : '<button id="e">Dùng email</button>') +
            `<div id="f"></div></main>${url === '/login-covered' ? '<div style="position:fixed;left:0;right:0;bottom:0;top:400px;background:#ccc"></div>' : ''}` +
            `<script>document.getElementById('e')?.addEventListener('click',()=>{document.getElementById('f').innerHTML='<div style="height:300px"></div><input type="email" style="width:${url === '/login-wide' ? 700 : 200}px">';});</script>`,
        );
      if (url.startsWith('/broken')) return void res.end(`${meta}<title>b</title><main><h1>Trang hỏng có chủ ý, đủ chữ để không bị coi là trống</h1><a href="/clean">về</a></main><img src="/gone.png" alt=""><script>console.error("boom");</script><div style="width:900px;height:10px;background:red"></div>`);
      res.end('<!doctype html><title>?</title>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      browser = await openBrowser([360]);
    } catch {
      // Máy không có Chromium của Playwright (CI không cài): các ca dưới tự bỏ qua.
      browser = null;
    }
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });

  it('trang sạch: 0 lỗi, 0 request hỏng, 0 cuộn ngang', async (ctx) => {
    if (!browser) return ctx.skip();
    const a = await browser.audit(360, `${base}/clean`);
    expect(judgePage(a)).toEqual({ ok: true, problems: [] });
  }, 60_000);

  it('chunk /_next/static/ còn treo lúc đóng trang: ghi vào abortedStatic để tải lại, không tính hỏng ngay', async (ctx) => {
    if (!browser) return ctx.skip();
    const a = await browser.audit(360, `${base}/lazy-chunk`);
    expect(a.abortedStatic).toEqual([`${base}/_next/static/chunks/hang.js`]);
    expect(a.failed).toEqual([]);
  }, 60_000);

  it('ảnh và API chậm phát ra sau khi cuộn: chờ chúng về rồi mới rời trang, không tự huỷ', async (ctx) => {
    if (!browser) return ctx.skip();
    const a = await browser.audit(360, `${base}/late-slow`);
    expect(a.abortedImages).toEqual([]);
    expect(judgePage(a)).toEqual({ ok: true, problems: [] });
  }, 60_000);

  it('ảnh treo ghi vào abortedImages để tải lại; API treo thì đỏ ngay', async (ctx) => {
    if (!browser) return ctx.skip();
    const a = await browser.audit(360, `${base}/late-hang`);
    expect(a.abortedImages).toEqual([`${base}/hang.svg`]);
    expect(a.failed).toEqual([`GET ${base}/hang.json net::ERR_ABORTED`]);
  }, 60_000);

  it('tải lại ảnh đi theo chuyển hướng như trình duyệt (API ảnh trả 302 về ảnh gốc khi bận), phán ở đáp án cuối', async () => {
    const audit = cleanAudit({ abortedImages: [`${base}/moved.svg`, `${base}/moved-gone.svg`] });
    expect(await recheckAborted(audit, get)).toBe(1);
    expect(audit.failed).toEqual([`GET ${base}/moved-gone.svg net::ERR_ABORTED, tải lại: HTTP 404`]);
  });

  it('ô Email nằm sau nút "Dùng email": bấm nút rồi tìm ô; thiếu nút, ô bị che hay làm tràn ngang thì đỏ', async (ctx) => {
    if (!browser) return ctx.skip();
    const b = browser;
    const verdict = async (path: string) => judgePage(await b.audit(360, `${base}${path}`, { waitEmailForm: true }), { needEmailForm: true });
    const [ok, none, covered, wide, zalo] = await Promise.all(['/login-ok', '/login-none', '/login-covered', '/login-wide', '/login-zalo-covered'].map(verdict));
    expect(ok).toEqual({ ok: true, problems: [] });
    expect(none!.problems.join()).toContain('không thấy ô Email');
    expect(covered!.problems.join()).toContain('không chạm được ô Email');
    expect(zalo!.problems.join()).toContain('không chạm được nút "Đăng nhập với Zalo"');
    expect(wide!.problems.join()).toContain('cuộn ngang');
  }, 60_000);

  it('POST, PUT và sendBeacon bị chặn tại trình duyệt: máy chủ không nhận yêu cầu ghi nào, và trang không đỏ vì thế', async (ctx) => {
    if (!browser) return ctx.skip();
    const before = seen.length;
    const a = await browser.audit(360, `${base}/writes`);
    const got = seen.slice(before);
    expect(got.some((s) => s.startsWith('GET /writes'))).toBe(true);
    expect(got.filter((s) => !/^(GET|HEAD|OPTIONS) /.test(s))).toEqual([]);
    expect(browser.blockedList().some((s) => s.startsWith('POST ') && s.includes('/sink/post'))).toBe(true);
    expect(browser.blockedList().some((s) => s.startsWith('PUT ') && s.includes('/sink/put'))).toBe(true);
    expect(judgePage(a)).toEqual({ ok: true, problems: [] });
  }, 60_000);

  it('ghi phát ra lúc rời/đóng trang (pagehide, visibilitychange, fetch keepalive) cũng không tới máy chủ', async (ctx) => {
    if (!browser) return ctx.skip();
    const before = seen.length;
    const a = await browser.audit(360, `${base}/unload`);
    // Yêu cầu lúc đóng có thể tới trễ: đợi thêm rồi mới kết luận.
    await new Promise((r) => setTimeout(r, 1000));
    const got = seen.slice(before);
    expect(got.some((s) => s.startsWith('GET /unload'))).toBe(true);
    expect(got.filter((s) => !/^(GET|HEAD|OPTIONS) /.test(s))).toEqual([]);
    expect(browser.blockedList().some((s) => s.startsWith('POST ') && s.includes('/sink/unload-fetch'))).toBe(true);
    expect(judgePage(a)).toEqual({ ok: true, problems: [] });
  }, 60_000);

  it('trang hỏng: bắt được lỗi console, ảnh 404 và cuộn ngang', async (ctx) => {
    if (!browser) return ctx.skip();
    const a = await browser.audit(360, `${base}/broken`);
    const r = judgePage(a);
    expect(r.ok).toBe(false);
    const all = r.problems.join(' | ');
    expect(all).toContain('lỗi console');
    expect(all).toContain('request hỏng');
    expect(all).toContain('cuộn ngang');
  }, 60_000);
});
