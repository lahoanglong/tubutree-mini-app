// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { captureUnhandledRejections } from '@/test-utils/unhandled';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Chép ý about.spec.tsx (Mini App): hotline/email từ cấu hình, FAQ admin hoặc bản dự phòng, nhóm lọc, accordion, xoá tài khoản
// có xác nhận, đăng xuất. Khác Mini App: chính sách là link sang /chinh-sach/<loai> (không sheet tóm tắt), liên hệ là tel:/mailto:,
// và trang công khai nên Xoá tài khoản và Đăng xuất nằm ở Cài đặt.

const mocks = vi.hoisted(() => ({
  auth: { status: 'authenticated' as string, initialized: true, sessionUnavailable: false, user: { id: 'u1' } as unknown, logout: vi.fn() },
  get: vi.fn(),
  serverGet: vi.fn(),
  post: vi.fn(),
  oaAvailable: false,
  openChat: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.serverGet }) }));
vi.mock('@/lib/platform-bridge', () => ({
  platformBridge: {
    oa: {
      get available() {
        return mocks.oaAvailable;
      },
      openChat: mocks.openChat,
    },
  },
}));

import AboutPage, { metadata } from './page';
import { SITE_URL } from '@/lib/site';

const ldBlocks = (c: HTMLElement): Record<string, unknown>[] =>
  Array.from(c.querySelectorAll('script[type="application/ld+json"]')).map((s) => JSON.parse(s.textContent!));
const faqLd = (c: HTMLElement) => ldBlocks(c).find((d) => d['@type'] === 'FAQPage') as { '@type': string; mainEntity: { name: string }[] };

const SUPPORT = { hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null as string | null };
const FAQS = [
  { id: 'f1', category: 'Vận chuyển', question: 'Bao lâu thì nhận hàng?', answer: '2-4 ngày.' },
  { id: 'f2', category: 'Vận chuyển', question: 'Phí ship bao nhiêu?', answer: 'Miễn phí từ 200k.' },
  { id: 'f3', category: 'Đổi trả', question: 'Đổi hàng thế nào?', answer: 'Trong 7 ngày.' },
];

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(await AboutPage());
  mounted.push(r);
  await flush(6);
  return r;
};
const button = (c: HTMLElement, name: string | RegExp) => byText(c, 'button', name) as HTMLButtonElement;

type Setup = { faqs?: unknown; config?: unknown; wallet?: unknown };
function setup({ faqs = FAQS, config = { support: SUPPORT }, wallet = { walletBalance: 0 } }: Setup = {}) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/me/wallet') {
      if (wallet instanceof Error) throw wallet;
      return wallet;
    }
    if (path === '/faqs') {
      if (faqs instanceof Error) throw faqs;
      return faqs;
    }
    if (path === '/config/public') {
      if (config instanceof Error) throw config;
      return config;
    }
    throw new Error(`unexpected ${path}`);
  });
}

