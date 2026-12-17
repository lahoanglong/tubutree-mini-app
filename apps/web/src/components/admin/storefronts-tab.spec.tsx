// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { StorefrontsTab } from './storefronts-tab';
import { act } from 'react';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import type { AdminStorefrontDetail, AdminStorefrontRow } from '@/lib/admin-storefronts-client';
import { formatDateTime } from '@/lib/format-date';

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const row = (over: Partial<AdminStorefrontRow> = {}): AdminStorefrontRow => ({
  id: 's1', slug: 'linh123', title: 'Shop của Linh', type: 'CTV', isPartner: false, isPublished: true, publishedAt: '2026-10-01T00:00:00.000Z',
  approved: false, approvedAt: null, contentChangedAt: null, takenDownAt: null, takenDownReason: null, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z',
  ownerUserId: 'u1', owner: { id: 'u1', fullName: 'Linh', phone: '0900000001', role: 'AFFILIATE', isBlocked: false },
  itemCount: 3, publicVisible: true, hiddenReason: null,
  ...over,
});
const detail = (over: Partial<AdminStorefrontDetail> = {}): AdminStorefrontDetail => ({
  ...row({ itemCount: 1 }), headerNote: 'Hàng sống xanh', avatarUrl: null, coverUrl: null, subdomain: null,
  collections: [{ id: 'c1', title: 'Nổi bật', items: [{ id: 'i1', productId: 'p1', productName: 'Bình nước inox', productSlug: 'binh-nuoc', note: 'Dùng tốt', isHidden: false, isPinned: false }] }],
  ...over,
});
const page = (rows: AdminStorefrontRow[], changedAfterApproval = 0) => ({ body: { data: rows, meta: { page: 1, limit: 50, total: rows.length }, changedAfterApproval } });

