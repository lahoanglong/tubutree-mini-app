// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

// Cùng các ca với support-contact.spec.tsx của Mini App; email là liên kết mailto: thay cho nút sao chép.

const mocks = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  chatEnabled: false,
  support: { hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null } as unknown,
  supportError: false,
  oa: { available: false, openChat: vi.fn() },
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/use-public-config', () => ({
  usePublicConfig: () => ({ chat: { enabled: mocks.chatEnabled, hours: { start: '08:00', end: '21:00' } }, isLoaded: true }),
}));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string) => {
      if (path !== '/config/public') throw new Error(`chưa mock ${path}`);
      if (mocks.supportError) throw new Error('mạng');
      return { support: mocks.support };
    },
  },
}));
vi.mock('@/lib/platform-bridge', () => ({
  zaloOaChatUrl: () => null,
  platformBridge: {
    get oa() {
      return mocks.oa;
    },
  },
}));

import { SupportContact } from './support-contact';

let mounted: Rendered[] = [];
const mount = async (props: { orderCode?: string } = { orderCode: 'TT001' }) => {
  const r = render(<SupportContact {...props} />);
  mounted.push(r);
  await flush(5);
  return r.container;
};

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.chatEnabled = false;
  mocks.supportError = false;
  mocks.support = { hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null };
  mocks.oa = { available: false, openChat: vi.fn() };
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('SupportContact — kênh hỗ trợ', () => {
  it('chưa có OA: có hotline (tel: số gốc, hiện số dễ đọc) và email, không có nút OA', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Cần hỗ trợ?');
    expect(c.querySelector('a[href="tel:0984606774"]')?.textContent).toBe('Gọi hotline 0984 606 774');
    expect(c.querySelector(`a[href="mailto:tubutree@gmail.com?subject=${encodeURIComponent('Hỗ trợ đơn TT001')}"]`)).not.toBeNull();
    expect(byText(c, 'button', 'Zalo OA')).toBeNull();
  });

  it('email mang mã đơn ở tiêu đề thư; không có mã đơn thì mailto trơn', async () => {
    const withCode = await mount({ orderCode: 'TB 9/1' });
    expect(withCode.querySelector('a[href^="mailto:"]')!.getAttribute('href')).toBe(`mailto:tubutree@gmail.com?subject=${encodeURIComponent('Hỗ trợ đơn TB 9/1')}`);
    const plain = await mount({});
    expect(plain.querySelector('a[href="mailto:tubutree@gmail.com"]')).not.toBeNull();
  });

  it('tổng đài số liền 18001234: hiện "1800 1234" nhưng tel: giữ số gốc', async () => {
    mocks.support = { hotline: '18001234', email: null, zaloOaName: null };
    const c = await mount();
    const a = c.querySelector('a[href^="tel:"]')!;
    expect(a.getAttribute('href')).toBe('tel:18001234');
    expect(a.textContent).toBe('Gọi hotline 1800 1234');
  });

  it('có OA: nút nhắn Zalo OA kèm mã đơn, hotline vẫn hiện', async () => {
    mocks.oa.available = true;
    const c = await mount();
    click(byText(c, 'button', 'Nhắn Zalo OA'));
    expect(mocks.oa.openChat).toHaveBeenCalledWith('Hỗ trợ đơn TT001');
    await flush(2);
    expect(c.querySelector('a[href^="tel:"]')).not.toBeNull();
  });

  it('admin để trống hết và không có OA: khối không gắn đơn thì ẩn, khối của đơn còn đường Zalo', async () => {
    mocks.support = { hotline: null, email: null, zaloOaName: null };
    expect((await mount({})).textContent).toBe('');
    expect((await mount()).querySelector('[data-testid="guest-support-zalo"]')).not.toBeNull();
  });

  it('không đọc được cấu hình: rơi về hotline/email mặc định', async () => {
    mocks.supportError = true;
    const c = await mount();
    expect(c.querySelector('a[href="tel:0984606774"]')).not.toBeNull();
    expect(c.querySelector('a[href^="mailto:tubutree@gmail.com"]')).not.toBeNull();
  });

  describe('chat với Tubu Tree', () => {
    it('chat bật và đã đăng nhập: nút dẫn tới /ho-tro/chat?order=<mã đơn>, không còn nút OA', async () => {
      mocks.chatEnabled = true;
      mocks.oa.available = true;
      const c = await mount();
      expect(c.querySelector('a[href="/ho-tro/chat?order=TT001"]')?.textContent).toBe('Chat với Tubu Tree');
      expect(byText(c, 'button', 'Zalo OA')).toBeNull();
      expect(c.querySelector('a[href^="tel:"]')).not.toBeNull();
    });

    it('không có mã đơn: dẫn tới /ho-tro/chat', async () => {
      mocks.chatEnabled = true;
      const c = await mount({});
      expect(c.querySelector('a[href="/ho-tro/chat"]')).not.toBeNull();
    });

    it('chat tắt: giữ OA và hotline như cũ, không có nút chat', async () => {
      mocks.oa.available = true;
      const c = await mount();
      expect(byText(c, 'button', 'Nhắn Zalo OA')).not.toBeNull();
      expect(c.querySelector('a[href^="tel:"]')).not.toBeNull();
      expect(c.textContent).not.toContain('Chat với Tubu Tree');
    });

    it('chat bật nhưng chưa đăng nhập: giữ OA và hotline, thêm lời mời đăng nhập quay lại đúng chat của đơn', async () => {
      mocks.chatEnabled = true;
      mocks.oa.available = true;
      mocks.phase = 'guest';
      const c = await mount();
      expect(byText(c, 'button', 'Nhắn Zalo OA')).not.toBeNull();
      expect(c.querySelector('a[href^="tel:"]')).not.toBeNull();
      expect(c.querySelector('a[href^="/dang-nhap"]')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fho-tro%2Fchat%3Forder%3DTT001');
      expect(c.querySelector('a[href^="/dang-nhap"]')?.textContent).toBe('Đăng nhập để chat với Tubu Tree');
    });

    it('đang khôi phục phiên: không có nút chat lẫn lời mời, chỉ OA và hotline', async () => {
      mocks.chatEnabled = true;
      mocks.oa.available = true;
      mocks.phase = 'loading';
      const c = await mount();
      expect(byText(c, 'button', 'Nhắn Zalo OA')).not.toBeNull();
      expect(c.textContent).not.toMatch(/chat với Tubu Tree/i);
    });
  });

  describe('vùng có tên và số đều', () => {
    it('khối là một vùng (region) lấy tên từ dòng tiêu đề "Cần hỗ trợ?" qua aria-labelledby', async () => {
      const c = await mount();
      const region = c.querySelector('[role="region"]')!;
      const titleId = region.getAttribute('aria-labelledby')!;
      expect(titleId).toBeTruthy();
      const title = document.getElementById(titleId)!;
      expect(title.textContent).toBe('Cần hỗ trợ?');
      // Không bọc thêm phần tử: dòng tiêu đề vẫn là con trực tiếp của khối, cùng cấp với các nút.
      expect(title.parentElement).toBe(region);
    });

    it('hai khối cùng trang có hai id tiêu đề khác nhau, mỗi vùng trỏ đúng tiêu đề của mình', async () => {
      const r = render(
        <>
          <SupportContact orderCode="TT001" />
          <SupportContact orderCode="TT002" />
        </>,
      );
      mounted.push(r);
      await flush(5);
      const regions = Array.from(r.container.querySelectorAll('[role="region"]'));
      expect(regions).toHaveLength(2);
      const ids = regions.map((x) => x.getAttribute('aria-labelledby'));
      expect(new Set(ids).size).toBe(2);
      regions.forEach((region, i) => expect(region.contains(document.getElementById(ids[i]!))).toBe(true));
    });

    it('khối ẩn thì không còn vùng nào', async () => {
      mocks.support = { hotline: null, email: null, zaloOaName: null };
      const c = await mount({});
      expect(c.querySelector('[role="region"]')).toBeNull();
    });

    it('liên kết hotline dùng số đều (tabular-nums); liên kết email thì không', async () => {
      const c = await mount();
      expect((c.querySelector('a[href^="tel:"]') as HTMLElement).style.fontVariantNumeric).toBe('tabular-nums');
      expect((c.querySelector('a[href^="mailto:"]') as HTMLElement).style.fontVariantNumeric).toBe('');
    });
  });

  describe('chi tiết đơn luôn có đường nhắn Zalo', () => {
    it.each([
      ['chat bật, đã đăng nhập, có OA', true, true],
      ['chat bật, đã đăng nhập, chưa có OA', true, false],
      ['chat tắt, chưa có OA', false, false],
    ])('%s: đúng một liên kết Zalo của đơn, hotline vẫn còn', async (_n, chat, oa) => {
      mocks.chatEnabled = chat;
      mocks.oa = { available: oa, openChat: vi.fn() };
      const c = await mount();
      expect(c.querySelectorAll('[data-testid="guest-support-zalo"]')).toHaveLength(1);
      expect(byText(c, 'button', 'Zalo OA')).toBeNull();
      expect(c.querySelector('a[href^="tel:"]')).not.toBeNull();
    });

    it('không có mã đơn (yêu cầu đổi rác): không thêm liên kết Zalo', async () => {
      const c = await mount({});
      expect(c.querySelector('[data-testid="guest-support-zalo"]')).toBeNull();
    });
  });

  describe('nút nhắn Zalo OA đang mở', () => {
    it('hai cú bấm cùng nhịp khi OA còn đang mở chỉ mở một lần; nút báo bận tới khi xong, rồi bấm lại được', async () => {
      let finish!: () => void;
      mocks.oa.available = true;
      mocks.oa.openChat.mockReturnValueOnce(new Promise<void>((r) => (finish = r)));
      const c = await mount();
      const btn = byText(c, 'button', 'Nhắn Zalo OA') as HTMLButtonElement;
      expect(btn.hasAttribute('aria-busy')).toBe(false);
      act(() => {
        btn.click();
        btn.click();
      });
      expect(mocks.oa.openChat).toHaveBeenCalledTimes(1);
      expect(btn.getAttribute('aria-busy')).toBe('true');
      expect(btn.disabled).toBe(false);
      finish();
      await flush(3);
      expect(btn.hasAttribute('aria-busy')).toBe(false);
      click(btn);
      expect(mocks.oa.openChat).toHaveBeenCalledTimes(2);
      await flush(2);
    });
  });
});

describe('SupportContact zaloOnly — nút nhắn Zalo ở Trang chủ', () => {
  const mountZalo = async () => {
    const r = render(<SupportContact zaloOnly />);
    mounted.push(r);
    await flush(5);
    return r.container;
  };

  it('chỉ một nút Zalo, kể cả khi chat trong web đang bật; chạm thì mở chat OA', async () => {
    mocks.oa = { available: true, openChat: vi.fn() };
    mocks.chatEnabled = true;
    const c = await mountZalo();
    const controls = Array.from(c.querySelectorAll<HTMLElement>('button, a'));
    expect(controls.map((b) => b.textContent)).toEqual(['Nhắn Zalo']);
    expect(c.textContent).toBe('Nhắn Zalo');
    click(controls[0]!);
    await flush(2);
    expect(mocks.oa.openChat).toHaveBeenCalledTimes(1);
  });

  it('chưa có OA: liên kết mở số Zalo của Tubu ở thẻ mới', async () => {
    const c = await mountZalo();
    const link = c.querySelector('a')!;
    expect(link.textContent).toBe('Nhắn Zalo');
    expect(link.getAttribute('href')).toBe('https://zalo.me/0899149229');
    expect(link.getAttribute('target')).toBe('_blank');
  });
});