beforeEach(() => {
  mocks.auth.status = 'authenticated';
  mocks.auth.initialized = true;
  mocks.auth.sessionUnavailable = false;
  mocks.auth.logout.mockReset().mockResolvedValue(undefined);
  mocks.get.mockReset();
  mocks.serverGet.mockReset().mockRejectedValue(new Error('server down'));
  mocks.post.mockReset().mockResolvedValue({ message: 'Đã ghi nhận yêu cầu' });
  mocks.oaAvailable = false;
  mocks.openChat.mockReset().mockResolvedValue(undefined);
  setup();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/gioi-thieu: trang công khai', () => {
  it('có tiêu đề riêng, mô tả, canonical và cho lập chỉ mục', () => {
    expect(metadata.title).toBe('Về Tubu Tree');
    expect(metadata.openGraph).toMatchObject({ siteName: 'Tubu Tree', locale: 'vi_VN', url: '/gioi-thieu', title: 'Về Tubu Tree — Tubu Tree' });
    expect(metadata.description).toEqual(expect.any(String));
    expect(metadata.alternates?.canonical).toBe('/gioi-thieu');
    expect(metadata.robots).toBeUndefined();
  });

  it('khách chưa đăng nhập vẫn xem được FAQ và liên hệ, không thấy Xoá tài khoản hay Đăng xuất', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.user = null;
    const { container } = await mount();
    expect(container.textContent).toContain('Bao lâu thì nhận hàng?');
    expect(container.textContent).toContain('0984 606 774');
    expect(byText(container, 'button', 'Xoá tài khoản')).toBeNull();
    expect(byText(container, 'button', 'Đăng xuất')).toBeNull();
  });

  it('HTML dựng sẵn đã có FAQ: trang server nạp /faqs và /config/public, client không gọi lại', async () => {
    mocks.serverGet.mockImplementation(async (path: string) => (path === '/faqs' ? FAQS : { support: SUPPORT }));
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/faqs') throw new Error('client không được gọi /faqs');
      return { support: SUPPORT };
    });
    const { container } = await mount();
    expect(container.textContent).toContain('Bao lâu thì nhận hàng?');
    expect(mocks.get).not.toHaveBeenCalledWith('/faqs', expect.anything());
    expect(mocks.get.mock.calls.map((c) => c[0])).not.toContain('/faqs');
  });

  it('HTML dựng sẵn đã có hotline và email: server nạp cấu hình, client chưa cần gọi', async () => {
    mocks.serverGet.mockImplementation(async (path: string) => (path === '/faqs' ? FAQS : { support: SUPPORT }));
    mocks.get.mockImplementation(() => new Promise(() => {}));
    const r = render(await AboutPage());
    mounted.push(r);
    expect(r.container.textContent).toContain('0984 606 774');
    expect(r.container.querySelector('a[href^="mailto:"]')).not.toBeNull();
  });

  it('FAQPage JSON-LD lấy đúng danh sách FAQ server đã đọc; cùng bản dự phòng với client khi admin chưa nhập dòng nào', async () => {
    mocks.serverGet.mockImplementation(async (path: string) => (path === '/faqs' ? FAQS : { support: SUPPORT }));
    const ld = faqLd;
    const real = render(await AboutPage());
    mounted.push(real);
    expect(ld(real.container)).toMatchObject({ '@type': 'FAQPage' });
    expect(ld(real.container).mainEntity).toEqual(
      FAQS.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })),
    );

    mocks.serverGet.mockImplementation(async (path: string) => (path === '/faqs' ? [] : { support: SUPPORT }));
    const fb = render(await AboutPage());
    mounted.push(fb);
    const names = ld(fb.container).mainEntity.map((e: { name: string }) => e.name);
    expect(names).toContain('Tubu Tree bán những gì?');
  });

  it('server không đọc được FAQ thì không khai FAQPage (HTML chưa có câu hỏi nào để khớp)', async () => {
    const r = render(await AboutPage());
    mounted.push(r);
    expect(ldBlocks(r.container).filter((d) => d['@type'] === 'FAQPage')).toEqual([]);
    // WebPage + breadcrumb không phụ thuộc FAQ nên vẫn có.
    expect(ldBlocks(r.container).some((d) => Array.isArray(d['@graph']))).toBe(true);
  });

  it('khai thêm WebPage + BreadcrumbList của chính trang, URL tuyệt đối từ SITE_URL, không lấn FAQPage', async () => {
    mocks.serverGet.mockImplementation(async (path: string) => (path === '/faqs' ? FAQS : { support: SUPPORT }));
    const r = render(await AboutPage());
    mounted.push(r);
    const blocks = ldBlocks(r.container);
    expect(blocks.map((d) => d['@type'] ?? 'graph').sort()).toEqual(['FAQPage', 'graph']);
    const graph = blocks.find((d) => Array.isArray(d['@graph']))!['@graph'] as Record<string, unknown>[];
    expect(graph.map((n) => n['@type'])).toEqual(['WebPage', 'BreadcrumbList']);
    expect(graph[0]).toMatchObject({ url: `${SITE_URL}/gioi-thieu`, name: 'Về Tubu Tree', inLanguage: 'vi' });
  });

  it('server không đọc được FAQ: vẫn dựng trang, client tự tải như trước', async () => {
    const { container } = await mount();
    expect(container.textContent).toContain('Bao lâu thì nhận hàng?');
    expect(mocks.get.mock.calls.map((c) => c[0])).toContain('/faqs');
  });

  it('đúng một h1 "Về Tubu Tree", các khối là h2, không lỗi a11y', async () => {
    const { container } = await mount();
    expect(Array.from(container.querySelectorAll('h1')).map((h) => h.textContent)).toEqual(['Về Tubu Tree']);
    const h2 = Array.from(container.querySelectorAll('h2')).map((h) => h.textContent);
    expect(h2).toEqual(expect.arrayContaining(['Sống Xanh An Lành', 'Câu hỏi thường gặp', 'Hỗ trợ khách hàng', 'Điều khoản & Chính sách']));
    expect(headingProblems(container)).toEqual([]);
    expect(unnamedControls(container)).toEqual([]);
    expect(smallTouchTargets(container)).toEqual([]);
  });
});