describe('StorefrontsTab (D3-02)', () => {
  it('liệt kê gian hàng với trạng thái, chủ và số sản phẩm; tiêu đề có tổng', async () => {
    const api = mockFetch({ '/admin/storefronts?': page([row(), row({ id: 's2', title: 'Shop nháp', isPublished: false, publicVisible: false })]) });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<StorefrontsTab />);
    await flush();
    expect(container.textContent).toContain('Gian hàng (2)');
    const first = container.querySelector('article[aria-label="Shop của Linh"]')!;
    expect(first.textContent).toContain('Đang hiện với khách');
    expect(first.textContent).toContain('Chưa duyệt');
    expect(first.textContent).toContain('Chủ: Linh · 0900000001');
    expect(first.textContent).toContain('3 sản phẩm');
    expect(container.querySelector('article[aria-label="Shop nháp"]')!.textContent).toContain('Nháp');
  });

  it('gian hàng mẫu có nhãn Mẫu trong danh sách, gian hàng thật thì không', async () => {
    const api = mockFetch({ '/admin/storefronts?': page([row({ isSample: true }), row({ id: 's2', title: 'Shop thật' })]) });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<StorefrontsTab />);
    await flush();
    const badges = (t: string) => Array.from(container.querySelector(`article[aria-label="${t}"]`)!.querySelectorAll('span')).map((e) => e.textContent);
    expect(badges('Shop của Linh')).toContain('Mẫu');
    expect(badges('Shop thật')).not.toContain('Mẫu');
  });

  it('gian hàng đã đăng nhưng đang ẩn thì nói vì sao; gian hàng bị gỡ hiện lý do của admin', async () => {
    const api = mockFetch({
      '/admin/storefronts?': page([
        row({ publicVisible: false, hiddenReason: 'Tài khoản của bạn đang bị khoá nên gian hàng không hiện với khách.' }),
        row({ id: 's2', title: 'Shop bị gỡ', isPublished: false, publicVisible: false, takenDownAt: '2026-10-05T00:00:00.000Z', takenDownReason: 'Ảnh bìa vi phạm' }),
      ]),
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<StorefrontsTab />);
    await flush();
    const a = container.querySelector('article[aria-label="Shop của Linh"]')!;
    expect(a.textContent).toContain('Đã đăng nhưng đang ẩn');
    expect(a.textContent).toContain('đang bị khoá');
    const b = container.querySelector('article[aria-label="Shop bị gỡ"]')!;
    expect(b.textContent).toContain('Đã gỡ đăng');
    expect(b.textContent).toContain('Lý do gỡ: Ảnh bìa vi phạm');
  });

  it('danh sách rỗng: nói rõ không có gian hàng khớp', async () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/storefronts?': page([]) }).fn));
    const { container } = mount(<StorefrontsTab />);
    await flush();
    expect(container.textContent).toContain('Không có gian hàng nào khớp bộ lọc.');
  });

  it('lỗi tải: báo lỗi, không vỡ trang', async () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/storefronts?': { status: 500, body: { message: 'x' } } }).fn));
    const { container } = mount(<StorefrontsTab />);
    await flush();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Không tải được danh sách gian hàng.');
  });

  it('chip trạng thái, ô loại và tìm kiếm đổi tham số gọi API', async () => {
    const api = mockFetch({ '/admin/storefronts?': page([row()]) });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<StorefrontsTab />);
    await flush();
    click(byText(container, 'button', 'Chờ duyệt'));
    await flush();
    expect(api.calls.at(-1)!.url).toContain('status=PENDING_APPROVAL');
    const select = container.querySelector('select[aria-label="Loại gian hàng"]') as HTMLSelectElement;
    const { selectValue } = await import('@/test-utils/dom');
    selectValue(select, 'MERCHANT');
    await flush();
    expect(api.calls.at(-1)!.url).toContain('type=MERCHANT');
    typeInto(container.querySelector('input[aria-label="Tìm gian hàng"]'), ' 0900000001 ');
    click(byText(container, 'button', 'Tìm'));
    await flush();
    expect(api.calls.at(-1)!.url).toContain('q=0900000001');
  });

  describe('chi tiết và thao tác', () => {
    const open = async (list: AdminStorefrontRow[], d: AdminStorefrontDetail, extra: Parameters<typeof mockFetch>[0] = {}) => {
      const api = mockFetch({ '/admin/storefronts/s1/take-down': { body: row() }, '/admin/storefronts/s1/reinstate': { body: row() }, '/admin/storefronts/s1/approval': { body: row() }, ...extra, '/admin/storefronts/s1': { body: d }, '/admin/storefronts?': page(list) });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const view = mount(<StorefrontsTab />);
      await flush();
      click(byText(view.container, 'button', 'Xem'));
      await flush();
      return { api, ...view };
    };
    const dialog = () => document.body.querySelector('[role="alertdialog"]');

    it('mở chi tiết: hồ sơ, lời giới thiệu, sản phẩm trong bộ sưu tập', async () => {
      await open([row()], detail());
      const drawer = document.body.querySelector('[role="dialog"]')!;
      expect(drawer.textContent).toContain('Hàng sống xanh');
      expect(drawer.textContent).toContain('Bình nước inox');
      expect(drawer.textContent).toContain('Sản phẩm (1)');
      expect(byText(drawer as HTMLElement, 'a', 'Xem trang công khai')?.getAttribute('href')).toBe('/s/linh123');
    });

    it('D7-11: dòng "Chủ" trong hồ sơ ghi vai trò tiếng Việt (CTV), không lộ AFFILIATE', async () => {
      await open([row()], detail());
      const drawer = document.body.querySelector('[role="dialog"]')!;
      expect(drawer.textContent).toContain('Linh · 0900000001 · CTV');
      expect(drawer.textContent).not.toContain('AFFILIATE');
    });

    describe('đổi chủ gian hàng đối tác', () => {
      const partner = () => detail({ type: 'MERCHANT', isPartner: true, title: 'Chợ Deli', ownerUserId: 'old', owner: { id: 'old', fullName: 'Hà', phone: '0900000009', role: 'DEALER', isBlocked: false } });
      const CLEAN = { openOrders: 0, consignmentOrders: 0, settlementLines: 0, activeLinks: 0, pendingPayouts: 0, pendingReturns: 0, unreceivedReturns: 0, wastePoint: false };
      const IMPACT = { storefrontId: 's1', title: 'Chợ Deli', currentOwner: { id: 'old', fullName: 'Hà', phone: '0900000009', role: 'DEALER' }, blockers: CLEAN, blockedReason: null, bank: { bankName: 'VCB', accountNoMasked: '••••••3344', accountName: 'CTY CHO DELI' } };
      const USERS = { body: { data: [{ id: 'new', fullName: 'Lan', phone: '0911222333', role: 'DEALER' }], meta: { page: 1, limit: 8, total: 1 } } };
      const pick = async (drawer: HTMLElement) => {
        typeInto(drawer.querySelector('input[aria-label="Chọn người làm chủ gian hàng"]'), '0911');
        await act(async () => {
          await new Promise((r) => setTimeout(r, 300));
        });
        await flush();
        click(drawer.querySelector('[role="option"]'));
        await flush();
      };

      it('chỉ gian hàng đối tác có khối đổi chủ; gian hàng CTV thì không', async () => {
        await open([row()], detail());
        expect((document.body.querySelector('[role="dialog"]') as HTMLElement).querySelector('[data-owner-change]')).toBeNull();
      });

      it('chưa chọn người thì nút khoá; chọn rồi bấm: hộp xác nhận nêu tên gian hàng, tên người, tài khoản nhận tiền (đã che) rồi POST kèm chủ đã thấy', async () => {
        const { api } = await open([row({ type: 'MERCHANT', isPartner: true })], partner(), {
          '/admin/storefronts/s1/owner-change': { body: IMPACT },
          '/admin/storefronts/s1/owner': { body: { storefrontId: 's1', owner: { id: 'new', fullName: 'Lan', phone: '0911222333', role: 'DEALER' }, previousOwnerUserId: 'old' } },
          '/admin/users': USERS,
        });
        const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
        expect((byText(drawer, 'button', 'Giao gian hàng') as HTMLButtonElement).disabled).toBe(true);
        await pick(drawer);
        click(byText(drawer, 'button', 'Giao gian hàng'));
        await flush();
        const box = dialog() as HTMLElement;
        expect(box.textContent).toContain('Chợ Deli');
        expect(box.textContent).toContain('Lan');
        expect(box.textContent).toContain('không còn đơn hay phiếu đối soát nào dở');
        expect(box.textContent).toContain('Hà · 0900000009 không còn vào được');
        expect(box.textContent).toContain('VCB ••••••3344 (CTY CHO DELI)');
        expect(box.textContent).toContain('sẽ bị XOÁ khi đổi chủ');
        expect(box.textContent).toContain('chưa lập được phiếu chuyển tiền');
        expect(box.textContent).not.toContain('0011223344');
        expect(api.calls.some((c) => c.url.endsWith('/s1/owner') && c.init?.method === 'POST')).toBe(false);
        click(byText(box, 'button', 'Giao gian hàng'));
        await flush();
        const post = api.calls.find((c) => c.url.endsWith('/s1/owner') && c.init?.method === 'POST')!;
        expect(JSON.parse(String(post.init?.body))).toEqual({ userId: 'new', expectedOwnerUserId: 'old' });
        expect(drawer.textContent).toContain('Đã giao "Chợ Deli" cho');
      });

      it('huỷ hộp xác nhận thì không gửi gì', async () => {
        const { api } = await open([row({ type: 'MERCHANT', isPartner: true })], partner(), { '/admin/storefronts/s1/owner-change': { body: IMPACT }, '/admin/users': USERS });
        const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
        await pick(drawer);
        click(byText(drawer, 'button', 'Giao gian hàng'));
        await flush();
        click(byText(dialog() as HTMLElement, 'button', 'Hủy') ?? byText(dialog() as HTMLElement, 'button', 'Huỷ'));
        await flush();
        expect(api.calls.some((c) => c.url.endsWith('/s1/owner') && c.init?.method === 'POST')).toBe(false);
      });

      it('không có đơn mở và chưa có chủ: hộp xác nhận nói đúng', async () => {
        const { api: _api } = await open([row({ type: 'MERCHANT', isPartner: true })], { ...partner(), ownerUserId: null, owner: null }, {
          '/admin/storefronts/s1/owner-change': { body: { ...IMPACT, currentOwner: null, bank: null } },
          '/admin/users': USERS,
        });
        const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
        await pick(drawer);
        click(byText(drawer, 'button', 'Giao gian hàng'));
        await flush();
        const t = (dialog() as HTMLElement).textContent!;
        expect(t).toContain('không còn đơn hay phiếu đối soát nào dở');
        expect(t).toContain('Gian hàng chưa có chủ trước đó');
        expect(t).toContain('Gian hàng chưa có tài khoản ngân hàng');
      });

      it('còn đơn hoặc phiếu dở: không mở hộp xác nhận, hiện đúng lý do, không POST', async () => {
        const reason = 'Chưa giao được cho người khác: gian hàng còn 2 đơn chưa giao xong; 1 phiếu đối soát chưa tất toán (kể cả phiếu âm còn nợ Tubu).';
        const { api } = await open([row({ type: 'MERCHANT', isPartner: true })], partner(), {
          '/admin/storefronts/s1/owner-change': { body: { ...IMPACT, blockers: { ...CLEAN, openOrders: 2, pendingPayouts: 1 }, blockedReason: reason } },
          '/admin/users': USERS,
        });
        const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
        await pick(drawer);
        click(byText(drawer, 'button', 'Giao gian hàng'));
        await flush();
        expect(dialog()).toBeNull();
        expect(drawer.textContent).toContain('2 đơn chưa giao xong');
        expect(drawer.textContent).toContain('1 phiếu đối soát chưa tất toán');
        expect(api.calls.some((c) => c.url.endsWith('/s1/owner') && c.init?.method === 'POST')).toBe(false);
      });

      it('người nhận có gian hàng khác CÓ DỮ LIỆU: không mở hộp xác nhận, nói rõ việc cần làm, không POST', async () => {
        const { api } = await open([row({ type: 'MERCHANT', isPartner: true })], partner(), {
          '/admin/storefronts/s1/owner-change': { body: { ...IMPACT, userStore: { title: 'La Vie', releasable: false } } },
          '/admin/users': USERS,
        });
        const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
        await pick(drawer);
        click(byText(drawer, 'button', 'Giao gian hàng'));
        await flush();
        expect(dialog()).toBeNull();
        expect(drawer.textContent).toContain('đang là chủ gian hàng "La Vie" đang có dữ liệu');
        expect(drawer.textContent).toContain('chọn người khác, hoặc xử lý gian hàng đó trước');
        expect(api.calls.some((c) => c.url.endsWith('/s1/owner') && c.init?.method === 'POST')).toBe(false);
        expect(api.calls.some((c) => c.url.includes('/s1/owner-change?userId=new'))).toBe(true);
      });

      it('người nhận có gian hàng TRỐNG tự tạo: hộp xác nhận nói gian hàng đó chỉ được gỡ chủ, không xoá gì', async () => {
        await open([row({ type: 'MERCHANT', isPartner: true })], partner(), {
          '/admin/storefronts/s1/owner-change': { body: { ...IMPACT, userStore: { title: 'Gian hàng của Lan', releasable: true } } },
          '/admin/users': USERS,
        });
        const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
        await pick(drawer);
        click(byText(drawer, 'button', 'Giao gian hàng'));
        await flush();
        const t = (dialog() as HTMLElement).textContent!;
        expect(t).toContain('gian hàng trống tự tạo "Gian hàng của Lan"');
        expect(t).toContain('chỉ được gỡ chủ (không xoá gì');
      });

      it('máy chủ từ chối (409 chủ vừa đổi): lời báo hiện trong ngăn', async () => {
        const { api: _api } = await open([row({ type: 'MERCHANT', isPartner: true })], partner(), {
          '/admin/storefronts/s1/owner-change': { body: IMPACT },
          '/admin/storefronts/s1/owner': { status: 409, body: { message: 'Chủ gian hàng vừa được người khác đổi. Tải lại màn hình rồi làm lại.' } },
          '/admin/users': USERS,
        });
        const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
        await pick(drawer);
        click(byText(drawer, 'button', 'Giao gian hàng'));
        await flush();
        click(byText(dialog() as HTMLElement, 'button', 'Giao gian hàng'));
        await flush();
        expect(drawer.textContent).toContain('vừa được người khác đổi');
      });
    });

    it('Gỡ đăng cần lý do: ô trống thì nút xác nhận bị khoá; có lý do thì gửi POST take-down và làm mới', async () => {
      const { api } = await open([row()], detail());
      const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
      click(byText(drawer, 'button', 'Gỡ đăng'));
      await flush();
      expect(dialog()).not.toBeNull();
      const accept = byText(dialog() as HTMLElement, 'button', 'Gỡ đăng') as HTMLButtonElement;
      expect(accept.disabled).toBe(true);
      typeInto(dialog()!.querySelector('textarea'), '  Dùng ảnh của nhãn khác  ');
      expect(accept.disabled).toBe(false);
      click(accept);
      await flush();
      const call = api.calls.find((c) => c.url.includes('/take-down'))!;
      expect(call.init?.method).toBe('POST');
      expect(call.init?.body).toBe(JSON.stringify({ reason: 'Dùng ảnh của nhãn khác' }));
    });

    it('gian hàng đang bị gỡ: hiện lý do và nút Đăng lại (không còn nút Gỡ đăng); Đăng lại hỏi xác nhận rồi POST reinstate', async () => {
      const d = detail({ isPublished: false, publicVisible: false, takenDownAt: '2026-10-05T00:00:00.000Z', takenDownReason: 'Ảnh bìa vi phạm' });
      const { api } = await open([row()], d);
      const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
      expect(drawer.textContent).toContain('Lý do: Ảnh bìa vi phạm');
      expect(byText(drawer, 'button', 'Gỡ đăng')).toBeNull();
      click(byText(drawer, 'button', 'Đăng lại'));
      await flush();
      click(byText(dialog() as HTMLElement, 'button', 'Đăng lại'));
      await flush();
      expect(api.calls.some((c) => c.url.endsWith('/admin/storefronts/s1/reinstate') && c.init?.method === 'POST')).toBe(true);
    });

    it('gian hàng CTV chưa duyệt: nút Duyệt gửi approved true; đã duyệt: nút Bỏ duyệt gửi approved false', async () => {
      const first = await open([row()], detail());
      click(byText(document.body.querySelector('[role="dialog"]') as HTMLElement, 'button', 'Duyệt gian hàng'));
      await flush();
      expect(first.api.calls.find((c) => c.url.includes('/approval'))!.init?.body).toBe(JSON.stringify({ approved: true }));
      first.unmount();
      mounted = [];
      document.body.innerHTML = '';

      const second = await open([row()], detail({ approved: true, approvedAt: '2026-10-03T00:00:00.000Z' }));
      click(byText(document.body.querySelector('[role="dialog"]') as HTMLElement, 'button', 'Bỏ duyệt'));
      await flush();
      expect(second.api.calls.some((c) => c.url.includes('/approval'))).toBe(false);
      expect((dialog() as HTMLElement).textContent).toContain('Bỏ duyệt gian hàng');
      click(byText(dialog() as HTMLElement, 'button', 'Huỷ'));
      await flush();
      expect(second.api.calls.some((c) => c.url.includes('/approval'))).toBe(false);
      click(byText(document.body.querySelector('[role="dialog"]') as HTMLElement, 'button', 'Bỏ duyệt'));
      await flush();
      click(byText(dialog() as HTMLElement, 'button', 'Bỏ duyệt'));
      await flush();
      expect(second.api.calls.find((c) => c.url.includes('/approval'))!.init?.body).toBe(JSON.stringify({ approved: false }));
    });

    it('nút Duyệt ngay trên thẻ gian hàng CTV chưa duyệt, không có ở thẻ đã duyệt', async () => {
      const api = mockFetch({
        '/admin/storefronts?': page([row(), row({ id: 's2', title: 'Shop đã duyệt', approved: true })]),
        '/admin/storefronts/s1/approval': { body: { ok: true } },
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      expect(byText(container.querySelector('article[aria-label="Shop đã duyệt"]') as HTMLElement, 'button', 'Duyệt')).toBeNull();
      click(byText(container.querySelector('article[aria-label="Shop của Linh"]') as HTMLElement, 'button', 'Duyệt'));
      await flush();
      expect(api.calls.find((c) => c.url.includes('/s1/approval'))!.init?.body).toBe(JSON.stringify({ approved: true }));
    });

    it('duyệt nhanh xong thì số "Gian hàng chờ duyệt" trên hộp việc tải lại ngay (E-52)', async () => {
      const api = mockFetch({
        '/admin/ops/inbox': { body: { generatedAt: '2026-10-28T03:00:00.000Z', items: [{ key: 'storefrontsPending', count: 1 }] } },
        '/admin/storefronts?': page([row()]),
        '/admin/storefronts/s1/approval': { body: { ok: true } },
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      const inboxCalls = () => api.calls.filter((c) => c.url.includes('/admin/ops/inbox')).length;
      expect(inboxCalls()).toBe(1);
      click(byText(container.querySelector('article[aria-label="Shop của Linh"]') as HTMLElement, 'button', 'Duyệt'));
      await flush();
      expect(inboxCalls()).toBe(2);
    });

    it('gian hàng đối tác không có nút duyệt (luôn tính là đã duyệt)', async () => {
      await open([row()], detail({ type: 'MERCHANT', isPartner: true, approved: true }));
      const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
      expect(byText(drawer, 'button', 'Duyệt gian hàng')).toBeNull();
      expect(byText(drawer, 'button', 'Bỏ duyệt')).toBeNull();
    });

    it('thao tác lỗi (API từ chối): hiện thông báo lỗi trong ngăn chi tiết', async () => {
      await open([row()], detail(), { '/admin/storefronts/s1/approval': { status: 403, body: { message: 'Không đủ quyền.' } } });
      const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
      click(byText(drawer, 'button', 'Duyệt gian hàng'));
      await flush();
      expect(drawer.querySelector('[role="alert"]')!.textContent).toContain('Không đủ quyền.');
    });
  });

  describe('đổi sau duyệt (E-50)', () => {
    const changed = (over: Partial<AdminStorefrontRow> = {}) =>
      row({ id: 's9', title: 'Shop đổi tên', approved: true, approvedAt: '2026-10-01T00:00:00.000Z', contentChangedAt: '2026-10-20T03:30:00.000Z', ...over });

    it('chip "Đổi sau duyệt (n)" lấy số từ API; bấm vào lọc changedAfterApproval và bỏ lọc trạng thái', async () => {
      const api = mockFetch({ '/admin/storefronts?': page([changed()], 3) });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      const chip = byText(container, 'button', 'Đổi sau duyệt (3)')!;
      expect(chip.getAttribute('aria-pressed')).toBe('false');
      expect(api.calls.at(-1)!.url).not.toContain('changedAfterApproval');
      click(chip);
      await flush();
      const url = api.calls.at(-1)!.url;
      expect(url).toContain('changedAfterApproval=true');
      expect(url).not.toContain('status=');
      expect(byText(container, 'button', 'Đổi sau duyệt (3)')!.getAttribute('aria-pressed')).toBe('true');
      click(byText(container, 'button', 'Chờ duyệt'));
      await flush();
      expect(api.calls.at(-1)!.url).not.toContain('changedAfterApproval');
      expect(api.calls.at(-1)!.url).toContain('status=PENDING_APPROVAL');
    });

    it('thẻ gian hàng đã duyệt mà chủ đổi nội dung: có nhãn "Đổi sau duyệt" và nút "Đã xem"; thẻ khác thì không', async () => {
      const api = mockFetch({ '/admin/storefronts?': page([changed(), row({ id: 's2', title: 'Shop yên', approved: true, approvedAt: '2026-10-01T00:00:00.000Z' })], 1) });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      const a = container.querySelector('article[aria-label="Shop đổi tên"]') as HTMLElement;
      expect(a.textContent).toContain('Chủ đã đổi tên, lời giới thiệu hoặc ảnh sau khi duyệt');
      expect(byText(a, 'button', 'Đã xem')).not.toBeNull();
      const b = container.querySelector('article[aria-label="Shop yên"]') as HTMLElement;
      expect(b.textContent).not.toContain('sau khi duyệt');
      expect(byText(b, 'button', 'Đã xem')).toBeNull();
    });

    it('dấu cũ còn sót trên gian hàng đang chưa duyệt không hiện nhãn (chỉ tính sau khi đã duyệt)', async () => {
      vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/storefronts?': page([changed({ approved: false, approvedAt: null })]) }).fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      expect(container.textContent).not.toContain('sau khi duyệt');
      expect(byText(container, 'button', 'Đã xem')).toBeNull();
    });

    it('bấm "Đã xem" gửi POST content-seen, không đụng duyệt/đăng, rồi tải lại danh sách', async () => {
      const api = mockFetch({ '/admin/storefronts/s9/content-seen': { body: row() }, '/admin/storefronts?': page([changed()], 1) });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      const listCalls = () => api.calls.filter((c) => c.url.includes('/admin/storefronts?')).length;
      const before = listCalls();
      click(byText(container, 'button', 'Đã xem'));
      await flush();
      const call = api.calls.find((c) => c.url.includes('/content-seen'))!;
      expect(call.init?.method).toBe('POST');
      // Gửi mốc đổi đang hiện trên dòng: chủ đổi thêm lần nữa thì máy chủ giữ lại dấu mới.
      expect(JSON.parse(String(call.init?.body))).toEqual({ seenChangedAt: '2026-10-20T03:30:00.000Z' });
      expect(api.calls.some((c) => c.url.includes('/approval') || c.url.includes('/take-down'))).toBe(false);
      expect(listCalls()).toBeGreaterThan(before);
    });

    it('ngăn chi tiết nhắc chủ đã đổi nội dung và có nút "Đã xem"', async () => {
      const api = mockFetch({
        '/admin/storefronts/s9/content-seen': { body: row() },
        '/admin/storefronts/s9': { body: detail({ id: 's9', title: 'Shop đổi tên', approved: true, approvedAt: '2026-10-01T00:00:00.000Z', contentChangedAt: '2026-10-20T03:30:00.000Z' }) },
        '/admin/storefronts?': page([changed()], 1),
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      click(byText(container.querySelector('article[aria-label="Shop đổi tên"]') as HTMLElement, 'button', 'Xem'));
      await flush();
      const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
      expect(drawer.textContent).toContain('Chủ đã đổi tên, lời giới thiệu hoặc ảnh sau khi duyệt');
      click(byText(drawer, 'button', 'Đã xem'));
      await flush();
      const seenCall = api.calls.find((c) => c.url.endsWith('/admin/storefronts/s9/content-seen') && c.init?.method === 'POST');
      expect(seenCall).toBeDefined();
      expect(JSON.parse(String(seenCall!.init?.body))).toEqual({ seenChangedAt: '2026-10-20T03:30:00.000Z' });
    });

    it('chủ đổi thêm khi ngăn đang mở: "Đã xem" gửi mốc admin đã thấy, máy chủ trả dấu mới thì ngăn hiện lại dấu mới', async () => {
      let detailCalls = 0;
      const api = mockFetch({
        '/admin/storefronts/s9/content-seen': { body: row({ id: 's9', approved: true, approvedAt: '2026-10-01T00:00:00.000Z', contentChangedAt: '2026-10-20T05:00:00.000Z' }) },
        '/admin/storefronts/s9': () => ({ body: detail({ id: 's9', title: 'Shop đổi tên', approved: true, approvedAt: '2026-10-01T00:00:00.000Z', contentChangedAt: ++detailCalls === 1 ? '2026-10-20T03:30:00.000Z' : '2026-10-20T05:00:00.000Z' }) }),
        '/admin/storefronts?': page([changed()], 1),
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      click(byText(container.querySelector('article[aria-label="Shop đổi tên"]') as HTMLElement, 'button', 'Xem'));
      await flush();
      const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
      click(byText(drawer, 'button', 'Đã xem'));
      await flush();
      const seenCall = api.calls.find((c) => c.url.endsWith('/content-seen'))!;
      expect(JSON.parse(String(seenCall.init?.body))).toEqual({ seenChangedAt: '2026-10-20T03:30:00.000Z' });
      expect(drawer.textContent).toContain('Xem lại rồi bấm "Đã xem"');
      expect(byText(drawer, 'button', 'Đã xem')).not.toBeNull();
      const more = drawer.querySelector('[role="status"]')!;
      expect(more.textContent).toContain(`Chủ vừa đổi thêm lúc ${formatDateTime('2026-10-20T05:00:00.000Z')}`);
    });

    /** Máy chủ giả có trạng thái: "Đã xem" xoá dấu đến mốc đã gửi, dấu mới hơn thì giữ. */
    const statefulServer = (initial: string | null, onSeen?: () => string | null) => {
      const state = { at: initial };
      const api = mockFetch({
        '/admin/storefronts/s9/content-seen': () => {
          if (onSeen) state.at = onSeen();
          else state.at = null;
          return { body: changed({ contentChangedAt: state.at }) };
        },
        '/admin/storefronts/s9': () => ({ body: detail({ id: 's9', title: 'Shop đổi tên', approved: true, approvedAt: '2026-10-01T00:00:00.000Z', contentChangedAt: state.at }) }),
        '/admin/storefronts?': () => page([changed({ contentChangedAt: state.at })], state.at ? 1 : 0),
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      return { state, api };
    };
    const article = (container: HTMLElement) => container.querySelector('article[aria-label="Shop đổi tên"]') as HTMLElement;

    it('chủ đổi thêm khi admin xem danh sách: lời báo nằm ngay trong dòng gian hàng đó, không để nút như không ăn', async () => {
      statefulServer('2026-10-20T03:30:00.000Z', () => '2026-10-20T05:00:00.000Z');
      const { container } = mount(<StorefrontsTab />);
      await flush();
      expect(container.querySelector('[role="status"]')).toBeNull();
      click(byText(container, 'button', 'Đã xem'));
      await flush();
      const more = container.querySelector('[role="status"]')!;
      expect(more.closest('article')).toBe(article(container));
      expect(more.textContent).toContain(`Chủ vừa đổi thêm lúc ${formatDateTime('2026-10-20T05:00:00.000Z')}. Xem lại rồi bấm "Đã xem".`);
    });

    it('lời báo chỉ ở dòng của gian hàng vừa đổi thêm, dòng khác không có', async () => {
      const other = row({ id: 's8', title: 'Shop khác', approved: true, approvedAt: '2026-10-01T00:00:00.000Z', contentChangedAt: '2026-10-20T02:00:00.000Z' });
      const state = { at: '2026-10-20T03:30:00.000Z' as string | null };
      const api = mockFetch({
        '/admin/storefronts/s9/content-seen': () => {
          state.at = '2026-10-20T05:00:00.000Z';
          return { body: changed({ contentChangedAt: state.at }) };
        },
        '/admin/storefronts?': () => page([other, changed({ contentChangedAt: state.at })], 2),
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      click(byText(article(container), 'button', 'Đã xem'));
      await flush();
      expect(article(container).querySelector('[role="status"]')).not.toBeNull();
      expect(container.querySelector('article[aria-label="Shop khác"] [role="status"]')).toBeNull();
      expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    });

    it('"Đã xem" ở dòng khác không xoá lời báo của dòng trước: cả hai dòng cùng giữ lời báo', async () => {
      const other = (at: string) => row({ id: 's8', title: 'Shop khác', approved: true, approvedAt: '2026-10-01T00:00:00.000Z', contentChangedAt: at });
      const state = { s9: '2026-10-20T03:30:00.000Z', s8: '2026-10-20T02:00:00.000Z' };
      const api = mockFetch({
        '/admin/storefronts/s9/content-seen': () => {
          state.s9 = '2026-10-20T05:00:00.000Z';
          return { body: changed({ contentChangedAt: state.s9 }) };
        },
        '/admin/storefronts/s8/content-seen': () => {
          state.s8 = '2026-10-20T06:00:00.000Z';
          return { body: other(state.s8) };
        },
        '/admin/storefronts?': () => page([other(state.s8), changed({ contentChangedAt: state.s9 })], 2),
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      click(byText(article(container), 'button', 'Đã xem'));
      await flush();
      click(byText(container.querySelector('article[aria-label="Shop khác"]') as HTMLElement, 'button', 'Đã xem'));
      await flush();
      expect(article(container).querySelector('[role="status"]')).not.toBeNull();
      expect(container.querySelector('article[aria-label="Shop khác"] [role="status"]')).not.toBeNull();
      expect(container.querySelectorAll('[role="status"]')).toHaveLength(2);
    });

    it('bấm "Đã xem" mà máy chủ xoá dấu: không có lời báo chủ đổi thêm, và lời báo cũ biến mất', async () => {
      let seenCalls = 0;
      statefulServer('2026-10-20T03:30:00.000Z', () => (++seenCalls === 1 ? '2026-10-20T05:00:00.000Z' : null));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      click(byText(container, 'button', 'Đã xem'));
      await flush();
      expect(container.querySelector('[role="status"]')).not.toBeNull();
      click(byText(container, 'button', 'Đã xem'));
      await flush();
      expect(container.querySelector('[role="status"]')).toBeNull();
    });

    it('lời báo ở danh sách tự mất khi dấu được xoá ở ngăn chi tiết rồi đóng ngăn', async () => {
      let seenCalls = 0;
      statefulServer('2026-10-20T03:30:00.000Z', () => (++seenCalls === 1 ? '2026-10-20T05:00:00.000Z' : null));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      click(byText(container, 'button', 'Đã xem'));
      await flush();
      expect(article(container).querySelector('[role="status"]')).not.toBeNull();
      click(byText(article(container), 'button', 'Xem'));
      await flush();
      const drawer = document.body.querySelector('[role="dialog"]') as HTMLElement;
      click(byText(drawer, 'button', 'Đã xem'));
      await flush();
      expect(byText(drawer, 'button', 'Đã xem')).toBeNull();
      expect(drawer.querySelector('[role="status"]')).toBeNull();
      click(drawer.querySelector('button[aria-label="Đóng"]'));
      await flush();
      expect(container.querySelector('[role="status"]')).toBeNull();
      expect(article(container).textContent).not.toContain('Chủ vừa đổi thêm');
    });

    it('lời báo ở danh sách mất khi bỏ duyệt (dấu không còn tính sau khi bỏ duyệt)', async () => {
      const state = { approvedAt: '2026-10-01T00:00:00.000Z' as string | null, at: '2026-10-20T03:30:00.000Z' };
      const api = mockFetch({
        '/admin/storefronts/s9/content-seen': () => {
          state.at = '2026-10-20T05:00:00.000Z';
          return { body: changed({ contentChangedAt: state.at }) };
        },
        '/admin/storefronts?': () => page([changed({ contentChangedAt: state.at, approvedAt: state.approvedAt, approved: !!state.approvedAt })], 1),
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = mount(<StorefrontsTab />);
      await flush();
      click(byText(container, 'button', 'Đã xem'));
      await flush();
      expect(container.querySelector('[role="status"]')).not.toBeNull();
      state.approvedAt = null;
      click(byText(container, 'button', 'Làm mới'));
      await flush();
      expect(container.querySelector('[role="status"]')).toBeNull();
    });
  });
});
