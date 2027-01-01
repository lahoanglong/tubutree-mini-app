// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { SoldExternalPanel, soldImportMessage } from './sold-external-panel';
import { answerConfirm, byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

describe('SoldExternalPanel: gian chưa từng nhập', () => {
  const ASK = { updated: 0, held: [], newShops: [{ source: 'SHOPEE', shopName: 'Gian Moi' }] };
  async function send(answer: boolean) {
    const calls = server({ post: (b) => (!b.confirmNewShop ? ASK : b.confirmJump ? { updated: 1 } : HELD) });
    const c = mount();
    typeInto([...c.querySelectorAll('input')][1]!, 'Gian Moi');
    typeInto(c.querySelector('textarea'), 'A1,90000');
    click(byText(c, 'button', 'Nhập số đã bán'));
    await flush();
    answerConfirm(answer);
    await flush();
    return { c, calls };
  }

  it('không đồng ý thì không gửi lại', async () => {
    const { c, calls } = await send(false);
    expect(calls.filter((x) => x.body)).toHaveLength(1);
    expect(c.textContent).toContain('Chưa ghi dòng nào');
  });

  it('đồng ý một lần, xác nhận số nhảy vọt sau đó không hỏi lại gian', async () => {
    const { c, calls } = await send(true);
    click(byText(c, 'button', 'Đã xem, vẫn nhập'));
    await flush();
    expect(calls.filter((x) => x.body).at(-1)!.body).toMatchObject({ confirmNewShop: true, confirmJump: true });
  });
});

// W201: nguồn số "đã bán" + nhập số từ sàn có chốt chặn bước nhảy.

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Call = { url: string; body: Record<string, unknown> | null };
function server(handlers: { post?: (body: Record<string, unknown>) => unknown; sources?: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ url, body });
      const data = init?.method === 'POST' ? handlers.post?.(body ?? {}) : handlers.sources;
      return new Response(JSON.stringify(data ?? {}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return calls;
}
const mount = () => {
  const r = render(<SoldExternalPanel />);
  mounted.push(r);
  return r.container;
};
const HELD = { updated: 0, unchanged: 0, held: [{ productId: 'p1', name: 'Nước giặt', skus: ['A1'], from: 1000, to: 90000, jump: 'UP' }] };

describe('SoldExternalPanel', () => {
  it('soldImportMessage nói rõ số ghi và số không đổi', () => {
    expect(soldImportMessage({ updated: 2, unchanged: 1 })).toBe('Đã cập nhật số đã bán từ sàn cho 2 sản phẩm, 1 sản phẩm không đổi số.');
    expect(soldImportMessage({ updated: 3 })).toBe('Đã cập nhật số đã bán từ sàn cho 3 sản phẩm.');
  });

  it('tìm theo tên: hiện tổng = app + sàn và lần sửa số sàn gần nhất (ai, từ → thành); chưa từng sửa thì nói rõ', async () => {
    const calls = server({
      sources: [
        { productId: 'p1', name: 'Nước giặt', soldApp: 12, soldExternal: 300, total: 312, lastExternalChange: { at: '2026-12-03T10:00:00.000Z', by: 'Long', from: 100, to: 300 } },
        { productId: 'p2', name: 'Nước rửa', soldApp: 0, soldExternal: 0, total: 0, lastExternalChange: null },
      ],
    });
    const c = mount();
    typeInto(c.querySelector('input'), 'giặt');
    await flush();
    const list = c.querySelector('[data-testid="sold-sources"]')!;
    expect(list.textContent).toContain('Tổng 312 = đơn trong app 12 + nhập từ sàn 300');
    expect(list.textContent).toContain('bởi Long (100 → 300)');
    expect(list.textContent).toContain('chưa từng sửa');
    expect(calls[0]!.url).toContain('/admin/products/sold-sources?q=');
  });

  it('chưa gõ đủ 2 ký tự thì không gọi máy chủ', async () => {
    const calls = server({ sources: [] });
    const c = mount();
    typeInto(c.querySelector('input'), 'g');
    await flush();
    expect(calls).toHaveLength(0);
  });

  it('nhập bình thường: gửi csv KHÔNG kèm confirmJump, báo kết quả, xoá ô nhập', async () => {
    const calls = server({ post: () => ({ updated: 2, unchanged: 1, held: [] }) });
    const c = mount();
    typeInto(c.querySelector('textarea'), 'A1,1250');
    click(byText(c, 'button', 'Nhập số đã bán'));
    await flush();
    expect(calls.find((x) => x.body)?.body).toEqual({ csv: 'A1,1250' });
    expect(c.textContent).toContain('Đã cập nhật số đã bán từ sàn cho 2 sản phẩm');
    expect(c.querySelector('textarea')!.value).toBe('');
  });

  it('có dòng nhảy vọt: hiện danh sách giữ lại, KHÔNG báo thành công; "Đã xem, vẫn nhập" gửi lại cùng csv với confirmJump', async () => {
    const calls = server({ post: (b) => (b.confirmJump ? { updated: 1, unchanged: 0, held: [] } : HELD) });
    const c = mount();
    typeInto(c.querySelector('textarea'), 'A1,90000');
    click(byText(c, 'button', 'Nhập số đã bán'));
    await flush();
    const held = c.querySelector('[data-testid="sold-held"]')!;
    expect(held.textContent).toContain('Chưa ghi dòng nào');
    expect(held.textContent).toContain('Nước giặt (A1): 1.000 → 90.000 (tăng mạnh)');
    expect(c.textContent).not.toContain('Đã cập nhật');
    expect(c.querySelector('textarea')!.value).toBe('A1,90000');

    click(byText(c, 'button', 'Đã xem, vẫn nhập'));
    await flush();
    const posts = calls.filter((x) => x.body);
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body).toEqual({ csv: 'A1,90000', confirmJump: true, expectHeld: [{ productId: 'p1', from: 1000, to: 90000 }] });
    expect(c.querySelector('[data-testid="sold-held"]')).toBeNull();
    expect(c.textContent).toContain('Đã cập nhật số đã bán từ sàn cho 1 sản phẩm');
  });

  it('sửa ô nhập sau khi bị giữ: bỏ danh sách giữ, không thể xác nhận bản cũ (tránh ghi số đã sửa nhầm)', async () => {
    const calls = server({ post: () => HELD });
    const c = mount();
    typeInto(c.querySelector('textarea'), 'A1,90000');
    click(byText(c, 'button', 'Nhập số đã bán'));
    await flush();
    expect(c.querySelector('[data-testid="sold-held"]')).not.toBeNull();
    typeInto(c.querySelector('textarea'), 'A1,9000');
    expect(c.querySelector('[data-testid="sold-held"]')).toBeNull();
    expect(byText(c, 'button', 'Đã xem, vẫn nhập')).toBeNull();
    expect(calls.filter((x) => x.body)).toHaveLength(1);
  });

  it('SKU không khớp được báo rõ, không lẫn vào "đã cập nhật"', async () => {
    server({ post: () => ({ updated: 1, unchanged: 0, held: [], unknownSkus: ['TYPO1', 'TYPO2'] }) });
    const c = mount();
    typeInto(c.querySelector('textarea'), 'A1,5\nTYPO1,9\nTYPO2,9');
    click(byText(c, 'button', 'Nhập số đã bán'));
    await flush();
    expect(c.querySelector('[data-testid="sold-unknown"]')!.textContent).toContain('2 SKU không khớp sản phẩm nào');
    expect(c.querySelector('[data-testid="sold-unknown"]')!.textContent).toContain('TYPO1, TYPO2');
  });

  it('Huỷ, sửa lại: bỏ danh sách giữ, không gửi thêm', async () => {
    const calls = server({ post: () => HELD });
    const c = mount();
    typeInto(c.querySelector('textarea'), 'A1,90000');
    click(byText(c, 'button', 'Nhập số đã bán'));
    await flush();
    click(byText(c, 'button', 'Huỷ, sửa lại'));
    await flush();
    expect(c.querySelector('[data-testid="sold-held"]')).toBeNull();
    expect(calls.filter((x) => x.body)).toHaveLength(1);
  });
});
