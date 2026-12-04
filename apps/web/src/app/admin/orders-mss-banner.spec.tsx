// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { OrdersMssBanner } from './orders-mss-banner';

let mounted: Rendered | null = null;
const mount = (url: string | null | undefined) => {
  mounted = render(<OrdersMssBanner url={url} />);
  return mounted.container;
};
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('OrdersMssBanner (W323)', () => {
  it('https hợp lệ: có dòng báo đúng chữ và nút "Mở MSS" mở tab mới an toàn (target=_blank, rel=noopener)', () => {
    const c = mount('https://mss.example.com/orders');
    const note = c.querySelector('[data-testid="orders-mss-banner"]')!;
    expect(note.textContent).toContain('Quản lý đơn đang chuyển dần sang MSS (lọc nhanh Web, Mini App, Zalo, Shopee). Màn này vẫn dùng bình thường.');
    const a = note.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://mss.example.com/orders');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener');
    expect(a.textContent).toContain('Mở MSS');
    expect(a.textContent).toContain('mở tab mới');
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c, { links: true })).toEqual([]);
  });

  it('cờ tắt hoặc chưa cấu hình (url null/undefined/rỗng) thì không vẽ gì', () => {
    for (const url of [null, undefined, '', '   ']) {
      const c = mount(url);
      expect(c.innerHTML, String(url)).toBe('');
      mounted?.unmount();
    }
    mounted = null;
  });

  it('http, chuỗi lạ, javascript:, có tài khoản hoặc khoảng trắng thì không vẽ gì', () => {
    for (const url of ['http://mss.example.com/orders', 'mss.example.com', 'javascript:alert(1)', 'ftp://mss.example.com', 'https://u:p@mss.example.com', 'https://mss .example.com']) {
      const c = mount(url);
      expect(c.innerHTML, url).toBe('');
      mounted?.unmount();
    }
    mounted = null;
  });

  it('không thêm lời gọi API nào: thành phần không có import, không useQuery/fetch/coreHttp; đường dẫn đến từ cấu hình công khai mà trang admin đã đọc sẵn', () => {
    const src = readFileSync(resolve(__dirname, 'orders-mss-banner.tsx'), 'utf8');
    expect(src).not.toMatch(/^import /m);
    expect(src).not.toMatch(/useQuery|useMutation|fetch\(|coreHttp|usePublicConfig/);
    const page = readFileSync(resolve(__dirname, 'page.tsx'), 'utf8');
    expect(page).toContain("<OrdersMssBanner url={publicCfg.adminOrdersMssUrl} />");
    expect(page.match(/const publicCfg = usePublicConfig\(/g)).toHaveLength(1);
  });
});
