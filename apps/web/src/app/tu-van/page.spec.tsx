// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

type Reply = { reply: string; products: unknown[] };

const state = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  user: { id: 'u1' } as { id: string } | null,
  replace: vi.fn(),
  retrySession: vi.fn(),
  track: vi.fn(),
  config: { aiAdvisorEnabled: true } as Record<string, unknown> | null,
  chat: (() => ({ reply: '', products: [] })) as (body: { message: string; history: unknown[] }) => unknown,
  calls: [] as { path: string; body: { message: string; history: { role: string; content: string }[] } }[],
}));

vi.mock('@/lib/analytics', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/analytics')>()), trackPurchase: state.track }));
vi.mock('@/lib/auth-phase', () =>({ useAuthPhase: () => state.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ retrySession: state.retrySession, user: state.user }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replace, push: vi.fn() }),
  usePathname: () => '/tu-van',
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string) => {
      if (path === '/config/public') {
        if (state.config === null) return new Promise(() => {});
        return state.config;
      }
      throw new Error(`chưa mock ${path}`);
    },
    post: async (path: string, body: { message: string; history: { role: string; content: string }[] }) => {
      state.calls.push({ path, body });
      return state.chat(body);
    },
  },
}));

import AdvisorPage from './page';
import { clearAdvisorMessages } from '@/lib/ai-advisor-store';
import { rememberLoginIntent, takeLoginIntent } from '@/lib/login-intent';

const SUGGESTIONS = ['Nước rửa chén nào an toàn cho bé?', 'Mình cần sản phẩm tẩy rửa nhà bếp xanh', 'Gợi ý quà tặng sống xanh'];

const PRODUCT = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Nước rửa chén ${id}`,
  slug: `nuoc-rua-chen-${id}`,
  brand: 'Tubu',
  shortDesc: null,
  thumbnail: `https://img.test/${id}.jpg`,
  basePrice: 90_000,
  salePrice: null,
  ...over,
});
const REPLY = (reply = 'Mình gợi ý bạn thử loại này', products: unknown[] = []): Reply => ({ reply, products });

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<AdvisorPage />);
  mounted.push(r);
  await flush(6);
  return r.container;
};
const input = (c: HTMLElement) => c.querySelector('textarea') as HTMLTextAreaElement;
const sendBtn = (c: HTMLElement) => byText(c, 'button', /^Gửi$/) as HTMLButtonElement;
const ask = async (c: HTMLElement, text: string) => {
  typeInto(input(c), text);
  click(sendBtn(c));
  await flush(4);
};
const key = (el: Element, init: KeyboardEventInit & { keyCode?: number }) => {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    el.dispatchEvent(ev);
  });
  return ev;
};

