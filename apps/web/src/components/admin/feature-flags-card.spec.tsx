// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { FeatureFlagsCard } from './feature-flags-card';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import type { ConfigRow } from '@/lib/admin-client';
import { FEATURE_FLAGS, FLAG_GROUPS } from '@/lib/admin-feature-flags';
import { createQueryClient } from '@/lib/query-client';

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0], client?: Parameters<typeof render>[1]) => {
  const r = render(ui, client);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const sw = (root: ParentNode, label: string) => root.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`)!;
const rows = (over: Record<string, unknown> = {}): ConfigRow[] =>
  Object.entries(over).map(([key, value]) => ({ key, value, description: null, category: key.split('.')[0]! }));

function setup(configRows: ConfigRow[], put?: { status?: number; body: unknown }) {
  const puts: { key: string; value: unknown }[] = [];
  const api = mockFetch({
    '/admin/config': (init) => {
      if (init?.method === 'PUT') puts.push(JSON.parse(String(init.body)));
      return put ?? { body: { ok: true } };
    },
  });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  return { puts, ...mount(<FeatureFlagsCard rows={configRows} />) };
}

describe('FeatureFlagsCard', () => {
  it('liệt kê đủ các cờ với trạng thái; khoá chưa có dòng dùng giá trị mặc định', () => {
    const { container } = setup(rows({ 'chat.enabled': true }));
    expect(container.querySelectorAll('button[role="switch"]')).toHaveLength(FEATURE_FLAGS.length - 1);
    expect(container.querySelector('[data-flag="chat.enabled"]')!.textContent).toContain('Đang bật');
    expect(sw(container, 'Đổi rác lấy quà').getAttribute('aria-checked')).toBe('false');
    expect(sw(container, 'Bắt duyệt gian hàng CTV trước khi hiện').getAttribute('aria-checked')).toBe('true');
    for (const k of ['loyalty.marketplace_claim_enabled', 'pancake.external_lookup_enabled', 'pancake.external_poll_enabled', 'loyalty.chat_order_points_enabled', 'loyalty.pos_credit_enabled', 'waste.enabled', 'chat.enabled', 'storefront.require_approval', 'community.public_preview', 'notify.order_email_fallback_enabled', 'orders.customer_self_edit_enabled']) {
      expect(FEATURE_FLAGS.some((f) => f.key === k)).toBe(true);
    }
  });

  it('auth.zalo_link_public (w80-01): có công tắc, mặc định tắt khi chưa có dòng, khớp mặc định trong mã của API', () => {
    const flag = FEATURE_FLAGS.find((f) => f.key === 'auth.zalo_link_public');
    expect(flag).toBeDefined();
    expect(flag!.fallback).toBe(false);
    const { container } = setup([]);
    expect(sw(container, flag!.label).getAttribute('aria-checked')).toBe('false');
  });

  it('auth.login_zalo_first (w299): có công tắc, mặc định tắt khi chưa có dòng, khớp mặc định trong mã của API', () => {
    const flag = FEATURE_FLAGS.find((f) => f.key === 'auth.login_zalo_first');
    expect(flag).toBeDefined();
    expect(flag!.fallback).toBe(false);
    const { container } = setup([]);
    expect(sw(container, flag!.label).getAttribute('aria-checked')).toBe('false');
  });

  it('loyalty.marketplace_claim_guest_enabled (R62b): có công tắc, mặc định bật khi chưa có dòng, khớp mặc định trong mã của API', () => {
    const flag = FEATURE_FLAGS.find((f) => f.key === 'loyalty.marketplace_claim_guest_enabled');
    expect(flag).toBeDefined();
    expect(flag!.fallback).toBe(true);
    const { container } = setup([]);
    expect(sw(container, flag!.label).getAttribute('aria-checked')).toBe('true');
  });

  it('loyalty.marketplace_claim_guest_masked_photo_enabled (R66): có công tắc, mặc định TẮT khi chưa có dòng, khớp mặc định trong mã của API', () => {
    const flag = FEATURE_FLAGS.find((f) => f.key === 'loyalty.marketplace_claim_guest_masked_photo_enabled');
    expect(flag).toBeDefined();
    expect(flag!.fallback).toBe(false);
    const { container } = setup([]);
    expect(sw(container, flag!.label).getAttribute('aria-checked')).toBe('false');
  });

  it('loyalty.goodwill_oa_enabled (w81-06): có công tắc, mặc định bật khi chưa có dòng, khớp mặc định trong mã của API', () => {
    const flag = FEATURE_FLAGS.find((f) => f.key === 'loyalty.goodwill_oa_enabled');
    expect(flag).toBeDefined();
    expect(flag!.fallback).toBe(true);
    const { container } = setup([]);
    expect(sw(container, flag!.label).getAttribute('aria-checked')).toBe('true');
  });

  it('web.guest_checkout_enabled: có công tắc, mặc định tắt (khoá chưa có dòng), bật hỏi xác nhận rồi PUT đúng boolean true', async () => {
    const flag = FEATURE_FLAGS.find((f) => f.key === 'web.guest_checkout_enabled');
    expect(flag).toBeDefined();
    expect(flag!.fallback).toBe(false);
    expect(flag!.manageIn).toBeUndefined();
    const { container, puts } = setup([]);
    const toggle = sw(container, flag!.label);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    click(toggle);
    await flush();
    expect(confirmDialog()!.textContent).toContain(flag!.onWarning!);
    expect(puts).toEqual([]);
    answerConfirm(true);
    await flush();
    expect(puts).toEqual([{ key: 'web.guest_checkout_enabled', value: true }]);
  });

  it('bấm công tắc hỏi xác nhận rồi PUT boolean đúng khoá, kể cả khoá chưa có dòng', async () => {
    const { container, puts } = setup([]);
    click(sw(container, 'Đổi rác lấy quà'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('Bật "Đổi rác lấy quà"?');
    expect(puts).toEqual([]);
    answerConfirm(true);
    await flush();
    expect(puts).toEqual([{ key: 'waste.enabled', value: true }]);
    expect(container.textContent).toContain('Đã lưu.');
  });

  it('huỷ ở hộp xác nhận thì không lưu', async () => {
    const { container, puts } = setup(rows({ 'waste.enabled': true }));
    click(sw(container, 'Đổi rác lấy quà'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('Tắt "Đổi rác lấy quà"?');
    answerConfirm(false);
    await flush();
    expect(puts).toEqual([]);
  });

  it('huỷ ở hộp xác nhận: không có mutation nào chạy nên khoá admin khác không bị làm cũ; xác nhận thì có (R-188)', async () => {
    const client = createQueryClient();
    client.setQueryData(['admin-users', 1], { name: 'cũ' });
    const api = mockFetch({ '/admin/config': () => ({ body: { ok: true } }) });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<FeatureFlagsCard rows={rows({ 'waste.enabled': true })} />, client);
    click(sw(container, 'Đổi rác lấy quà'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    expect(client.getQueryState(['admin-users', 1])?.isInvalidated).toBe(false);
    click(sw(container, 'Đổi rác lấy quà'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(client.getQueryState(['admin-users', 1])?.isInvalidated).toBe(true);
  });

  it('API từ chối: hiện lỗi của API ngay dưới cờ đó', async () => {
    const { container } = setup([], { status: 400, body: { message: 'Không lưu được cờ này.' } });
    click(sw(container, 'Đổi rác lấy quà'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(container.querySelector('[data-flag="waste.enabled"] [role="alert"]')!.textContent).toContain('Không lưu được cờ này.');
  });

  it('cờ chat không có công tắc: hiện trạng thái và nút mở tab Chat CSKH', () => {
    const onOpen = vi.fn();
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<FeatureFlagsCard rows={rows({ 'chat.enabled': false })} onOpenSupportChat={onOpen} />);
    const li = container.querySelector('[data-flag="chat.enabled"]')!;
    expect(li.querySelector('[role="switch"]')).toBeNull();
    expect(li.textContent).toContain('Đang tắt');
    click(byText(li, 'button', 'Bật/tắt ở Chat CSKH'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('hộp xác nhận cờ đảo nói đúng hệ quả từng chiều', async () => {
    const on = setup(rows({ 'storefront.require_approval': true }));
    click(sw(on.container, 'Bắt duyệt gian hàng CTV trước khi hiện'));
    await flush();
    const off = confirmDialog()!.textContent!;
    expect(off).toContain('chưa duyệt sẽ hiện công khai ngay');
    expect(off).not.toContain('ngừng với khách');
    answerConfirm(false);
    await flush();
    on.unmount();

    const back = setup(rows({ 'storefront.require_approval': false }));
    click(sw(back.container, 'Bắt duyệt gian hàng CTV trước khi hiện'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('chưa được duyệt sẽ bị ẩn khỏi khách ngay');
    answerConfirm(false);
  });

  it('bật cờ Pancake/đơn sàn có cảnh báo điều kiện và không hứa nhận điểm ngay; tắt cờ đơn sàn nói rõ yêu cầu đang chờ', async () => {
    const a = setup(rows({ 'pancake.external_poll_enabled': false }));
    click(sw(a.container, 'Tự kéo đơn sàn từ Pancake định kỳ'));
    await flush();
    const t = confirmDialog()!.textContent!;
    expect(t).toContain('Pancake đã gửi đơn về Tubu thành công');
    expect(t).not.toContain('nhận điểm ngay');
    answerConfirm(false);
    await flush();
    a.unmount();

    const b = setup(rows({ 'loyalty.marketplace_claim_enabled': true }));
    click(sw(b.container, 'Khách nhập mã đơn sàn để nhận điểm'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('đang chờ cộng điểm sẽ đứng yên');
    answerConfirm(false);
  });
});

describe('FeatureFlagsCard: lọc và đếm (R70)', () => {
  const flagKeys = (root: ParentNode) => [...root.querySelectorAll('[data-flag]')].map((e) => e.getAttribute('data-flag'));
  const input = (root: ParentNode) => root.querySelector<HTMLInputElement>('input[aria-label="Lọc tính năng"]');

  const onlyOn = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) => b.textContent!.startsWith('Đang bật ('))!;

  it('bấm "Đang bật (n)": chỉ còn cờ đang bật, nhóm mở sẵn; bấm lần nữa thì về đủ cờ, gập lại', () => {
    const { container } = setup(rows({ 'waste.enabled': true, 'storefront.require_approval': false }));
    const expected = FEATURE_FLAGS.filter((f) => (f.key === 'waste.enabled' ? true : f.key === 'storefront.require_approval' ? false : f.fallback)).map((f) => f.key);
    click(onlyOn(container));
    expect(onlyOn(container).getAttribute('aria-pressed')).toBe('true');
    expect([...flagKeys(container)].sort()).toEqual([...expected].sort());
    expect(container.querySelector('[data-flag="waste.enabled"]')!.closest('[hidden]')).toBeNull();
    click(onlyOn(container));
    expect(flagKeys(container)).toHaveLength(FEATURE_FLAGS.length);
    expect(container.querySelector('[data-flag="waste.enabled"]')!.closest('[hidden]')).not.toBeNull();
  });

  it('đang lọc "Đang bật" mà tắt một cờ: cờ đó còn trên màn để bật lại, số đếm giảm', async () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/config': { body: { ok: true } } }).fn));
    const client = createQueryClient();
    const r = mount(<FeatureFlagsCard rows={rows({ 'waste.enabled': true })} />, client);
    const before = onlyOn(r.container).textContent;
    click(onlyOn(r.container));
    click(sw(r.container, 'Đổi rác lấy quà'));
    await flush();
    answerConfirm(true);
    await flush();
    act(() => r.root.render(<QueryClientProvider client={client}><FeatureFlagsCard rows={rows({ 'waste.enabled': false })} /></QueryClientProvider>));
    expect(sw(r.container, 'Đổi rác lấy quà').getAttribute('aria-checked')).toBe('false');
    expect(onlyOn(r.container).textContent).not.toBe(before);
  });

  it('đang lọc "Đang bật" mà một cờ được bật ở tab khác: cờ đó vào danh sách luôn', () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({}).fn));
    const client = createQueryClient();
    const r = mount(<FeatureFlagsCard rows={rows({ 'waste.enabled': false })} />, client);
    click(onlyOn(r.container));
    expect(flagKeys(r.container)).not.toContain('waste.enabled');
    act(() => r.root.render(<QueryClientProvider client={client}><FeatureFlagsCard rows={rows({ 'waste.enabled': true })} /></QueryClientProvider>));
    expect(flagKeys(r.container)).toContain('waste.enabled');
  });

  it('chưa tải xong cấu hình: nút "Đang bật" khoá, không ghi số đoán', () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({}).fn));
    const { container } = mount(<FeatureFlagsCard rows={undefined} />);
    const b = [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((x) => x.textContent === 'Đang bật')!;
    expect(b.disabled).toBe(true);
  });

  it('tên khoá không nằm trong câu mô tả, chỉ hiện khi mở chi tiết', () => {
    const { container } = setup(rows({}));
    const li = container.querySelector('[data-flag="perf.rum_enabled"]')!;
    expect(li.textContent).not.toContain('perf.');
    const more = li.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(more.className).toContain('min-h-[44px]');
    click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(li.textContent).toContain('perf.rum_enabled');
    expect(li.textContent).toContain('perf.rum_sample_pct');
  });

  it('gõ đúng tên khoá phụ thuộc cũng ra cờ, và mở sẵn chi tiết để thấy vì sao khớp', () => {
    const { container } = setup(rows({}));
    typeInto(input(container), 'perf.rum_sample_pct');
    expect(flagKeys(container)).toEqual(['perf.rum_enabled']);
    expect(container.querySelector('[data-flag="perf.rum_enabled"]')!.textContent).toContain('perf.rum_sample_pct');
  });

  it('không câu mô tả nào chứa tên khoá cấu hình', () => {
    const keyLike = /\b[a-z0-9_]+(?:\.[a-z0-9_]+)*\.[a-z0-9]*_[a-z0-9_*]+/;
    expect(FEATURE_FLAGS.filter((f) => keyLike.test(f.description) || FEATURE_FLAGS.some((o) => f.description.includes(o.key))).map((f) => f.key)).toEqual([]);
  });

  it('nút lọc ghi số cờ đang bật, tính cả cờ mặc định bật khi chưa có dòng', () => {
    const { container } = setup(rows({ 'chat.enabled': true, 'waste.enabled': false }));
    const expectedOn = FEATURE_FLAGS.filter((f) => {
      const row = f.key === 'chat.enabled' ? true : f.key === 'waste.enabled' ? false : f.fallback;
      return row === true;
    }).length;
    expect(onlyOn(container).textContent).toBe(`Đang bật (${expectedOn})`);
    expect(container.querySelector('[data-flags-count]')).toBeNull();
  });

  it('ô lọc cao 44px; gõ theo tên (không dấu cũng được) chỉ giữ cờ khớp, không gọi API', () => {
    const { container } = setup(rows({}));
    const fetchSpy = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(input(container)!.className).toContain('min-h-[44px]');
    typeInto(input(container), 'dap nhan');
    const expected = FEATURE_FLAGS.filter((f) => `${f.label} ${f.description} ${f.key}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().includes('dap nhan')).map((f) => f.key);
    expect([...flagKeys(container)].sort()).toEqual([...expected].sort());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('lọc theo khoá cờ: gõ "chat.enabled" ra đúng cờ đó và đếm "Hiện 1"', () => {
    const { container } = setup(rows({}));
    typeInto(input(container), 'chat.enabled');
    expect(flagKeys(container)).toContain('chat.enabled');
    expect(container.querySelector('[data-flags-count]')!.textContent).toContain(`Hiện ${flagKeys(container).length}`);
  });

  it('dòng đếm không phải vùng role=status (khỏi đọc lại sau mỗi phím); chỉ câu "không khớp" là status', () => {
    const { container } = setup(rows({}));
    typeInto(input(container), 'chat');
    expect(container.querySelector('[data-flags-count]')!.getAttribute('role')).toBeNull();
    typeInto(input(container), 'zzzkhongco');
    expect(container.querySelector('[role="status"]')!.textContent).toContain('Không có tính năng nào khớp');
  });

  it('lưu cờ lỗi rồi gõ lọc làm cờ đó ẩn: lỗi vẫn hiện, kèm tên cờ', async () => {
    const { container } = setup(rows({}), { status: 500, body: { message: 'Máy chủ lỗi' } });
    const target = FEATURE_FLAGS.find((f) => !f.manageIn)!;
    click(sw(container, target.label));
    await answerConfirm(true);
    await flush();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    typeInto(input(container), 'zzzkhongco');
    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain(target.label);
  });

  it('không khớp gì: báo rõ, không còn công tắc; xoá ô lọc thì đủ cờ trở lại', () => {
    const { container } = setup(rows({}));
    typeInto(input(container), 'zzzkhongco');
    expect(container.querySelectorAll('button[role="switch"]')).toHaveLength(0);
    expect(container.textContent).toContain('Không có tính năng nào khớp "zzzkhongco"');
    typeInto(input(container), '');
    expect(flagKeys(container)).toHaveLength(FEATURE_FLAGS.length);
  });
});

