// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, render, type Rendered } from '@/test-utils/dom';
import { CONFIG_SECTIONS, ConfigToc } from './config-toc';

let mounted: Rendered | null = null;
const scrolled: string[] = [];
const rafs: FrameRequestCallback[] = [];
beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.id);
  };
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    cb(0);
    return rafs.push(cb);
  });
  window.history.replaceState(null, '', '/admin?tab=config');
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.innerHTML = '';
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  vi.restoreAllMocks();
});

const mount = (onOpenTechnical = vi.fn()) => {
  mounted = render(
    <div>
      <ConfigToc onOpenTechnical={onOpenTechnical} />
      {CONFIG_SECTIONS.map((s) => (
        <div key={s.id} id={s.id} />
      ))}
    </div>,
  );
  return { c: mounted.container, onOpenTechnical };
};

describe('ConfigToc (R70)', () => {
  it('5 mục theo thứ tự, mỗi mục là link #anchor cao 44px ở điện thoại', () => {
    const { c } = mount();
    const links = [...c.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Mục lục Cấu hình"] a')];
    expect(links.map((a) => a.textContent)).toEqual(['Bật/tắt tính năng', 'Thông tin cửa hàng', 'Luật đối tác', 'Điểm Xanh', 'Cài đặt kỹ thuật']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#bat-tat-tinh-nang', '#thong-tin-cua-hang', '#luat-doi-tac', '#diem-xanh', '#cai-dat-ky-thuat']);
    for (const a of links) expect(a.className).toContain('min-h-[44px]');
  });

  it('bấm mục thì cuộn tới thẻ, ghi #anchor vào URL, giữ ?tab=config', () => {
    const { c, onOpenTechnical } = mount();
    click(c.querySelector('a[href="#diem-xanh"]'));
    expect(scrolled).toEqual(['diem-xanh']);
    expect(window.location.search).toBe('?tab=config');
    expect(window.location.hash).toBe('#diem-xanh');
    expect(onOpenTechnical).not.toHaveBeenCalled();
  });

  it('bấm mục thì tiêu điểm chuyển vào thẻ đích (tabindex -1), không ở lại link mục lục', () => {
    const { c } = mount();
    const link = c.querySelector<HTMLAnchorElement>('a[href="#luat-doi-tac"]')!;
    link.focus();
    click(link);
    const target = document.getElementById('luat-doi-tac')!;
    expect(target.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(target);
  });

  it('bấm "Cài đặt kỹ thuật" thì mở khối gập rồi cuộn tới nó', () => {
    const { c, onOpenTechnical } = mount();
    click(c.querySelector('a[href="#cai-dat-ky-thuat"]'));
    expect(onOpenTechnical).toHaveBeenCalledTimes(1);
    expect(scrolled).toEqual(['cai-dat-ky-thuat']);
  });

  it('mở trang có #bat-tat-tinh-nang: cuộn tới thẻ, không mở khối kỹ thuật', () => {
    window.history.replaceState(null, '', '/admin?tab=config#bat-tat-tinh-nang');
    const { onOpenTechnical } = mount();
    expect(scrolled).toEqual(['bat-tat-tinh-nang']);
    expect(onOpenTechnical).not.toHaveBeenCalled();
  });

  it('mở trang có #cai-dat-ky-thuat: mở khối gập rồi cuộn', () => {
    window.history.replaceState(null, '', '/admin?tab=config#cai-dat-ky-thuat');
    const { onOpenTechnical } = mount();
    expect(onOpenTechnical).toHaveBeenCalledTimes(1);
    expect(scrolled).toEqual(['cai-dat-ky-thuat']);
  });

  it('mở trang có #anchor khi cấu hình chưa về: chờ ready rồi mới cuộn', () => {
    window.history.replaceState(null, '', '/admin?tab=config#luat-doi-tac');
    const tree = (ready: boolean) => (
      <div>
        <ConfigToc onOpenTechnical={vi.fn()} ready={ready} />
        {CONFIG_SECTIONS.map((s) => (
          <div key={s.id} id={s.id} />
        ))}
      </div>
    );
    const client = new QueryClient();
    const r = render(tree(false), client);
    mounted = r;
    expect(scrolled).toEqual([]);
    act(() => r.root.render(<QueryClientProvider client={client}>{tree(true)}</QueryClientProvider>));
    expect(scrolled).toEqual(['luat-doi-tac']);
  });

  it('hash lạ hoặc không có: không cuộn', () => {
    window.history.replaceState(null, '', '/admin?tab=config#khong-co');
    mount();
    expect(scrolled).toEqual([]);
  });

  it('đổi hash khi đang xem (hashchange) thì cuộn tới thẻ mới', () => {
    mount();
    act(() => {
      window.history.replaceState(null, '', '/admin?tab=config#luat-doi-tac');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(scrolled).toEqual(['luat-doi-tac']);
  });
});