describe('/gioi-thieu: câu hỏi thường gặp', () => {
  it('FAQ lấy từ GET /faqs, nhóm lọc theo danh mục admin', async () => {
    const { container } = await mount();
    expect(mocks.get).toHaveBeenCalledWith('/faqs');
    expect(container.textContent).toContain('Bao lâu thì nhận hàng?');
    expect(button(container, 'Đổi trả')).toBeTruthy();
    expect(container.textContent).not.toContain('Tubu Tree bán những gì?');
  });

  it('admin chưa nhập FAQ: dùng bản dự phòng, câu thanh toán không còn ZaloPay', async () => {
    setup({ faqs: [] });
    const { container } = await mount();
    expect(container.textContent).toContain('Tubu Tree bán những gì?');
    expect(container.textContent).not.toMatch(/ZaloPay/);
  });

  it('GET /faqs lỗi: cũng dùng bản dự phòng', async () => {
    setup({ faqs: new Error('429') });
    const { container } = await mount();
    expect(container.textContent).toContain('Tubu Tree bán những gì?');
  });

  it('FAQ dự phòng nói đúng số trong cấu hình admin đặt', async () => {
    setup({
      faqs: [],
      config: { support: SUPPORT, returnWindowDays: 14, loyalty: { earnPct: 3, vndPerPointRedeem: 1_000, maxRedeemPct: 0.3, pointExpireMonths: 6 } },
    });
    const { container } = await mount();
    click(button(container, /Điểm Xanh là gì/));
    expect(container.textContent).toContain('Mỗi đơn đã giao tích 3% tiền hàng thành Điểm Xanh.');
    click(button(container, /đổi\/trả thế nào/));
    expect(container.textContent).toContain('trong vòng 14 ngày từ khi nhận');
  });

  it('đang tải FAQ: chưa hiện bản dự phòng (tránh nháy sang nội dung khác)', async () => {
    mocks.get.mockImplementation((path: string) => (path === '/faqs' ? new Promise(() => {}) : Promise.resolve({ support: SUPPORT })));
    const { container } = await mount();
    expect(container.textContent).not.toContain('Tubu Tree bán những gì?');
    expect(container.querySelector('[data-skeleton]')).not.toBeNull();
    expect(Array.from(container.querySelectorAll('h2')).map((h) => h.textContent)).toContain('Câu hỏi thường gặp');
  });

  it('câu hỏi là nút aria-expanded: câu đầu mở sẵn, mở câu khác thì câu cũ gập', async () => {
    const { container } = await mount();
    const q1 = button(container, /Bao lâu thì nhận hàng\?/);
    const q2 = button(container, /Phí ship bao nhiêu\?/);
    expect(q1.getAttribute('aria-expanded')).toBe('true');
    expect(q2.getAttribute('aria-expanded')).toBe('false');
    const answer = (q: HTMLElement) => container.querySelector<HTMLElement>(`#${q.getAttribute('aria-controls')}`)!;
    expect(answer(q1).hidden).toBe(false);
    expect(answer(q1).textContent).toBe('2-4 ngày.');
    expect(answer(q2).hidden).toBe(true);
    click(q2);
    expect(q2.getAttribute('aria-expanded')).toBe('true');
    expect(q1.getAttribute('aria-expanded')).toBe('false');
    expect(answer(q2).hidden).toBe(false);
    expect(answer(q2).textContent).toBe('Miễn phí từ 200k.');
    expect(answer(q1).hidden).toBe(true);
    click(q2);
    expect(q2.getAttribute('aria-expanded')).toBe('false');
    expect(answer(q2).hidden).toBe(true);
  });

  it('mọi câu trả lời đều có trong HTML (công cụ tìm kiếm đọc được), câu thu gọn chỉ ẩn bằng thuộc tính hidden; aria-controls luôn trỏ tới phần tử có thật', async () => {
    const { container } = await mount();
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-controls]'));
    expect(buttons.length).toBeGreaterThan(1);
    for (const b of buttons) {
      const target = container.querySelector<HTMLElement>(`#${b.getAttribute('aria-controls')}`);
      expect(target).not.toBeNull();
      expect(target!.hidden).toBe(b.getAttribute('aria-expanded') !== 'true');
    }
    expect(container.textContent).toContain('Miễn phí từ 200k.');
  });

  it('chọn nhóm lọc: chỉ còn câu hỏi của nhóm và gập hết câu đang mở', async () => {
    const { container } = await mount();
    const chip = button(container, 'Đổi trả');
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).not.toContain('Bao lâu thì nhận hàng?');
    expect(button(container, /Đổi hàng thế nào\?/).getAttribute('aria-expanded')).toBe('false');
    click(button(container, 'Tất cả'));
    expect(container.textContent).toContain('Bao lâu thì nhận hàng?');
  });
});