describe('FeatureFlagsCard: nhóm cờ (21-12)', () => {
  const group = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`[data-flag-group="${id}"]`);
  const head = (root: ParentNode, id: string) => group(root, id)!.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  const list = (root: ParentNode, id: string) => group(root, id)!.querySelector<HTMLElement>('ul')!;
  const input = (root: ParentNode) => root.querySelector<HTMLInputElement>('input[aria-label="Lọc tính năng"]');
  const onIn = (configRows: ConfigRow[], id: string) =>
    FEATURE_FLAGS.filter((f) => f.group === id && (configRows.find((r) => r.key === f.key)?.value ?? f.fallback) === true).length;

  it('mỗi cờ thuộc đúng một nhóm đã khai; nhóm nào cũng có cờ; mã và tiêu đề nhóm không trùng', () => {
    const ids: string[] = FLAG_GROUPS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(FLAG_GROUPS.map((g) => g.title)).size).toBe(ids.length);
    expect(FEATURE_FLAGS.filter((f) => !ids.includes(f.group)).map((f) => f.key)).toEqual([]);
    for (const id of ids) expect(FEATURE_FLAGS.some((f) => f.group === id)).toBe(true);
  });

  it('vẽ các nhóm theo thứ tự khai, mỗi nhóm có tiêu đề và "Đang bật x/y"; mọi cờ nằm trong nhóm của nó', () => {
    const r = rows({ 'waste.enabled': true });
    const { container } = setup(r);
    const shown = [...container.querySelectorAll('[data-flag-group]')].map((e) => e.getAttribute('data-flag-group'));
    expect(shown).toEqual(FLAG_GROUPS.map((g) => g.id));
    for (const g of FLAG_GROUPS) {
      const total = FEATURE_FLAGS.filter((f) => f.group === g.id).length;
      expect(head(container, g.id).textContent).toContain(g.title);
      expect(head(container, g.id).textContent).toContain(`Đang bật ${onIn(r, g.id)}/${total}`);
      const keys = [...group(container, g.id)!.querySelectorAll('[data-flag]')].map((e) => e.getAttribute('data-flag'));
      expect(keys).toEqual(FEATURE_FLAGS.filter((f) => f.group === g.id).map((f) => f.key));
    }
  });

  it('mọi nhóm gập sẵn, kể cả nhóm có cờ đang bật; bấm tiêu đề thì mở ra / thu gọn', () => {
    const { container } = setup(rows({ 'waste.enabled': true }));
    for (const g of FLAG_GROUPS) {
      expect(head(container, g.id).getAttribute('aria-expanded')).toBe('false');
      expect(list(container, g.id).hidden).toBe(true);
      expect(head(container, g.id).getAttribute('aria-controls')).toBe(list(container, g.id).id);
    }
    click(head(container, 'waste'));
    expect(head(container, 'waste').getAttribute('aria-expanded')).toBe('true');
    expect(list(container, 'waste').hidden).toBe(false);
    click(head(container, 'waste'));
    expect(list(container, 'waste').hidden).toBe(true);
  });

  // Vẽ lại trên cùng gốc React với `rows` mới, như khi bảng cấu hình tải lại: state mở/gập của thẻ phải còn.
  const rerender = (r: Rendered, client: QueryClient, configRows: ConfigRow[] | undefined) =>
    act(() => r.root.render(<QueryClientProvider client={client}><FeatureFlagsCard rows={configRows} /></QueryClientProvider>));

  it('tắt cờ bật cuối cùng của nhóm rồi cấu hình tải lại: nhóm không tự gập dưới tay admin', async () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/config': { body: { ok: true } } }).fn));
    const client = createQueryClient();
    const r = mount(<FeatureFlagsCard rows={rows({ 'waste.enabled': true })} />, client);
    click(head(r.container, 'waste'));
    click(sw(r.container, 'Đổi rác lấy quà'));
    await flush();
    answerConfirm(true);
    await flush();
    rerender(r, client, rows({ 'waste.enabled': false }));
    expect(head(r.container, 'waste').textContent).toContain('Đang bật 0/4');
    expect(list(r.container, 'waste').hidden).toBe(false);
  });

  it('đang tải cấu hình: mọi nhóm gập; cấu hình về vẫn gập', () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({}).fn));
    const client = createQueryClient();
    const r = mount(<FeatureFlagsCard rows={undefined} />, client);
    for (const g of FLAG_GROUPS) expect(list(r.container, g.id).hidden).toBe(true);
    rerender(r, client, rows({ 'waste.enabled': true }));
    for (const g of FLAG_GROUPS) expect(list(r.container, g.id).hidden).toBe(true);
  });

  it('đang lọc mà gập một nhóm: gõ thêm chữ không mở lại nhóm đó', () => {
    const { container } = setup(rows({}));
    typeInto(input(container), 'doi rac');
    click(head(container, 'waste'));
    expect(list(container, 'waste').hidden).toBe(true);
    typeInto(input(container), 'doi rac l');
    expect(list(container, 'waste').hidden).toBe(true);
  });

  it('lọc xuyên nhóm: chỉ còn nhóm có cờ khớp, mở sẵn; nhóm rỗng ẩn; xoá ô lọc thì về như cũ', () => {
    const { container } = setup(rows({}));
    const target = FEATURE_FLAGS.find((f) => f.key === 'vouchers.winback_enabled')!;
    typeInto(input(container), 'win-back');
    const groups = [...container.querySelectorAll('[data-flag-group]')].map((e) => e.getAttribute('data-flag-group')!);
    expect(groups).toContain(target.group);
    expect(groups.length).toBeLessThan(FLAG_GROUPS.length);
    for (const id of groups) {
      expect(list(container, id).hidden).toBe(false);
      expect(group(container, id)!.querySelectorAll('[data-flag]').length).toBeGreaterThan(0);
    }
    typeInto(input(container), '');
    expect(container.querySelectorAll('[data-flag-group]')).toHaveLength(FLAG_GROUPS.length);
    for (const g of FLAG_GROUPS) expect(list(container, g.id).hidden).toBe(true);
  });

  it('lưu lỗi rồi gập nhóm của cờ đó: lỗi vẫn hiện ở đầu thẻ, kèm tên cờ', async () => {
    const { container } = setup(rows({ 'waste.enabled': true }), { status: 500, body: { message: 'Máy chủ lỗi' } });
    click(head(container, 'waste'));
    click(sw(container, 'Đổi rác lấy quà'));
    await answerConfirm(true);
    await flush();
    click(head(container, 'waste'));
    const visible = [...container.querySelectorAll('[role="alert"]')].filter((a) => !a.closest('[hidden]'));
    expect(visible).toHaveLength(1);
    expect(visible[0]!.textContent).toContain('Đổi rác lấy quà');
  });
});
