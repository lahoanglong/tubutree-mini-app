// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LegalPagesCard } from './legal-pages-card';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import { LEGAL_SLUGS } from '@/lib/legal';
import type { ConfigRow } from '@/lib/admin-client';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

const ROWS: ConfigRow[] = LEGAL_SLUGS.map((s) => ({ key: `legal.${s}`, value: s === 'doi-tra' ? '# Đổi trả\n\n- 7 ngày' : '', description: null, category: 'legal' }));

function setup(put: { status?: number; body: unknown } = { body: { ok: true } }) {
  const puts: { key: string; value: unknown }[] = [];
  const api = mockFetch({
    '/admin/config': (init) => {
      if (init?.method === 'PUT') puts.push(JSON.parse(String(init.body)));
      return put;
    },
  });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  mounted = render(<LegalPagesCard rows={ROWS} />);
  const c = mounted.container;
  const doc = (slug: string) => c.querySelector<HTMLElement>(`[data-legal="${slug}"]`)!;
  return { puts, c, doc, head: (slug: string) => doc(slug).querySelector<HTMLButtonElement>('button[aria-expanded]')! };
}

describe('LegalPagesCard', () => {
  it('đủ tám chính sách, gập sẵn; tiêu đề nói bài nào đã soạn, bài nào khách còn thấy bản nháp', () => {
    const { c, doc, head } = setup();
    expect([...c.querySelectorAll('[data-legal]')].map((e) => e.getAttribute('data-legal'))).toEqual([...LEGAL_SLUGS]);
    for (const s of LEGAL_SLUGS) {
      expect(head(s).getAttribute('aria-expanded')).toBe('false');
      expect(doc(s).querySelector('textarea')!.closest('[hidden]')).not.toBeNull();
      expect(head(s).textContent).toContain(s === 'doi-tra' ? 'Đã soạn' : 'Bản nháp');
    }
    expect(doc('gia').textContent).toContain('Để trống thì khách thấy bản nháp có sẵn');
  });

  it('gõ tiếp trong lúc đang lưu: lưu xong vẫn giữ phần gõ thêm', async () => {
    let finish!: () => void;
    const saved = new Promise<void>((r) => (finish = r));
    vi.stubGlobal('fetch', vi.fn(async () => {
      await saved;
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    mounted = render(<LegalPagesCard rows={ROWS} />);
    const d = mounted.container.querySelector<HTMLElement>('[data-legal="gia"]')!;
    click(d.querySelector('button[aria-expanded]'));
    typeInto(d.querySelector('textarea'), 'Giá');
    click(byText(d, 'button', 'Lưu'));
    await flush();
    typeInto(d.querySelector('textarea'), 'Giá mới');
    finish();
    await flush();
    expect(d.textContent).toContain('Đã lưu.');
    expect(d.querySelector('textarea')!.value).toBe('Giá mới');
  });

  it('mở một bài: xem trước dựng markdown, link trang khách đúng đường dẫn, Lưu gửi đúng khoá', async () => {
    const { doc, head, puts } = setup();
    click(head('doi-tra'));
    const d = doc('doi-tra');
    expect(d.querySelector('textarea')!.closest('[hidden]')).toBeNull();
    expect(d.querySelector('a')!.getAttribute('href')).toBe('/chinh-sach/doi-tra');
    click(byText(d, 'button', 'Xem trước'));
    expect(d.querySelector('[data-legal-preview] h2, [data-legal-preview] h3')!.textContent).toContain('Đổi trả');
    expect(d.querySelector('[data-legal-preview] li')!.textContent).toContain('7 ngày');
    click(byText(d, 'button', 'Quay lại soạn'));
    typeInto(d.querySelector('textarea'), '# Đổi trả\n\n- 14 ngày');
    click(byText(d, 'button', 'Lưu'));
    await flush();
    expect(puts).toEqual([{ key: 'legal.doi-tra', value: '# Đổi trả\n\n- 14 ngày' }]);
    expect(d.textContent).toContain('Đã lưu.');
  });

  it('đang sửa dở mà gập lại: tiêu đề ghi "Chưa lưu", mở ra vẫn còn chữ', () => {
    const { doc, head } = setup();
    click(head('gia'));
    typeInto(doc('gia').querySelector('textarea'), 'Giá mới');
    click(head('gia'));
    expect(head('gia').textContent).toContain('Chưa lưu');
    click(head('gia'));
    expect(doc('gia').querySelector('textarea')!.value).toBe('Giá mới');
  });

  it('lưu lỗi: báo lỗi của API ngay trong bài đó', async () => {
    const { doc, head } = setup({ status: 400, body: { message: 'Bài quá dài.' } });
    click(head('gia'));
    typeInto(doc('gia').querySelector('textarea'), 'Giá mới');
    click(byText(doc('gia'), 'button', 'Lưu'));
    await flush();
    expect(doc('gia').querySelector('[role="alert"]')!.textContent).toContain('Bài quá dài.');
  });
});