describe('/gioi-thieu: liên hệ hỗ trợ', () => {
  it('hotline là link tel: bỏ khoảng trắng, email là mailto:, không còn số mẫu 1900 1234', async () => {
    const { container } = await mount();
    const tel = container.querySelector<HTMLAnchorElement>('a[href^="tel:"]')!;
    expect(tel.getAttribute('href')).toBe('tel:0984606774');
    expect(tel.textContent).toBe('0984 606 774');
    expect(container.querySelector('a[href="mailto:tubutree@gmail.com"]')).not.toBeNull();
    expect(container.textContent).not.toMatch(/1900 1234|hotro@tubutree\.com/);
    expect(container.textContent).not.toContain('Zalo OA');
  });

  it('có tên Zalo OA thì hiện dòng Zalo OA; có OA cấu hình thì có nút nhắn OA', async () => {
    mocks.oaAvailable = true;
    setup({ config: { support: { ...SUPPORT, zaloOaName: 'Tubu Tree OA' } } });
    const { container } = await mount();
    expect(container.textContent).toContain('Zalo OA');
    expect(container.textContent).toContain('Tubu Tree OA');
    click(button(container, 'Nhắn Zalo OA'));
    await flush();
    expect(mocks.openChat).toHaveBeenCalledTimes(1);
  });

  describe('Nhắn Zalo OA: khoá giữ khi cầu nối OA chưa trả (cầu nối chậm; cầu nối web trả ngay nên hai click thật vẫn mở hai tab)', () => {
    const withOa = () => {
      mocks.oaAvailable = true;
      setup({ config: { support: { ...SUPPORT, zaloOaName: 'Tubu Tree OA' } } });
    };
    const sameTick = (el: HTMLElement) =>
      act(() => {
        el.click();
        el.click();
      });

    it('cầu nối chưa trả: hai cú chạm cùng tick chỉ mở một lần; nút aria-busy + aria-disabled (không disabled) tới khi cầu nối xong, rồi bấm lại được', async () => {
      withOa();
      let release!: () => void;
      mocks.openChat.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
      const { container } = await mount();
      const oa = button(container, 'Nhắn Zalo OA');
      sameTick(oa);
      await flush();
      expect(mocks.openChat).toHaveBeenCalledTimes(1);
      expect(oa.getAttribute('aria-busy')).toBe('true');
      expect(oa.getAttribute('aria-disabled')).toBe('true');
      expect(oa.disabled).toBe(false);
      click(oa);
      expect(mocks.openChat).toHaveBeenCalledTimes(1);
      release();
      await flush();
      expect(oa.hasAttribute('aria-busy')).toBe(false);
      click(oa);
      await flush();
      expect(mocks.openChat).toHaveBeenCalledTimes(2);
    });

    it('cầu nối lỗi: nhả khoá để bấm lại được và lỗi vẫn lên unhandledrejection, không bị nuốt', async () => {
      withOa();
      mocks.openChat.mockRejectedValueOnce(new Error('OA hỏng'));
      const { container } = await mount();
      const oa = button(container, 'Nhắn Zalo OA');
      const seen = await captureUnhandledRejections(async () => {
        click(oa);
        await flush();
      });
      expect(seen.map((e) => (e as Error).message)).toEqual(['OA hỏng']);
      expect(oa.hasAttribute('aria-busy')).toBe(false);
      click(oa);
      await flush();
      expect(mocks.openChat).toHaveBeenCalledTimes(2);
    });
  });

  it('chat bật: dòng "Chat với Tubu Tree" đứng đầu khối Hỗ trợ và dẫn tới /ho-tro/chat; chat tắt thì không có', async () => {
    const off = await mount();
    expect(off.container.querySelector('a[href="/ho-tro/chat"]')).toBeNull();
    setup({ config: { support: SUPPORT, chat: { enabled: true, hours: { start: '08:00', end: '21:00' } } } });
    const { container } = await mount();
    const row = container.querySelector<HTMLAnchorElement>('a[href="/ho-tro/chat"]')!;
    expect(row.textContent).toContain('Chat với Tubu Tree');
    const section = row.closest('section')!;
    expect(section.querySelector('h2')!.textContent).toBe('Hỗ trợ khách hàng');
    expect(section.querySelector('a, button')).toBe(row);
  });

  it('chat bật mà admin để trống mọi liên hệ: khối Hỗ trợ vẫn có dòng chat', async () => {
    setup({ config: { support: { hotline: null, email: null, zaloOaName: null }, chat: { enabled: true, hours: { start: '08:00', end: '21:00' } } } });
    const { container } = await mount();
    expect(container.querySelector('a[href="/ho-tro/chat"]')).not.toBeNull();
  });

  it('chỉ có email thì chỉ hiện dòng Email', async () => {
    setup({ config: { support: { hotline: '   ', email: 'a@b.vn', zaloOaName: null } } });
    const { container } = await mount();
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
    expect(container.textContent).toContain('a@b.vn');
  });

  it('admin để trống hết liên hệ: ẩn cả khối Hỗ trợ', async () => {
    setup({ config: { support: { hotline: null, email: null, zaloOaName: null } } });
    const { container } = await mount();
    expect(Array.from(container.querySelectorAll('h2')).map((h) => h.textContent)).not.toContain('Hỗ trợ khách hàng');
  });

  it('/config/public lỗi: vẫn có hotline và email mặc định', async () => {
    setup({ config: new Error('429') });
    const { container } = await mount();
    expect(container.textContent).toContain('0984 606 774');
    expect(container.textContent).toContain('tubutree@gmail.com');
  });
});