beforeEach(() => {
  clearAdvisorMessages();
  sessionStorage.clear();
  state.track.mockReset();
  state.phase = 'authenticated';
  state.user = { id: 'u1' };
  state.config = { aiAdvisorEnabled: true };
  state.calls = [];
  state.replace.mockReset();
  state.chat = () => REPLY();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('Trợ lý AI: trạng thái trang', () => {
  it('khách: cổng đăng nhập mang returnTo, không gọi chat', async () => {
    state.phase = 'guest';
    const c = await mount();
    expect(c.querySelector('a[href="/dang-nhap?returnTo=%2Ftu-van"]')).not.toBeNull();
    expect(c.querySelector('textarea')).toBeNull();
    expect(state.calls).toHaveLength(0);
  });

  it('khách: cùng lời chào với thành viên, một câu giới thiệu, một nút Đăng nhập đứng trước ba câu gợi ý', async () => {
    state.phase = 'guest';
    const c = await mount();
    const intro = c.querySelector('[data-testid="advisor-guest-intro"]')!;
    expect(intro.querySelector('h2')?.textContent).toBe('Chào bạn! Mình là Trợ lý Tubu');
    expect(intro.querySelectorAll('p')).toHaveLength(1);
    expect([...intro.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Đăng nhập', ...SUGGESTIONS]);
    expect(byText(c, 'a', /^Đăng nhập$/)).toBe(intro.querySelector('a'));
    expect(smallTouchTargets(c)).toEqual([]);
    expect(headingProblems(c)).toEqual([]);
  });

  it('khách bấm câu gợi ý: sang trang đăng nhập và nhớ đúng câu; đăng nhập xong câu đó tự gửi một lần', async () => {
    state.phase = 'guest';
    const c = await mount();
    const link = byText(c, 'a', SUGGESTIONS[1]!) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Ftu-van');
    link.addEventListener('click', (e) => e.preventDefault());
    click(link);
    mounted.forEach((m) => m.unmount());
    mounted = [];

    state.phase = 'authenticated';
    const back = await mount();
    expect(state.calls.map((x) => x.body.message)).toEqual([SUGGESTIONS[1]]);
    expect(back.textContent).toContain('Mình gợi ý bạn thử loại này');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    await mount();
    expect(state.calls).toHaveLength(1);
  });

  it('khách chỉ bấm Đăng nhập: quay lại không tự gửi câu nào', async () => {
    state.phase = 'guest';
    const c = await mount();
    const login = byText(c, 'a', /^Đăng nhập$/)!;
    login.addEventListener('click', (e) => e.preventDefault());
    click(login);
    state.phase = 'authenticated';
    await mount();
    expect(state.calls).toHaveLength(0);
  });

  it('câu nhớ trong máy không thuộc ba câu gợi ý thì bỏ, không gửi', async () => {
    rememberLoginIntent({ kind: 'ask', id: 'câu lạ', path: '/tu-van' });
    await mount();
    expect(state.calls).toHaveLength(0);
    expect(takeLoginIntent('ask')).toBeNull();
  });

  it('trợ lý đang tắt lúc khách quay lại: không gửi câu đã nhớ', async () => {
    state.config = { aiAdvisorEnabled: false };
    rememberLoginIntent({ kind: 'ask', id: SUGGESTIONS[0]!, path: '/tu-van' });
    await mount();
    expect(state.calls).toHaveLength(0);
  });

  describe('quay lại sau đăng nhập, cấu hình về chậm', () => {
    let configArrives: () => void;
    beforeEach(() => {
      state.config = new Promise((r) => (configArrives = () => r({ aiAdvisorEnabled: true }))) as unknown as Record<string, unknown>;
      rememberLoginIntent({ kind: 'ask', id: SUGGESTIONS[0]!, path: '/tu-van' });
    });

    it('khách đã tự gửi thì câu đã nhớ bỏ đi, không gửi trùng', async () => {
      const c = await mount();
      click(byText(c, 'button', SUGGESTIONS[0]!)!);
      await flush(4);
      configArrives();
      await flush(6);
      expect(state.calls.map((x) => x.body.message)).toEqual([SUGGESTIONS[0]]);
    });

    it('khách đang gõ dở: câu đã nhớ vẫn gửi, chữ đang gõ còn nguyên', async () => {
      const c = await mount();
      typeInto(input(c), 'Đang gõ dở');
      configArrives();
      await flush(6);
      expect(state.calls.map((x) => x.body.message)).toEqual([SUGGESTIONS[0]]);
      expect(input(c).value).toBe('Đang gõ dở');
    });
  });

  it('mở câu gợi ý ở tab khác rồi bấm nút Đăng nhập ở tab này: không kéo theo câu cũ', async () => {
    state.phase = 'guest';
    const c = await mount();
    rememberLoginIntent({ kind: 'ask', id: SUGGESTIONS[0]!, path: '/tu-van' });
    const login = byText(c, 'a', /^Đăng nhập$/)!;
    login.addEventListener('click', (e) => e.preventDefault());
    click(login);
    expect(takeLoginIntent('ask')).toBeNull();
  });

  it('khách: đếm lượt gặp tường đăng nhập đúng một lần', async () => {
    state.phase = 'guest';
    await mount();
    expect(state.track.mock.calls.filter(([name]) => name === 'login_wall_shown')).toEqual([['login_wall_shown', { from: '/tu-van' }]]);
  });

  it('đang khôi phục phiên: chỉ khung chờ', async () => {
    state.phase = 'loading';
    const c = await mount();
    expect(c.textContent).toContain('Đang tải…');
    expect(c.querySelector('textarea')).toBeNull();
  });

  it('mất kết nối lúc khôi phục phiên: nói đúng chuyện đó, không mời đăng nhập', async () => {
    state.phase = 'unavailable';
    const c = await mount();
    expect(c.textContent).toContain('Không kết nối được với Tubu Tree');
    expect(c.querySelector('a[href^="/dang-nhap"]')).toBeNull();
  });

  it('server báo tắt AI, chat bật: màn "Trợ lý AI đang tạm nghỉ" có Chat với Tubu và Về Trang chủ, không chuyển hướng', async () => {
    state.config = { aiAdvisorEnabled: false, chat: { enabled: true }, support: { hotline: '0984 606 774' } };
    const c = await mount();
    expect(c.textContent).toContain('Trợ lý AI đang tạm nghỉ');
    expect(c.querySelector('textarea')).toBeNull();
    expect(state.replace).not.toHaveBeenCalled();
    expect(c.querySelector('a[href="/ho-tro/chat"]')?.textContent).toContain('Chat với Tubu');
    expect(c.querySelector('header + div a[href="/"]')?.textContent).toContain('Về Trang chủ');
    expect(c.querySelector('a[href^="tel:"]')).toBeNull();
  });

  it('nút phụ "Về Trang chủ" dùng kiểu nút phụ của Mini App ở điện thoại (nền xanh nhạt, không viền), không phải nút viền trắng', async () => {
    state.config = { aiAdvisorEnabled: false, chat: { enabled: true }, support: { hotline: '0984 606 774' } };
    const c = await mount();
    const home = c.querySelector('header + div a[href="/"]') as HTMLElement;
    expect(home.className).toContain('max-md:bg-forest-50');
    expect(home.className).toContain('max-md:border-transparent');
    expect(home.className).toContain('max-md:text-forest-700');
  });

  it('server báo tắt AI: không còn dòng phụ "Tư vấn ... 24/7" ở tiêu đề', async () => {
    state.config = { aiAdvisorEnabled: false, chat: { enabled: true }, support: { hotline: '0984 606 774' } };
    const c = await mount();
    expect(c.textContent).not.toContain('24/7');
  });

  it('server báo tắt AI, chat tắt: nút Gọi hotline (tel:) thay cho Chat', async () => {
    state.config = { aiAdvisorEnabled: false, chat: { enabled: false }, support: { hotline: '0984 606 774' } };
    const c = await mount();
    const call = c.querySelector('a[href^="tel:"]');
    expect(call?.getAttribute('href')).toBe('tel:0984606774');
    expect(call?.textContent).toContain('Gọi 0984 606 774');
    expect(c.querySelector('a[href="/ho-tro/chat"]')).toBeNull();
  });

  it('server chưa trả cấu hình: không chuyển hướng', async () => {
    state.config = null;
    await mount();
    expect(state.replace).not.toHaveBeenCalled();
  });

  it('server báo bật: không chuyển hướng', async () => {
    await mount();
    expect(state.replace).not.toHaveBeenCalled();
  });
});

describe('Trợ lý AI: ô nhập dính đáy', () => {
  it('ô nhập fixed ở điện thoại: body có has-sticky-bar khi trang hiện, mất khi rời trang (chân trang không bị che)', async () => {
    expect(document.body.classList.contains('has-sticky-bar')).toBe(false);
    const c = await mount();
    expect(document.body.classList.contains('has-sticky-bar')).toBe(true);
    expect(c.querySelector('.max-md\\:pb-\\[calc\\(10\\.5rem\\+env\\(safe-area-inset-bottom\\)\\)\\]')).toBeNull();
    mounted.forEach((m) => m.unmount());
    mounted = [];
    expect(document.body.classList.contains('has-sticky-bar')).toBe(false);
  });
});

describe('Trợ lý AI: hội thoại', () => {
  it('chưa có tin nhắn: lời chào, 3 câu gợi ý và lưu ý tham khảo', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Tư vấn sản phẩm tiêu dùng xanh 24/7');
    expect(c.textContent).toContain('Chào bạn! Mình là Trợ lý Tubu');
    expect(c.textContent).toContain('Nước rửa chén nào an toàn cho bé?');
    expect(c.textContent).toContain('Mình cần sản phẩm tẩy rửa nhà bếp xanh');
    expect(c.textContent).toContain('Gợi ý quà tặng sống xanh');
    expect(c.textContent).toContain('Gợi ý chỉ để tham khảo.');
  });

  it('bấm câu gợi ý gửi đúng câu đó tới /ai-advisor/chat, ẩn phần chào và hiện câu trả lời', async () => {
    const c = await mount();
    click(byText(c, 'button', 'Gợi ý quà tặng sống xanh'));
    await flush(4);
    expect(state.calls).toEqual([{ path: '/ai-advisor/chat', body: { message: 'Gợi ý quà tặng sống xanh', history: [] } }]);
    expect(c.textContent).toContain('Mình gợi ý bạn thử loại này');
    expect(c.textContent).not.toContain('Chào bạn! Mình là Trợ lý Tubu');
  });

  it('gõ và bấm Gửi: cắt khoảng trắng hai đầu, xoá ô nhập, hiện tin của bạn rồi câu trả lời', async () => {
    const c = await mount();
    await ask(c, '  Có nước giặt không?  ');
    expect(state.calls[0]!.body.message).toBe('Có nước giặt không?');
    expect(input(c).value).toBe('');
    expect(c.textContent).toContain('Có nước giặt không?');
    expect(c.textContent).toContain('Mình gợi ý bạn thử loại này');
  });

  it('ô nhập giới hạn 500 ký tự, có tên truy cập; khung chat là role=log', async () => {
    const c = await mount();
    expect(input(c).maxLength).toBe(500);
    expect(input(c).getAttribute('aria-label')).toBe('Nhập câu hỏi');
    expect(c.querySelector('[role="log"][aria-label="Cuộc trò chuyện"]')).not.toBeNull();
  });

  it('ô nhập trống hoặc chỉ có khoảng trắng: nút Gửi khoá, không gửi', async () => {
    const c = await mount();
    expect(sendBtn(c).disabled).toBe(true);
    typeInto(input(c), '   ');
    expect(sendBtn(c).disabled).toBe(true);
    click(sendBtn(c));
    expect(state.calls).toHaveLength(0);
    typeInto(input(c), 'a');
    expect(sendBtn(c).disabled).toBe(false);
  });

  it('tin sau kèm lịch sử các lượt trước, chỉ role + content', async () => {
    state.chat = () => REPLY('Câu trả lời 1', [PRODUCT('a')]);
    const c = await mount();
    await ask(c, 'Câu hỏi 1');
    await ask(c, 'Câu hỏi 2');
    const { message, history } = state.calls[1]!.body;
    expect(message).toBe('Câu hỏi 2');
    expect(history.slice(0, 2)).toEqual([
      { role: 'user', content: 'Câu hỏi 1' },
      { role: 'assistant', content: 'Câu trả lời 1' },
    ]);
    for (const turn of history) expect(Object.keys(turn).sort()).toEqual(['content', 'role']);
  });

  it('lịch sử gửi lên chỉ giữ 20 lượt gần nhất', async () => {
    const c = await mount();
    for (let i = 1; i <= 12; i++) await ask(c, `hỏi ${i}`);
    const history = state.calls[11]!.body.history;
    expect(history).toHaveLength(20);
    expect(history.some((t) => t.content === 'hỏi 1')).toBe(false);
  });

  it('đang soạn: hiện "Trợ lý đang soạn…" (role=status), Gửi lần nữa không gửi thêm, nút Gửi báo đang tải', async () => {
    state.chat = () => new Promise(() => {});
    const c = await mount();
    await ask(c, 'Câu 1');
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Trợ lý đang soạn…');
    expect(sendBtn(c).getAttribute('aria-busy')).toBe('true');
    typeInto(input(c), 'Câu 2');
    click(sendBtn(c));
    key(input(c), { key: 'Enter' });
    await flush(2);
    expect(state.calls).toHaveLength(1);
  });

  it('xong thì ẩn "Trợ lý đang soạn…"', async () => {
    const c = await mount();
    await ask(c, 'Câu 1');
    expect(c.textContent).not.toContain('Trợ lý đang soạn…');
  });

  it('nội dung trả lời là chữ thuần, không dựng HTML', async () => {
    state.chat = () => REPLY('<img src=x onerror=alert(1)><b>đậm</b>');
    const c = await mount();
    await ask(c, 'Câu 1');
    expect(c.querySelector('[role="log"] img[src="x"]')).toBeNull();
    expect(c.querySelector('[role="log"] b')).toBeNull();
    expect(c.textContent).toContain('<b>đậm</b>');
  });
});

describe('Trợ lý AI: sản phẩm gợi ý', () => {
  it('tên, giá khuyến mãi nếu có (không thì giá gốc), ảnh; liên kết tới /san-pham/[slug]', async () => {
    state.chat = () => REPLY('Đây nhé', [PRODUCT('a', { salePrice: 70_000 }), PRODUCT('b', { thumbnail: null })]);
    const c = await mount();
    await ask(c, 'Gợi ý đi');
    expect(c.textContent).toContain('Nước rửa chén a');
    expect(c.textContent).toContain('70.000đ');
    expect(c.textContent).toContain('90.000đ');
    expect(c.querySelector('img[alt="Nước rửa chén a"]')?.getAttribute('src')).toBe('https://img.test/a.jpg');
    expect(c.querySelector('img[alt="Nước rửa chén b"]')).toBeNull();
    const links = Array.from(c.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toContain('/san-pham/nuoc-rua-chen-a');
    expect(links).toContain('/san-pham/nuoc-rua-chen-b');
  });
});

describe('Trợ lý AI: bàn phím', () => {
  it('Enter gửi tin và xoá ô nhập', async () => {
    const c = await mount();
    typeInto(input(c), 'Có nước giặt không?');
    const ev = key(input(c), { key: 'Enter' });
    await flush(4);
    expect(ev.defaultPrevented).toBe(true);
    expect(state.calls[0]!.body.message).toBe('Có nước giặt không?');
    expect(input(c).value).toBe('');
  });

  it('Shift+Enter xuống dòng: không gửi, không chặn phím', async () => {
    const c = await mount();
    typeInto(input(c), 'dòng 1');
    const ev = key(input(c), { key: 'Enter', shiftKey: true });
    expect(ev.defaultPrevented).toBe(false);
    expect(state.calls).toHaveLength(0);
    expect(input(c).value).toBe('dòng 1');
  });

  it('Enter khi bộ gõ đang chốt chữ (isComposing / keyCode 229): không gửi', async () => {
    const c = await mount();
    typeInto(input(c), 'nuoc');
    key(input(c), { key: 'Enter', isComposing: true });
    key(input(c), { key: 'Enter', keyCode: 229 });
    expect(state.calls).toHaveLength(0);
    expect(input(c).value).toBe('nuoc');
  });

  it('Enter khi ô trống: không gửi', async () => {
    const c = await mount();
    key(input(c), { key: 'Enter' });
    expect(state.calls).toHaveLength(0);
  });
});

describe('Trợ lý AI: lỗi và thử lại', () => {
  const FAIL = 'Xin lỗi, mình chưa trả lời được lúc này 🌿';

  it('lỗi: báo lỗi, thêm tin xin lỗi kèm nút Thử lại', async () => {
    state.chat = () => {
      throw new Error('Hết hạn mức');
    };
    const c = await mount();
    await ask(c, 'Xin chào');
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('Hết hạn mức');
    expect(c.textContent).toContain(FAIL);
    expect(byText(c, 'button', 'Thử lại')).not.toBeNull();
  });

  it('Thử lại gửi lại đúng câu cũ, bỏ tin xin lỗi, không nhân đôi tin của bạn', async () => {
    let n = 0;
    state.chat = () => {
      if (n++ === 0) throw new Error('Hết hạn mức');
      return REPLY('Trả lời sau khi thử lại');
    };
    const c = await mount();
    await ask(c, 'Xin chào');
    click(byText(c, 'button', 'Thử lại'));
    await flush(4);
    expect(state.calls[1]!.body).toEqual({ message: 'Xin chào', history: [] });
    expect(c.textContent).toContain('Trả lời sau khi thử lại');
    expect(c.textContent).not.toContain(FAIL);
    expect(byText(c, 'button', 'Thử lại')).toBeNull();
    expect(c.textContent!.split('Xin chào')).toHaveLength(2);
  });

  it('Thử lại giữ lịch sử các lượt trước, không kèm tin xin lỗi và chính câu hỏi lại', async () => {
    let n = 0;
    state.chat = () => {
      n++;
      if (n === 2) throw new Error('lỗi mạng');
      return REPLY(`Trả lời ${n}`);
    };
    const c = await mount();
    await ask(c, 'Câu 1');
    await ask(c, 'Câu 2');
    click(byText(c, 'button', 'Thử lại'));
    await flush(4);
    expect(state.calls[2]!.body.message).toBe('Câu 2');
    expect(state.calls[2]!.body.history).toEqual([
      { role: 'user', content: 'Câu 1' },
      { role: 'assistant', content: 'Trả lời 1' },
    ]);
  });

  it('Thử lại vẫn lỗi: chỉ một tin xin lỗi và một nút Thử lại', async () => {
    state.chat = () => {
      throw new Error('Hết hạn mức');
    };
    const c = await mount();
    await ask(c, 'Xin chào');
    click(byText(c, 'button', 'Thử lại'));
    await flush(4);
    expect(c.textContent!.split(FAIL)).toHaveLength(2);
    expect(Array.from(c.querySelectorAll('button')).filter((b) => b.textContent === 'Thử lại')).toHaveLength(1);
  });

  it('hỏi câu mới thì nút Thử lại cũ biến mất', async () => {
    let n = 0;
    state.chat = () => {
      if (n++ === 0) throw new Error('lỗi');
      return REPLY('Ổn rồi');
    };
    const c = await mount();
    await ask(c, 'Câu 1');
    await ask(c, 'Câu 2');
    expect(byText(c, 'button', 'Thử lại')).toBeNull();
  });
});

describe('Trợ lý AI: tự cuộn', () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    scrollIntoView.mockReset();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  it('chưa có tin thì không cuộn; gửi tin thì cuộn, có trả lời thì cuộn tiếp tới tin mới nhất', async () => {
    let answer: (v: Reply) => void = () => {};
    state.chat = () => new Promise<Reply>((r) => (answer = r));
    const c = await mount();
    expect(scrollIntoView).not.toHaveBeenCalled();
    await ask(c, 'Xin chào');
    const afterQuestion = scrollIntoView.mock.calls.length;
    expect(afterQuestion).toBeGreaterThanOrEqual(1);
    await act(async () => answer(REPLY('Trả lời đây')));
    await flush(3);
    expect(scrollIntoView.mock.calls.length).toBeGreaterThan(afterQuestion);
    expect(scrollIntoView.mock.calls.at(-1)![0]).toMatchObject({ block: 'end' });
  });
});

describe('Trợ lý AI: mốc cuộn', () => {
  it('mốc cuối hội thoại chừa lề đáy bằng chiều cao thanh nhập để tin mới không bị thanh che', async () => {
    state.chat = () => REPLY('Đây nhé');
    const c = await mount();
    await ask(c, 'Xin chào');
    const end = c.querySelector('div[aria-hidden="true"].max-md\\:scroll-mb-\\[var\\(--sticky-bar-h\\)\\]');
    expect(end).not.toBeNull();
  });
});

describe('Trợ lý AI: tiêu đề và trợ năng', () => {
  it('đúng một h1 "Trợ lý AI Tubu", không tiêu đề lệch cấp, mọi nút có tên, vùng chạm đủ 44px', async () => {
    state.chat = () => REPLY('Đây nhé', [PRODUCT('a')]);
    const c = await mount();
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    expect(c.querySelector('h1')?.textContent).toBe('Trợ lý AI Tubu');
    await ask(c, 'Xin chào');
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });
});

describe('Trợ lý AI: thanh nhập', () => {
  it('thanh nhập dính đáy trang (trang này không có thanh đáy), chừa vùng an toàn, không lơ lửng cách đáy 64px', async () => {
    const c = await mount();
    const bar = input(c).parentElement as HTMLElement;
    expect(bar.className).toContain('sticky');
    expect(bar.className).toContain('bottom-0');
    expect(bar.className).not.toContain('bottom-16');
    expect(bar.className).toContain('env(safe-area-inset-bottom)');
  });

  it('thông báo lỗi nổi trên thanh nhập ở mọi cỡ màn hình, không đè vào ô nhập trên desktop', async () => {
    state.chat = () => {
      throw new Error('Hết hạn mức');
    };
    const c = await mount();
    await ask(c, 'Xin chào');
    const box = document.body.querySelector('[role="alert"]')?.parentElement as HTMLElement;
    expect(box.className).not.toContain('md:bottom-6');
    expect(box.className).toContain('bottom-[calc(76px+env(safe-area-inset-bottom))]');
  });
});

describe('Trợ lý AI: giao diện điện thoại như Mini App', () => {
  it('thanh nhập dính đáy màn hình ở điện thoại (fixed), ô nhập một dòng tự giãn; máy tính giữ sticky', async () => {
    const c = await mount();
    const bar = input(c).parentElement as HTMLElement;
    expect(bar.className).toContain('max-md:fixed');
    expect(bar.className).toContain('max-md:inset-x-0');
    // Ô nhập bắt đầu một dòng 44px (min-h-11 của ui.field) rồi giãn theo chữ; không còn trần thấp cố định 144px ở điện thoại.
    expect(input(c).className).toContain('min-h-11');
    expect(input(c).className).not.toContain('9rem');
    expect(bar.className).toContain('sticky');
  });

  it('3 gợi ý là thẻ viền mảnh không bóng, chữ đậm', async () => {
    const c = await mount();
    const s = byText(c, 'button', 'Gợi ý quà tặng sống xanh')!;
    expect(s.className).toContain('max-md:shadow-none');
    expect(s.className).toContain('max-md:font-semibold');
  });

  it('tiêu đề trên thanh trắng, trang bỏ đệm đỉnh', async () => {
    const c = await mount();
    expect(c.querySelector('main')!.className).toContain('max-md:pt-0');
    expect(c.querySelector('h1')!.closest('header')!.className).toContain('max-md:bg-[var(--color-bg-surface)]');
  });

  it('thông báo lỗi nâng lên trên thanh nhập cao ở điện thoại', async () => {
    state.chat = () => {
      throw new Error('Hết hạn mức');
    };
    const c = await mount();
    await ask(c, 'Xin chào');
    const box = document.body.querySelector('[role="alert"]')?.parentElement as HTMLElement;
    expect(box.className).toContain('max-md:bottom-[calc(11.5rem+env(safe-area-inset-bottom))]');
  });
});

describe('Trợ lý AI: tiêu đề chừa chỗ nút lùi', () => {
  it('trang bỏ đệm 48px và thanh tiêu đề chừa 64px bên trái cho nút lùi nổi', async () => {
    const c = await mount();
    expect(c.querySelector('h1')!.closest('header')!.hasAttribute('data-page-bleed')).toBe(true);
    expect(c.querySelector('h1')!.parentElement!.className).toContain('max-md:pl-12');
  });
});

describe('Trợ lý AI: giữ hội thoại khi khách xem sản phẩm rồi quay lại', () => {
  it('gửi câu, có trả lời, gỡ trang rồi dựng lại: tin còn, không hiện lại phần chào', async () => {
    state.chat = () => REPLY('Mình gợi ý loại này', [PRODUCT('a')]);
    const first = await mount();
    await ask(first, 'Có nước rửa chén không?');
    expect(first.textContent).toContain('Nước rửa chén a');
    mounted.forEach((m) => m.unmount());
    mounted = [];

    const again = await mount();
    expect(again.textContent).toContain('Có nước rửa chén không?');
    expect(again.textContent).toContain('Mình gợi ý loại này');
    expect(again.textContent).toContain('Nước rửa chén a');
    expect(again.textContent).not.toContain('Chào bạn! Mình là Trợ lý Tubu');
  });

  it('câu hỏi tiếp sau khi quay lại vẫn kèm lịch sử của lần trước', async () => {
    const first = await mount();
    await ask(first, 'Câu hỏi 1');
    mounted.forEach((m) => m.unmount());
    mounted = [];

    const again = await mount();
    await ask(again, 'Câu hỏi 2');
    expect(state.calls[1]!.body.history).toEqual([
      { role: 'user', content: 'Câu hỏi 1' },
      { role: 'assistant', content: 'Mình gợi ý bạn thử loại này' },
    ]);
  });

  it('rời trang lúc trợ lý đang soạn rồi quay lại: vẫn thấy "Trợ lý đang soạn…" và không gửi được câu thứ hai', async () => {
    let answer: (v: Reply) => void = () => {};
    state.chat = () => new Promise<Reply>((r) => (answer = r));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const mountShared = async () => {
      const r = render(
        <QueryClientProvider client={client}>
          <AdvisorPage />
        </QueryClientProvider>,
      );
      mounted.push(r);
      await flush(6);
      return r.container;
    };
    const first = await mountShared();
    await ask(first, 'Câu hỏi chậm');
    expect(first.textContent).toContain('Trợ lý đang soạn…');
    mounted.forEach((m) => m.unmount());
    mounted = [];

    const again = await mountShared();
    expect(again.textContent).toContain('Trợ lý đang soạn…');
    await ask(again, 'Câu thứ hai');
    expect(state.calls).toHaveLength(1);

    await act(async () => answer(REPLY('Trả lời câu một')));
    await flush(4);
    expect(again.textContent).toContain('Trả lời câu một');
    expect(again.textContent).not.toContain('Trợ lý đang soạn…');
  });

  it('đăng xuất thì hội thoại rỗng: đăng nhập lại thấy phần chào', async () => {
    const first = await mount();
    await ask(first, 'Câu hỏi riêng tư');
    mounted.forEach((m) => m.unmount());
    mounted = [];

    state.phase = 'guest';
    await mount();
    mounted.forEach((m) => m.unmount());
    mounted = [];

    state.phase = 'authenticated';
    const again = await mount();
    expect(again.textContent).not.toContain('Câu hỏi riêng tư');
    expect(again.textContent).toContain('Chào bạn! Mình là Trợ lý Tubu');
  });

  it('tài khoản khác đăng nhập trên cùng tab (đăng xuất lúc trang không mở): không thấy hội thoại cũ', async () => {
    const first = await mount();
    await ask(first, 'Câu hỏi của u1');
    mounted.forEach((m) => m.unmount());
    mounted = [];

    state.user = { id: 'u2' };
    const other = await mount();
    expect(other.textContent).not.toContain('Câu hỏi của u1');
    expect(other.textContent).toContain('Chào bạn! Mình là Trợ lý Tubu');
  });

  it('không ghi xuống localStorage/sessionStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const c = await mount();
    await ask(c, 'Không lưu máy');
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe('Trợ lý AI: khoá đồng bộ chống gửi đúp, nút bận giữ focus', () => {
  // mutationFn chạy sau vài microtask: đếm lời gọi API phải đợi `flush`, nếu không ca "chỉ một lần" đậu suông.
  const settle = () => flush(3);
  const userBubbles = (c: HTMLElement, text: string) => c.textContent!.split(text).length - 1;

  it('chạm đúp nút Gửi cùng khung hình chỉ gửi MỘT câu hỏi, tin của bạn không nhân đôi; nút báo aria-busy + aria-disabled', async () => {
    state.chat = () => new Promise(() => {});
    const c = await mount();
    typeInto(input(c), 'Có nước giặt không?');
    act(() => {
      sendBtn(c).click();
      sendBtn(c).click();
    });
    await settle();
    expect(state.calls).toHaveLength(1);
    expect(userBubbles(c, 'Có nước giặt không?')).toBe(1);
    expect(sendBtn(c).getAttribute('aria-busy')).toBe('true');
    expect(sendBtn(c).getAttribute('aria-disabled')).toBe('true');
  });

  it('khách gõ tiếp lúc trợ lý đang soạn: nút Gửi (đã có chữ) không disabled thật, giữ focus, báo aria-busy; bấm không gửi thêm', async () => {
    state.chat = () => new Promise(() => {});
    const c = await mount();
    await ask(c, 'Câu 1');
    typeInto(input(c), 'Câu 2');
    sendBtn(c).focus();
    expect(sendBtn(c).disabled).toBe(false);
    expect(sendBtn(c).getAttribute('aria-busy')).toBe('true');
    expect(sendBtn(c).getAttribute('aria-disabled')).toBe('true');
    click(sendBtn(c));
    await settle();
    expect(state.calls).toHaveLength(1);
    expect(document.activeElement).toBe(sendBtn(c));
    expect(input(c).value).toBe('Câu 2');
  });

  it('Enter hai lần cùng khung hình (phím giữ lặp) chỉ gửi MỘT câu hỏi, tin của bạn không nhân đôi', async () => {
    state.chat = () => new Promise(() => {});
    const c = await mount();
    typeInto(input(c), 'Giữ phím Enter');
    act(() => {
      input(c).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      input(c).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await settle();
    expect(state.calls).toHaveLength(1);
    expect(userBubbles(c, 'Giữ phím Enter')).toBe(1);
  });

  it('chạm đúp một câu gợi ý cùng khung hình chỉ gửi MỘT câu hỏi', async () => {
    state.chat = () => new Promise(() => {});
    const c = await mount();
    const suggestion = byText(c, 'button', 'Gợi ý quà tặng sống xanh')!;
    act(() => {
      suggestion.click();
      suggestion.click();
    });
    await settle();
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]!.body.message).toBe('Gợi ý quà tặng sống xanh');
  });

  it('hai câu gợi ý khác nhau cùng khung hình: chỉ câu đầu đi (một cuộc trò chuyện, một lượt trả lời tại một lúc)', async () => {
    state.chat = () => new Promise(() => {});
    const c = await mount();
    const a = byText(c, 'button', 'Gợi ý quà tặng sống xanh')!;
    const b = byText(c, 'button', 'Mình cần sản phẩm tẩy rửa nhà bếp xanh')!;
    act(() => {
      a.click();
      b.click();
    });
    await settle();
    expect(state.calls.map((x) => x.body.message)).toEqual(['Gợi ý quà tặng sống xanh']);
  });

  it('lỗi nhả khoá: câu kế tiếp gửi được, và nút Gửi hết báo bận', async () => {
    let n = 0;
    state.chat = () => {
      if (n++ === 0) throw new Error('Hết hạn mức');
      return REPLY('Ổn rồi');
    };
    const c = await mount();
    await ask(c, 'Câu 1');
    expect(sendBtn(c).hasAttribute('aria-busy')).toBe(false);
    await ask(c, 'Câu 2');
    expect(state.calls).toHaveLength(2);
    expect(c.textContent).toContain('Ổn rồi');
  });

  it('Thử lại: chạm đúp cùng khung hình chỉ gửi lại MỘT lần, không cắt hội thoại hai lần', async () => {
    let n = 0;
    state.chat = () => {
      n++;
      if (n === 1) throw new Error('Hết hạn mức');
      return new Promise(() => {});
    };
    const c = await mount();
    await ask(c, 'Xin chào');
    expect(state.calls).toHaveLength(1);
    const retry = byText(c, 'button', 'Thử lại')!;
    act(() => {
      retry.click();
      retry.click();
    });
    await settle();
    expect(state.calls).toHaveLength(2);
    expect(state.calls[1]!.body).toEqual({ message: 'Xin chào', history: [] });
    expect(userBubbles(c, 'Xin chào')).toBe(1);
  });

  it('Thử lại vẫn lỗi: nhả khoá, bấm Thử lại lần nữa gửi lần ba', async () => {
    state.chat = () => {
      throw new Error('Hết hạn mức');
    };
    const c = await mount();
    await ask(c, 'Xin chào');
    click(byText(c, 'button', 'Thử lại'));
    await settle();
    click(byText(c, 'button', 'Thử lại'));
    await settle();
    expect(state.calls).toHaveLength(3);
  });
});