describe('/gioi-thieu: chính sách', () => {
  it('năm dòng chính sách là link sang trang chính sách đầy đủ', async () => {
    const { container } = await mount();
    const hrefs = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href^="/chinh-sach/"]')).map((a) => [a.textContent, a.getAttribute('href')]);
    expect(hrefs).toEqual([
      ['Điều khoản sử dụng', '/chinh-sach/dieu-khoan'],
      ['Chính sách bảo mật', '/chinh-sach/bao-mat'],
      ['Chính sách đổi trả', '/chinh-sach/doi-tra'],
      ['Chính sách vận chuyển', '/chinh-sach/van-chuyen'],
      ['Chính sách và hình thức thanh toán', '/chinh-sach/thanh-toan'],
    ]);
  });

  it('điện thoại: khối chính sách trong trang ẩn (chân trang gọn ngay dưới đã có đủ lối chính sách), từ md vẫn hiện', async () => {
    const { container } = await mount();
    const section = Array.from(container.querySelectorAll('section')).find((s) => s.querySelector('h2')?.textContent === 'Điều khoản & Chính sách')!;
    expect(section.className).toMatch(/\bhidden\b/);
    expect(section.className).toContain('md:block');
    // Các khối còn lại KHÔNG bị ẩn ở điện thoại.
    for (const title of ['Câu hỏi thường gặp']) {
      const other = Array.from(container.querySelectorAll('section')).find((s) => s.querySelector('h2')?.textContent === title)!;
      expect(other.className).not.toMatch(/\bhidden\b/);
    }
  });
});

describe('/gioi-thieu: tài khoản', () => {
  it('không còn nút Xoá tài khoản và Đăng xuất ở trang Giới thiệu (nằm ở Cài đặt)', async () => {
    const { container } = await mount();
    expect(byText(container, 'button', 'Xoá tài khoản')).toBeNull();
    expect(byText(container, 'button', 'Đăng xuất')).toBeNull();
  });
});

describe('/gioi-thieu: thông tin doanh nghiệp (W108)', () => {
  it('dưới khối chính sách có dòng đơn vị vận hành từ cấu hình công khai; chưa nhập thì dùng thông tin Tubu Tree, không hiện huy hiệu', async () => {
    setup();
    const { container } = await mount();
    const box = container.querySelector('[data-testid="about-company"]')!;
    expect(box.textContent).toContain('CÔNG TY TNHH TUBU TREE');
    expect(box.textContent).toContain('MST 0319585995');
    expect(container.querySelector('[data-testid="about-bct-badge"]')).toBeNull();
  });

  it('có người đại diện và link thông báo hợp lệ thì hiện người đại diện và huy hiệu dẫn tới link đó; link lạ thì không hiện huy hiệu', async () => {
    const okCfg = { support: SUPPORT, company: { legalName: 'Công ty ABC', taxCode: '0100000001', address: '1 Đường X', representative: 'Nguyễn Văn A', bctNoticeUrl: 'https://online.gov.vn/xac-nhan/123' } };
    setup({ config: okCfg });
    mocks.serverGet.mockImplementation(async (path: string) => (path === '/faqs' ? FAQS : okCfg));
    const ok = await mount();
    expect(ok.container.querySelector('[data-testid="about-company"]')!.textContent).toContain('Người đại diện: Nguyễn Văn A');
    expect(ok.container.querySelector('[data-testid="about-bct-badge"]')!.getAttribute('href')).toBe('https://online.gov.vn/xac-nhan/123');
    ok.unmount();
    const badCfg = { support: SUPPORT, company: { legalName: 'Công ty ABC', taxCode: '0100000001', bctNoticeUrl: 'https://evil.example/online.gov.vn' } };
    setup({ config: badCfg });
    mocks.serverGet.mockImplementation(async (path: string) => (path === '/faqs' ? FAQS : badCfg));
    const bad = await mount();
    expect(bad.container.querySelector('[data-testid="about-bct-badge"]')).toBeNull();
  });
});
