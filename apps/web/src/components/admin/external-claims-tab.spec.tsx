// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ExternalClaimsTab } from './external-claims-tab';
import { answerConfirm, click, confirmDialog, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { EXTERNAL_FUNNEL, EXTERNAL_FUNNEL_PATH, EXTERNAL_PHOTO_CLAIMS_EMPTY, EXTERNAL_PHOTO_CLAIMS_PATH, EXTERNAL_READINESS, EXTERNAL_READINESS_PATH } from '@/test-utils/fixtures/external-funnel';

/** `<dl>` hợp lệ: con trực tiếp chỉ là `<div>` gói `dt`/`dd` (axe `definition-list`). */
const dlProblems = (root: ParentNode) =>
  [...root.querySelectorAll('dl')].flatMap((dl) =>
    [...dl.children]
      .filter((c) => !(c.tagName === 'DIV' && c.querySelector('dt') && c.querySelector('dd') && [...c.children].every((k) => k.tagName === 'DT' || k.tagName === 'DD')))
      .map((c) => c.outerHTML.slice(0, 90)),
  );

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const claim = (over: Record<string, unknown> = {}) => ({
  id: 'c1', externalOrderId: 'e1', pancakeOrderId: '910001', channel: 'Shopee', source: 'MARKETPLACE', maskedCode: 'SPX***789',
  userId: 'u1', userName: 'Lan', userPhoneMasked: '091****678', orderPhoneMasked: '091****678', goodsValue: 320000, points: 3200,
  state: 'REVIEW', orderStatus: 'DELIVERED', reviewReason: 'Vượt ngưỡng', voidReason: null, decidedById: null,
  deliveredAt: '2026-10-13T08:30:00.000Z', creditedAt: null, createdAt: '2026-10-13T08:31:00.000Z', ...over,
});
const attempt = (over: Record<string, unknown> = {}) => ({
  id: 'a1', userId: 'u2', userName: 'Mai', userPhoneMasked: '090****111', maskedCode: 'LZ***000', result: 'UNMATCHED',
  externalOrderId: null, note: null, createdAt: '2026-10-10T08:31:00.000Z', ...over,
});

function stub(opts: { claims?: unknown[]; attempts?: unknown[]; events?: unknown[]; post?: (url: string, body: unknown) => { status?: number; body: unknown } } = {}) {
  const claims = opts.claims ?? [claim()];
  const attempts = opts.attempts ?? [];
  const m = mockFetch({
    [EXTERNAL_FUNNEL_PATH]: { body: EXTERNAL_FUNNEL },
    [EXTERNAL_READINESS_PATH]: { body: EXTERNAL_READINESS },
    [EXTERNAL_PHOTO_CLAIMS_PATH]: { body: EXTERNAL_PHOTO_CLAIMS_EMPTY },
    '/admin/external-claims/attempts?': { body: { data: attempts, meta: { page: 1, limit: 20, total: attempts.length } } },
    '/admin/external-claims/attempts/': (init) => opts.post?.('attempts', JSON.parse(String(init?.body ?? '{}'))) ?? { body: { claimId: 'c9', state: 'PENDING' } },
    '/admin/external-claims/c1/': (init) => opts.post?.('claim', JSON.parse(String(init?.body ?? '{}'))) ?? { body: { id: 'c1' } },
    '/admin/external-claims/c1': { body: { ...(claims[0] as object), events: opts.events ?? [] } },
    '/admin/external-claims?': { body: { data: claims, meta: { page: 1, limit: 20, total: claims.length } } },
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  return m;
}

const buttons = (root: ParentNode) => [...root.querySelectorAll('button')].map((b) => b.textContent);
const btn = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === text) ?? null;
const filterOf = (root: ParentNode) => root.querySelector<HTMLSelectElement>('select[aria-label="Lọc yêu cầu"]')!;
const optionText = (root: ParentNode, value: string) => [...filterOf(root).options].find((o) => o.value === value)?.textContent;
/** Khối số liệu ở cuối trang đóng sẵn: mở rồi trả về thẻ phễu. */
async function openFunnel(root: ParentNode) {
  const stats = root.querySelector<HTMLDetailsElement>('[data-external-stats]')!;
  stats.open = true;
  stats.dispatchEvent(new Event('toggle'));
  await flush();
  return stats.querySelector('[data-external-funnel]')!;
}

describe('ExternalClaimsTab', () => {
  it('cờ tích điểm đơn sàn tắt: admin thấy băng vàng; bật thì không; nhân viên không gọi cấu hình', async () => {
    const m = stub();
    const off = mockFetch({ '/admin/config?category=loyalty': { body: { 'loyalty.marketplace_claim_enabled': false } } });
    const base = m.fn;
    vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => (u.includes('/admin/config') ? off.fn(u, i) : base(u, i))));
    const a = mount(<ExternalClaimsTab isAdmin canAct meId="admin1" />);
    await flush();
    expect(a.container.textContent).toContain('Tính năng đang tắt với khách. Bật ở Bật/tắt tính năng.');
    a.unmount();
    mounted = [];

    const on = mockFetch({ '/admin/config?category=loyalty': { body: { 'loyalty.marketplace_claim_enabled': true } } });
    vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => (u.includes('/admin/config') ? on.fn(u, i) : base(u, i))));
    const b = mount(<ExternalClaimsTab isAdmin canAct meId="admin1" />);
    await flush();
    expect(b.container.textContent).not.toContain('Tính năng đang tắt với khách');
    b.unmount();
    mounted = [];

    const staffCalls = mockFetch({});
    vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => (u.includes('/admin/config') ? staffCalls.fn(u, i) : base(u, i))));
    mount(<ExternalClaimsTab isAdmin={false} canAct meId="s1" />);
    await flush();
    expect(staffCalls.calls).toHaveLength(0);
  });

  it('ADMIN thấy đủ nút với claim REVIEW; KE_TOAN không có nút thao tác nào', async () => {
    stub();
    const admin = mount(<ExternalClaimsTab isAdmin canAct meId="admin1" />);
    await flush();
    expect(admin.container.querySelector('h2')!.textContent).toBe('Tích điểm đơn sàn');
    expect(buttons(admin.container)).toEqual(expect.arrayContaining(['Chi tiết', 'Duyệt', 'Huỷ', 'Huỷ và mở lại mã']));
    expect(buttons(admin.container)).not.toContain('Đảo điểm');
    admin.unmount();
    mounted = [];

    stub();
    const ketoan = mount(<ExternalClaimsTab isAdmin={false} canAct={false} meId="kt1" />);
    await flush();
    expect(buttons(ketoan.container)).toContain('Chi tiết');
    for (const t of ['Duyệt', 'Huỷ', 'Huỷ và mở lại mã', 'Đảo điểm', 'Giữ điểm, gỡ cờ']) expect(buttons(ketoan.container)).not.toContain(t);
  });

  it('claim của chính mình: ẩn mọi nút thao tác (SELF_ACTION biết trước)', async () => {
    stub({ claims: [claim({ userId: 'me' })] });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="me" />);
    await flush();
    for (const t of ['Duyệt', 'Huỷ', 'Huỷ và mở lại mã', 'Đảo điểm', 'Giữ điểm, gỡ cờ']) expect(buttons(r.container)).not.toContain(t);
    expect(buttons(r.container)).toContain('Chi tiết');
  });

  it('CSKH không có Đảo điểm / Giữ điểm; ADMIN thấy cả hai khi claim đã cộng có cờ', async () => {
    const credited = claim({ state: 'CREDITED', reviewReason: 'Đơn hoàn một phần', orderStatus: 'PARTIAL_RETURN', creditedAt: '2026-10-30T00:00:00.000Z' });
    stub({ claims: [credited] });
    const cskh = mount(<ExternalClaimsTab isAdmin={false} canAct meId="cs1" />);
    await flush();
    expect(btn(cskh.container, 'Đảo điểm')).toBeNull();
    expect(btn(cskh.container, 'Giữ điểm, gỡ cờ')).toBeNull();
    cskh.unmount();
    mounted = [];
    stub({ claims: [credited] });
    const admin = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    expect(btn(admin.container, 'Đảo điểm')).not.toBeNull();
    expect(btn(admin.container, 'Giữ điểm, gỡ cờ')).not.toBeNull();
  });

  it('đã cộng mà đơn đã đóng: có nhãn cần đảo điểm, không có Giữ điểm (không có cờ)', async () => {
    stub({ claims: [claim({ state: 'CREDITED', reviewReason: null, orderStatus: 'RETURNED' })] });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    expect(r.container.textContent).toContain('Đã cộng, đơn đã đóng: cần đảo điểm');
    expect(btn(r.container, 'Giữ điểm, gỡ cờ')).toBeNull();
    expect(btn(r.container, 'Đảo điểm')).not.toBeNull();
  });

  it('Duyệt cần xác nhận, rồi gọi POST /approve', async () => {
    const m = stub();
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container, 'Duyệt'));
    await flush();
    expect(confirmDialog()).not.toBeNull();
    expect(m.calls.some((c) => c.url.endsWith('/approve'))).toBe(false);
    answerConfirm(true);
    await flush();
    expect(m.calls.some((c) => c.url.endsWith('/c1/approve') && c.init?.method === 'POST')).toBe(true);
    expect(r.container.textContent).toContain('Đã duyệt');
  });

  it('Huỷ và mở lại mã bắt buộc lý do rồi gọi void-and-reopen với lý do', async () => {
    const m = stub();
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container, 'Huỷ và mở lại mã'));
    await flush();
    const accept = confirmDialog()!.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!;
    expect(accept.disabled).toBe(true);
    typeInto(confirmDialog()!.querySelector('textarea'), 'Mã nhập nhầm đơn');
    answerConfirm(true);
    await flush();
    const call = m.calls.find((c) => c.url.endsWith('/c1/void-and-reopen'))!;
    expect(JSON.parse(String(call.init!.body))).toEqual({ reason: 'Mã nhập nhầm đơn' });
  });

  it('Huỷ: ô chọn lý do báo khách có 4 lý do + "Khác"; chọn một lý do thì gửi kèm noticeReason', async () => {
    const m = stub();
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container.querySelector('[data-external-claim]')!, 'Huỷ'));
    await flush();
    const sel = confirmDialog()!.querySelector<HTMLSelectElement>('select')!;
    expect([...sel.options].map((o) => o.value)).toEqual(['', 'ORDER_CANCELLED', 'NOT_DELIVERED', 'NOT_YOUR_ORDER', 'ALREADY_CLAIMED']);
    expect(sel.options[0]!.textContent).toContain('Khác');
    selectValue(sel, 'NOT_DELIVERED');
    typeInto(confirmDialog()!.querySelector('textarea'), 'Sàn báo chưa giao');
    answerConfirm(true);
    await flush();
    const call = m.calls.find((c) => c.url.endsWith('/c1/void'))!;
    expect(JSON.parse(String(call.init!.body))).toEqual({ reason: 'Sàn báo chưa giao', noticeReason: 'NOT_DELIVERED' });
  });

  it('Huỷ và mở lại: chọn "Khác" thì không gửi noticeReason, ô ghi vẫn bắt buộc', async () => {
    const m = stub();
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container, 'Huỷ và mở lại mã'));
    await flush();
    const sel = confirmDialog()!.querySelector<HTMLSelectElement>('select')!;
    selectValue(sel, 'ORDER_CANCELLED');
    selectValue(sel, '');
    expect(confirmDialog()!.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!.disabled).toBe(true);
    typeInto(confirmDialog()!.querySelector('textarea'), 'Lý do riêng');
    answerConfirm(true);
    await flush();
    const call = m.calls.find((c) => c.url.endsWith('/c1/void-and-reopen'))!;
    expect(JSON.parse(String(call.init!.body))).toEqual({ reason: 'Lý do riêng' });
  });

  it('Đảo điểm: hộp xác nhận, gọi reverse và báo số điểm thực thu hồi có dấu chấm nghìn', async () => {
    const m = stub({
      claims: [claim({ state: 'CREDITED', reviewReason: null })],
      post: () => ({ body: { claimId: 'c1', reversedPoints: 12500 } }),
    });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container, 'Đảo điểm'));
    await flush();
    typeInto(confirmDialog()!.querySelector('textarea'), 'Khách hoàn đơn');
    answerConfirm(true);
    await flush();
    expect(m.calls.some((c) => c.url.endsWith('/c1/reverse'))).toBe(true);
    expect(r.container.textContent).toContain('Đã thu hồi 12.500 điểm');
  });

  it('Giữ điểm gỡ cờ gửi note', async () => {
    const m = stub({ claims: [claim({ state: 'CREDITED', reviewReason: 'Đơn hoàn một phần', orderStatus: 'PARTIAL_RETURN' })] });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container, 'Giữ điểm, gỡ cờ'));
    await flush();
    typeInto(confirmDialog()!.querySelector('textarea'), 'Hoàn món nhỏ');
    answerConfirm(true);
    await flush();
    const call = m.calls.find((c) => c.url.endsWith('/c1/keep-points'))!;
    expect(JSON.parse(String(call.init!.body))).toEqual({ note: 'Hoàn món nhỏ' });
  });

  it('lỗi có code hiện câu tiếng Việt của web, không in message máy chủ', async () => {
    stub({ post: () => ({ status: 403, body: { statusCode: 403, code: 'SAME_INTRODUCER', message: 'english' } }) });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container, 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    const alert = r.container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('không tự duyệt được');
    expect(alert.textContent).not.toContain('english');
  });

  it('chi tiết hiện lịch sử thao tác; người đã gắn đơn bị vô hiệu nút Duyệt', async () => {
    stub({
      events: [
        { id: 'ev1', action: 'ATTACH', actorId: 'cs1', fromState: null, toState: 'REVIEW', userIdBefore: 'u1', userIdAfter: 'u1', note: 'Mã lệch một ký tự', orderStatus: 'PARTIAL_RETURN', createdAt: '2026-10-14T01:00:00.000Z' },
      ],
    });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="cs1" />);
    await flush();
    click(btn(r.container, 'Chi tiết'));
    await flush();
    const events = r.container.querySelector('[data-claim-events]')!;
    expect(events.textContent).toContain('Gắn đơn cho lần gửi mã');
    expect(events.textContent).toContain('Mã lệch một ký tự');
    expect(events.textContent).toContain('đơn: Hoàn một phần');
    expect(btn(r.container, 'Duyệt')!.disabled).toBe(true);
  });

  it('lần gửi mã: CSKH gắn đơn khớp (không thấy đơn) được; đã thấy đơn nguồn lạ thì chỉ ADMIN; của chính mình thì ẩn', async () => {
    stub({ claims: [], attempts: [attempt(), attempt({ id: 'a2', externalOrderId: 'e9', maskedCode: 'SH***222' }), attempt({ id: 'a3', userId: 'cs1', maskedCode: 'ME***333' })] });
    const cskh = mount(<ExternalClaimsTab isAdmin={false} canAct meId="cs1" />);
    await flush();
    const rows = [...cskh.container.querySelectorAll('[data-external-attempt]')];
    expect(rows).toHaveLength(3);
    expect(btn(rows[0]!, 'Gắn đơn')).not.toBeNull();
    expect(btn(rows[1]!, 'Gắn đơn')).toBeNull();
    expect(rows[1]!.textContent).toContain('chỉ ADMIN gắn được');
    expect(rows[2]!.querySelectorAll('button')).toHaveLength(0);
    cskh.unmount();
    mounted = [];
    stub({ claims: [], attempts: [attempt({ id: 'a2', externalOrderId: 'e9' })] });
    const admin = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    expect(btn(admin.container, 'Gắn đơn')).not.toBeNull();
  });

  it('lần gửi mã có người khác cùng gửi: hiện số người và danh sách (tên, SĐT che, giờ VN); không có thì không hiện khối', async () => {
    stub({
      claims: [],
      attempts: [
        attempt({ otherSubmittersCount: 2, otherSubmitters: [{ userId: 'u7', userName: 'Bích', userPhoneMasked: '091****678', createdAt: '2026-03-01T17:30:00.000Z' }, { userId: 'u8', userName: null, userPhoneMasked: null, createdAt: '2026-03-02T01:00:00.000Z' }] }),
        attempt({ id: 'a2', maskedCode: 'SH***222', otherSubmittersCount: 0, otherSubmitters: [] }),
      ],
    });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    const rows = [...r.container.querySelectorAll('[data-external-attempt]')];
    const block = rows[0]!.querySelector('[data-other-submitters]')!;
    expect(block.textContent).toContain('2 người khác cùng gửi mã này');
    expect(block.textContent).toContain('Bích · 091****678 · gửi lúc 00:30 02/03/2026');
    expect(block.textContent).toContain('— · không có SĐT');
    expect(rows[1]!.querySelector('[data-other-submitters]')).toBeNull();
  });

  it('gắn đơn gửi pancakeOrderId và note; kết quả REVIEW báo chờ người khác duyệt', async () => {
    const m = stub({ claims: [], attempts: [attempt({ externalOrderId: 'e9' })], post: () => ({ body: { claimId: 'c9', state: 'REVIEW' } }) });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container, 'Gắn đơn'));
    await flush();
    typeInto(confirmDialog()!.querySelector('textarea'), '910001');
    answerConfirm(true);
    await flush();
    typeInto(confirmDialog()!.querySelector('textarea'), 'Khách đọc nhầm một ký tự');
    answerConfirm(true);
    await flush();
    const call = m.calls.find((c) => c.url.endsWith('/attempts/a1/attach'))!;
    expect(JSON.parse(String(call.init!.body))).toEqual({ pancakeOrderId: '910001', note: 'Khách đọc nhầm một ký tự' });
    expect(r.container.textContent).toContain('đang chờ người khác duyệt');
  });

  it('bộ lọc chú ý gửi attention lên API và bỏ lọc trạng thái', async () => {
    const m = stub({ claims: [] });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    selectValue(filterOf(r.container), 'a:closed_credited');
    await flush();
    const last = m.calls.filter((c) => c.url.includes('/admin/external-claims?')).at(-1)!;
    expect(last.url).toContain('attention=closed_credited');
    expect(last.url).not.toContain('state=');
  });

  describe('các phần việc của thẻ Hôm nay (parts)', () => {
    const inboxWith = (parts: Record<string, number>) => ({
      '/admin/ops/inbox': { body: { generatedAt: '2026-10-28T03:00:00.000Z', items: [{ key: 'externalPoints', count: Object.values(parts).reduce((a, b) => a + b, 0), parts }] } },
    });
    const stubWithInbox = (parts: Record<string, number> | null) => {
      const base = stub({ claims: [] });
      const inbox = mockFetch(parts ? inboxWith(parts) : {});
      vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => (u.includes('/admin/ops/inbox') ? inbox.fn(u, i) : base.fn(u, i))));
      return base;
    };
    const lastClaimsUrl = (m: { calls: { url: string }[] }) => m.calls.filter((c) => c.url.includes('/admin/external-claims?')).at(-1)!.url;
    const chips = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('[data-attention-part]')];

    it('ô lọc kèm số cho phần có việc, phần bằng 0 không có số; không gọi hộp việc khi chỉ có quyền xem', async () => {
      stubWithInbox({ review: 0, attempts: 3, partial: 2, closed: 1, stale: 0 });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(['s:REVIEW', 'a:partial_refund', 'a:closed_credited', 'a:stale'].map((v) => optionText(r.container, v))).toEqual([
        'Chờ duyệt',
        'Hoàn một phần (2)',
        'Đơn đã đóng (1)',
        'Kẹt chờ lâu',
      ]);
      expect(chips(r.container).map((c) => c.textContent)).toEqual(['Hoàn một phần (2)', 'Đơn đã đóng (1)', 'Mã chưa ghép (3)']);
      r.unmount();
      mounted = [];
      const m = stubWithInbox({ review: 4 });
      const viewer = mount(<ExternalClaimsTab isAdmin={false} canAct={false} meId="kt1" />);
      await flush();
      expect(chips(viewer.container)).toHaveLength(0);
      expect(m.calls.some((c) => c.url.includes('/admin/ops/inbox'))).toBe(false);
    });

    it('hộp việc lỗi hoặc API cũ chưa có parts thì không hiện hàng chip, danh sách vẫn dùng được', async () => {
      stubWithInbox(null);
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(chips(r.container)).toHaveLength(0);
      expect(r.container.textContent).toContain('Không có yêu cầu nào khớp.');
    });

    it('chọn hoàn một phần gửi attention=partial_refund và bỏ lọc trạng thái; chọn chờ duyệt về state=REVIEW', async () => {
      const m = stubWithInbox({ review: 2, partial: 2 });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(filterOf(r.container).className).toContain('min-h-[44px]');
      selectValue(filterOf(r.container), 'a:partial_refund');
      await flush();
      expect(lastClaimsUrl(m)).toContain('attention=partial_refund');
      expect(lastClaimsUrl(m)).not.toContain('state=');
      expect(filterOf(r.container).value).toBe('a:partial_refund');
      selectValue(filterOf(r.container), 's:REVIEW');
      await flush();
      expect(lastClaimsUrl(m)).toContain('state=REVIEW');
      expect(lastClaimsUrl(m)).not.toContain('attention=');
      expect(filterOf(r.container).value).toBe('s:REVIEW');
    });

    it('"Chờ duyệt" đếm cả ảnh đơn', async () => {
      stubWithInbox({ review: 1, photos: 2, partial: 1 });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(optionText(r.container, 's:REVIEW')).toBe('Chờ duyệt (3)');
    });

    it('nút "Mã chưa ghép" đưa tới khối lần gửi mã, bộ lọc giữ nguyên', async () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      const m = stubWithInbox({ attempts: 3 });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(scroll).not.toHaveBeenCalled();
      click(btn(r.container, 'Mã chưa ghép (3)'));
      expect((scroll.mock.contexts[0] as HTMLElement).textContent).toContain('Lần gửi mã');
      expect(lastClaimsUrl(m)).toContain('state=REVIEW');
    });

    it('seed mở thẳng phần được chọn: hoàn một phần gửi attention=partial_refund ngay lần tải đầu, không tải trạng thái REVIEW trước', async () => {
      const m = stubWithInbox({ review: 0, partial: 2 });
      mount(<ExternalClaimsTab isAdmin canAct meId="ad1" seed={{ part: 'partial', n: 1 }} />);
      await flush();
      const urls = m.calls.filter((c) => c.url.includes('/admin/external-claims?')).map((c) => c.url);
      expect(urls[0]).toContain('attention=partial_refund');
      expect(urls.some((u) => u.includes('state=REVIEW'))).toBe(false);
    });

    it('seed lần gửi mã: giữ danh sách mặc định và cuộn tới khối lần gửi mã', async () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      const m = stubWithInbox({ attempts: 3 });
      mount(<ExternalClaimsTab isAdmin canAct meId="ad1" seed={{ part: 'attempts', n: 1 }} />);
      await flush();
      expect(lastClaimsUrl(m)).toContain('state=REVIEW');
      expect(scroll).toHaveBeenCalled();
      // Thanh "Đổi mục" dính ở đầu trang dưới khổ lg cao khoảng 61px: khối được cuộn tới phải chừa chỗ.
      const target = scroll.mock.contexts[0] as HTMLElement;
      expect(target.classList.contains('scroll-mt-20')).toBe(true);
      expect(target.classList.contains('lg:scroll-mt-4')).toBe(true);
    });
  });

  it('seed lần gửi mã: chờ danh sách yêu cầu phía trên tải xong rồi mới cuộn (danh sách làm khối này dịch xuống), và chỉ cuộn một lần', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const base = stub({ claims: [claim(), claim({ id: 'c2' })] });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: string, i?: RequestInit) => {
        if (u.includes('/admin/external-claims?')) await gate;
        return base.fn(u, i);
      }),
    );
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" seed={{ part: 'attempts', n: 1 }} />);
    await flush();
    expect(scroll).not.toHaveBeenCalled();
    release();
    await flush();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(r.container.querySelectorAll('[data-external-claim]')).toHaveLength(2);
    selectValue(filterOf(r.container), 's:');
    await flush();
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('hộp thoại Gắn đơn nói đúng luật; hộp thoại huỷ có nút Đóng thay cho Huỷ', async () => {
    stub({ claims: [claim()], attempts: [attempt()] });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    click(btn(r.container.querySelector('[data-external-attempt]')!, 'Gắn đơn'));
    await flush();
    const text = confirmDialog()!.textContent!;
    expect(text).toContain('Vẫn áp tuổi đơn, mốc bắt đầu chương trình, trần số đơn mỗi ngày và trần điểm mỗi tháng');
    expect(text).toContain('không cần người khác duyệt, thao tác được ghi vào lịch sử');
    answerConfirm(false);
    await flush();
    click(btn(r.container.querySelector('[data-external-claim]')!, 'Huỷ'));
    await flush();
    expect(confirmDialog()!.querySelector('[data-confirm="cancel"]')!.textContent).toBe('Đóng');
  });

  it('chọn trạng thái thì bỏ bộ lọc chú ý', async () => {
    const m = stub({ claims: [] });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    const select = filterOf(r.container);
    selectValue(select, 'a:stale');
    await flush();
    selectValue(select, 's:CREDITED');
    await flush();
    const last = m.calls.filter((c) => c.url.includes('/admin/external-claims?')).at(-1)!;
    expect(last.url).toContain('state=CREDITED');
    expect(last.url).not.toContain('attention=');
    expect(select.value).toBe('s:CREDITED');
  });

  describe('claim PHONE (đơn chat): thông tin người nhận và ghi chú khi SĐT xác minh cũ', () => {
    const STALE = 'SĐT xác minh đã cũ, cần kiểm người nhận';
    const phoneClaim = (over: Record<string, unknown> = {}) =>
      claim({
        kind: 'PHONE', source: 'CHAT', channel: null, reviewReason: STALE,
        memberPhoneVerifiedAt: '2026-03-01T17:30:00.000Z', memberPhoneStale: true, memberCreatedAt: '2025-12-31T18:00:00.000Z', memberDeliveredAppOrders: 3,
        ...over,
      });
    const info = (root: ParentNode) => root.querySelector('[data-member-info]');

    it('hiện mốc xác minh (giờ VN), ngày tạo tài khoản, số đơn app đã giao và nhãn cảnh báo khi mốc cũ', async () => {
      stub({ claims: [phoneClaim()] });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      const t = info(r.container)!.textContent!;
      expect(t).toContain('lúc 00:30 02/03/2026');
      expect(t).toContain('tài khoản tạo 01/01/2026');
      expect(t).toContain('3 đơn app đã giao');
      expect(t).toContain('SĐT xác minh đã cũ, kiểm người nhận');
    });

    it('mốc còn mới: không có nhãn cảnh báo; chưa từng xác minh thì ghi rõ', async () => {
      stub({ claims: [phoneClaim({ memberPhoneStale: false, reviewReason: 'Thành viên là nhân viên Tubu Tree, cần người khác duyệt' })] });
      const fresh = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(info(fresh.container)!.textContent).not.toContain('kiểm người nhận');
      fresh.unmount();
      mounted = [];
      stub({ claims: [phoneClaim({ memberPhoneVerifiedAt: null })] });
      const never = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(info(never.container)!.textContent).toContain('SĐT xác minh chưa từng');
    });

    it('claim đơn sàn (SCAN) hoặc chưa có chủ: không có dòng người nhận', async () => {
      stub({ claims: [claim()] });
      const scan = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(info(scan.container)).toBeNull();
      scan.unmount();
      mounted = [];
      stub({ claims: [phoneClaim({ userId: null, memberPhoneVerifiedAt: null, memberPhoneStale: false, memberCreatedAt: null, memberDeliveredAppOrders: null })] });
      const noOwner = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      expect(info(noOwner.container)).toBeNull();
    });

    it('duyệt claim lý do SĐT cũ: bắt buộc ghi chú, rồi gửi {note}', async () => {
      const m = stub({ claims: [phoneClaim()] });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      click(btn(r.container, 'Duyệt'));
      await flush();
      const accept = confirmDialog()!.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!;
      expect(confirmDialog()!.querySelector('textarea')).not.toBeNull();
      expect(accept.disabled).toBe(true);
      typeInto(confirmDialog()!.querySelector('textarea'), 'Đã gọi khách, đúng số');
      answerConfirm(true);
      await flush();
      const call = m.calls.find((c) => c.url.endsWith('/c1/approve'))!;
      expect(JSON.parse(String(call.init!.body))).toEqual({ note: 'Đã gọi khách, đúng số' });
      expect(r.container.textContent).toContain('Đã duyệt');
    });

    it('duyệt claim PHONE mà mốc còn mới: hộp xác nhận thường, không ô ghi chú, không gửi body', async () => {
      const m = stub({ claims: [phoneClaim({ memberPhoneStale: false, reviewReason: 'Thành viên là nhân viên Tubu Tree, cần người khác duyệt' })] });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      click(btn(r.container, 'Duyệt'));
      await flush();
      expect(confirmDialog()!.querySelector('textarea')).toBeNull();
      answerConfirm(true);
      await flush();
      const call = m.calls.find((c) => c.url.endsWith('/c1/approve'))!;
      expect(call.init?.body).toBeUndefined();
    });

    it('API vẫn trả 400 NOTE_REQUIRED khi hộp ghi chú đang mở: mở lại hộp, lỗi ngay trong hộp, giữ nội dung đã gõ', async () => {
      stub({ claims: [phoneClaim()], post: () => ({ status: 400, body: { statusCode: 400, code: 'NOTE_REQUIRED', message: 'english' } }) });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      click(btn(r.container, 'Duyệt'));
      await flush();
      typeInto(confirmDialog()!.querySelector('textarea'), 'xyz');
      answerConfirm(true);
      await flush();
      const dlg = confirmDialog()!;
      expect(dlg.querySelector('[data-input-error]')!.textContent).toContain('cần ghi chú');
      expect(dlg.textContent).not.toContain('english');
      expect(dlg.querySelector('textarea')!.value).toBe('xyz');
    });

    it('ghi chú dưới 3 ký tự thật (ok, chỉ ký tự vô hình): nêu rõ và không cho gửi; đủ 3 ký tự thì gửi', async () => {
      const m = stub({ claims: [phoneClaim()] });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      click(btn(r.container, 'Duyệt'));
      await flush();
      const accept = () => confirmDialog()!.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!;
      for (const bad of ['ok', ' a ', '\u200b\u200d\u00ad\u2800  ', 'a\u3164b']) {
        typeInto(confirmDialog()!.querySelector('textarea'), bad);
        expect(accept().disabled).toBe(true);
        expect(confirmDialog()!.querySelector('[data-input-error]')!.textContent).toBe('Ghi chú cần ít nhất 3 ký tự');
      }
      typeInto(confirmDialog()!.querySelector('textarea'), 'abc');
      expect(accept().disabled).toBe(false);
      expect(confirmDialog()!.querySelector('[data-input-error]')).toBeNull();
      answerConfirm(true);
      await flush();
      expect(m.calls.some((c) => c.url.endsWith('/c1/approve'))).toBe(true);
    });

    it('M2: REVIEW vì lý do khác mà mốc vẫn cũ: vẫn hỏi ghi chú, có nhắc không ghi SĐT đầy đủ', async () => {
      const m = stub({ claims: [phoneClaim({ reviewReason: 'Tiền hàng vượt ngưỡng tự duyệt' })] });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      click(btn(r.container, 'Duyệt'));
      await flush();
      expect(confirmDialog()!.querySelector('textarea')).not.toBeNull();
      expect(confirmDialog()!.textContent).toContain('Không ghi số điện thoại đầy đủ vào ghi chú.');
      typeInto(confirmDialog()!.querySelector('textarea'), 'Đã gọi khách');
      answerConfirm(true);
      await flush();
      const call = m.calls.find((c) => c.url.endsWith('/c1/approve'))!;
      expect(JSON.parse(String(call.init!.body))).toEqual({ note: 'Đã gọi khách' });
    });

    it('M3: danh sách báo mốc còn mới nhưng API đòi ghi chú (400 NOTE_REQUIRED): mở hộp ghi chú cho claim đó rồi gửi lại kèm note', async () => {
      let n = 0;
      const m = stub({
        claims: [phoneClaim({ memberPhoneStale: false, reviewReason: 'Tiền hàng vượt ngưỡng tự duyệt' })],
        post: () => (++n === 1 ? { status: 400, body: { statusCode: 400, code: 'NOTE_REQUIRED', message: 'english' } } : { body: { id: 'c1', state: 'PENDING' } }),
      });
      const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
      await flush();
      click(btn(r.container, 'Duyệt'));
      await flush();
      expect(confirmDialog()!.querySelector('textarea')).toBeNull();
      answerConfirm(true);
      await flush();
      expect(confirmDialog()!.querySelector('textarea')).not.toBeNull();
      expect(r.container.querySelector('[role="alert"]')).toBeNull();
      typeInto(confirmDialog()!.querySelector('textarea'), 'Gọi khách xác nhận');
      answerConfirm(true);
      await flush();
      const approves = m.calls.filter((c) => c.url.endsWith('/c1/approve'));
      expect(approves).toHaveLength(2);
      expect(approves[0]!.init?.body).toBeUndefined();
      expect(JSON.parse(String(approves[1]!.init!.body))).toEqual({ note: 'Gọi khách xác nhận' });
      expect(r.container.textContent).toContain('Đã duyệt');
    });
  });

  it('D7-17: danh sách và chi tiết claim dùng dt/dd gói trong div', async () => {
    stub({ events: [] });
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    expect(r.container.querySelector('dl')).not.toBeNull();
    expect(dlProblems(r.container)).toEqual([]);
    click(btn(r.container, 'Chi tiết'));
    await flush();
    expect(r.container.querySelector('[data-claim-detail]')).not.toBeNull();
    expect(dlProblems(r.container)).toEqual([]);
    expect(r.container.querySelector('[data-claim-events]')).not.toBeNull();
  });
});

describe('w17-03: nút duyệt nhanh SĐT cũ', () => {
  const BTN = 'Duyệt nhanh đơn chat SĐT đã từng nhận app';

  it('CSKH và admin thấy nút ở danh sách Cần duyệt; Kế toán (chỉ xem) không thấy; đổi sang trạng thái khác thì ẩn', async () => {
    stub();
    const cskh = mount(<ExternalClaimsTab isAdmin={false} canAct meId="cs1" />);
    await flush();
    expect(buttons(cskh.container)).toContain(BTN);
    selectValue(filterOf(cskh.container), 's:PENDING');
    await flush();
    expect(buttons(cskh.container)).not.toContain(BTN);
    cskh.unmount();
    mounted = [];

    stub();
    const admin = mount(<ExternalClaimsTab isAdmin canAct meId="ad1" />);
    await flush();
    expect(buttons(admin.container)).toContain(BTN);
    admin.unmount();
    mounted = [];

    stub();
    const ketoan = mount(<ExternalClaimsTab isAdmin={false} canAct={false} meId="kt1" />);
    await flush();
    expect(buttons(ketoan.container)).not.toContain(BTN);
  });

  it('mở tab không tự gọi duyệt nhanh', async () => {
    const m = stub();
    mount(<ExternalClaimsTab isAdmin={false} canAct meId="cs1" />);
    await flush();
    expect(m.calls.some((x) => x.url.includes('stale-phone-batch'))).toBe(false);
  });
});

describe('ExternalClaimsTab: tín hiệu duyệt đơn sàn thiếu SĐT (W45)', () => {
  const scan = claim({
    channel: 'lazada', kind: 'SCAN', phoneMatch: 'NO_DATA', orderPhoneMasked: '***', reviewReason: 'Đơn sàn không có thông tin SĐT để đối chiếu tự động',
    memberPhoneVerifiedAt: '2026-11-01T03:00:00.000Z', memberPhoneStale: false, memberCreatedAt: '2026-05-02T03:00:00.000Z', memberDeliveredAppOrders: 3,
    memberCreditedMarketplaceClaims: 2, itemSummary: '3 sản phẩm, 2 dòng: 2 × 115.000đ, 1 × 20.000đ', recipientNameMatch: 'PARTIAL',
  });

  it('dòng SCAN có thành viên: mốc xác minh, tuổi tài khoản, đơn app, đơn sàn đã cộng, kết luận tên, giỏ hàng; không đòi ghi chú SĐT cũ', async () => {
    stub({ claims: [scan] });
    const r = mount(<ExternalClaimsTab isAdmin={false} canAct meId="s1" />);
    await flush();
    const li = r.container.querySelector('[data-external-claim="c1"]')!;
    const member = li.querySelector('[data-member-info]')!;
    expect(member.textContent).toContain('Thành viên:');
    expect(member.textContent).toContain('3 đơn app đã giao · 2 đơn sàn khác đã cộng điểm');
    expect(member.querySelector('[data-recipient-name="PARTIAL"]')!.textContent).toBe('Tên người nhận gần khớp');
    expect(member.textContent).not.toContain('SĐT xác minh đã cũ');
    expect(li.querySelector('[data-item-summary]')!.textContent).toBe('3 sản phẩm, 2 dòng: 2 × 115.000đ, 1 × 20.000đ');
    expect(dlProblems(li)).toEqual([]);
  });

  it('API cũ chưa trả tín hiệu SCAN: không hiện khối thành viên hay giỏ hàng', async () => {
    stub({ claims: [claim({ kind: 'SCAN' })] });
    const r = mount(<ExternalClaimsTab isAdmin={false} canAct meId="s1" />);
    await flush();
    expect(r.container.querySelector('[data-member-info]')).toBeNull();
    expect(r.container.querySelector('[data-item-summary]')).toBeNull();
  });

  it('tab Chờ duyệt: CSKH và ADMIN thấy cả hai nút duyệt nhanh; KE_TOAN không; mở tab không gọi lượt nào', async () => {
    for (const [who, visible] of [[{ isAdmin: true, canAct: true }, true], [{ isAdmin: false, canAct: true }, true], [{ isAdmin: false, canAct: false }, false]] as const) {
      const m = stub({ claims: [scan] });
      const r = mount(<ExternalClaimsTab {...who} meId="x1" />);
      await flush();
      const labels = buttons(r.container);
      expect(labels.includes('Duyệt nhanh đơn Lazada đủ điều kiện')).toBe(visible);
      expect(labels.includes('Duyệt nhanh đơn chat SĐT đã từng nhận app')).toBe(visible);
      expect(m.calls.some((x) => x.url.includes('no-phone-batch') || x.url.includes('stale-phone-batch'))).toBe(false);
      r.unmount();
      mounted = [];
    }
  });
});

describe('ExternalClaimsTab: phễu, cài đặt và thẻ in mã QR (W43)', () => {
  const configCalls = (m: ReturnType<typeof stub>) => m.calls.filter((c) => c.url.includes('/admin/config') && !c.url.includes('category='));

  it('ADMIN, CSKH và KE_TOAN đều thấy thẻ phễu kỳ 30 ngày, đổi chip thì tải đúng kỳ; tab vẫn đúng một <h2>', async () => {
    for (const who of [{ isAdmin: true, canAct: true }, { isAdmin: false, canAct: true }, { isAdmin: false, canAct: false }]) {
      const m = stub();
      const r = mount(<ExternalClaimsTab {...who} meId="x1" />);
      await flush();
      const card = await openFunnel(r.container);
      expect(card.querySelector('h3')!.textContent).toBe('Phễu tích điểm đơn sàn');
      expect(r.container.querySelectorAll('h2')).toHaveLength(1);
      expect(card.textContent).toContain('Lượt gửi mã: 1.250 (quét 900, gõ tay 300)');
      expect(card.querySelector('[data-funnel-no-phone]')!.textContent).toBe('31 yêu cầu phải duyệt, 9 còn đang chờ');
      expect(card.querySelector('[data-funnel-people]')!.textContent).toBe('700 (480 đã có điểm, 120 đang chờ, 100 chưa được nhận)');
      expect(card.querySelector('[data-funnel-rejections]')!.textContent).toBe('nhập sai SĐT người nhận 40; đơn quá cũ 11');
      expect(card.querySelector('[data-funnel-goods]')!.textContent).toBe('6 yêu cầu phải chờ, 2 còn đang chờ');
      expect(card.textContent).toContain('Quay lại mua trên Mini App hoặc web: 96 khách (20,0% số khách đã cộng điểm), 130 đơn');
      expect(dlProblems(card)).toEqual([]);
      expect(m.calls.some((c) => c.url.includes('/admin/external-claims/funnel?period=30d'))).toBe(true);
      click(btn(card, '7 ngày'));
      await flush();
      expect(m.calls.some((c) => c.url.includes('/admin/external-claims/funnel?period=7d'))).toBe(true);
      expect(btn(card, '7 ngày')!.getAttribute('aria-pressed')).toBe('true');
      expect(card.textContent).not.toMatch(/funnel|o2o/i);
      r.unmount();
      mounted = [];
    }
  });

  it('W68 "Xác nhận yếu": dòng phễu có số phải duyệt / đang chờ; nút xem mở danh sách lọc attention=weak_confirm, bỏ lọc trạng thái', async () => {
    const m = stub({ claims: [] });
    const r = mount(<ExternalClaimsTab isAdmin={false} canAct meId="s1" />);
    await flush();
    const card = await openFunnel(r.container);
    expect(card.querySelector('[data-funnel-weak-confirm]')!.textContent).toBe('14 yêu cầu phải duyệt, 5 còn đang chờ');
    expect(card.textContent).toContain('Xác nhận yếu (khách nhập đúng 4 số cuối nhưng đơn sàn chỉ hiện 2 số để so)');
    expect(dlProblems(card)).toEqual([]);
    click(card.querySelector<HTMLButtonElement>('[data-funnel-weak-open]'));
    await flush();
    const last = m.calls.filter((c) => c.url.includes('/admin/external-claims?')).at(-1)!;
    expect(last.url).toContain('attention=weak_confirm');
    expect(last.url).not.toContain('state=');
    expect(filterOf(r.container).value).toBe('a:weak_confirm');
    expect(document.activeElement).toBe(filterOf(r.container));
  });

  it('W68: hết yêu cầu đang chờ thì không có nút xem; API cũ không trả weakConfirm thì không có dòng', async () => {
    const m = mockFetch({
      [EXTERNAL_FUNNEL_PATH]: { body: { ...EXTERNAL_FUNNEL, weakConfirm: { review: 3, waiting: 0 } } },
      '/admin/external-claims/attempts?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
      '/admin/external-claims?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const r = mount(<ExternalClaimsTab isAdmin={false} canAct meId="s1" />);
    await flush();
    const card = await openFunnel(r.container);
    expect(card.querySelector('[data-funnel-weak-confirm]')!.textContent).toBe('3 yêu cầu phải duyệt, 0 còn đang chờ');
    expect(card.querySelector('[data-funnel-weak-open]')).toBeNull();
    r.unmount();
    mounted = [];

    const { weakConfirm: _drop, ...old } = EXTERNAL_FUNNEL;
    const m2 = mockFetch({
      [EXTERNAL_FUNNEL_PATH]: { body: old },
      '/admin/external-claims/attempts?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
      '/admin/external-claims?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
    });
    vi.stubGlobal('fetch', vi.fn(m2.fn));
    const r2 = mount(<ExternalClaimsTab isAdmin={false} canAct meId="s1" />);
    await flush();
    expect((await openFunnel(r2.container)).querySelector('[data-funnel-no-phone]')).not.toBeNull();
    expect(r2.container.querySelector('[data-funnel-weak-confirm]')).toBeNull();
  });

  it('W68: dòng có cờ weakPhoneConfirm hiện huy hiệu "Xác nhận yếu"; dòng khác không', async () => {
    stub({ claims: [claim({ weakPhoneConfirm: true, reviewReason: 'Khách nhập đúng 4 số cuối nhưng đơn sàn chỉ hiện 2 số cuối để đối chiếu — chờ CSKH kiểm' }), claim({ id: 'c2' })] });
    const r = mount(<ExternalClaimsTab isAdmin={false} canAct meId="s1" />);
    await flush();
    const weak = r.container.querySelector('[data-external-claim="c1"]')!;
    expect(weak.querySelector('[data-weak-confirm]')!.textContent).toBe('Xác nhận yếu');
    expect(r.container.querySelector('[data-external-claim="c2"] [data-weak-confirm]')).toBeNull();
  });

  it('mã hết trần tháng: ghi rõ khách đã đủ điểm, khoá Duyệt kèm lý do, vẫn huỷ được; dòng khác duyệt bình thường', async () => {
    stub({ claims: [claim({ points: 0, monthCapFull: true }), claim({ id: 'c2' })] });
    const r = mount(<ExternalClaimsTab isAdmin={false} canAct meId="s1" />);
    await flush();
    const full = r.container.querySelector('[data-external-claim="c1"]')!;
    expect(full.querySelector('[data-month-cap-full]')!.textContent).toBe('Khách đã đủ điểm tháng này');
    const approve = btn(full, 'Duyệt') as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    expect(full.querySelector(`#${approve.getAttribute('aria-describedby')}`)!.textContent).toContain('Huỷ yêu cầu để đóng');
    expect((btn(full, 'Huỷ') as HTMLButtonElement).disabled).toBe(false);
    const other = r.container.querySelector('[data-external-claim="c2"]')!;
    expect(other.querySelector('[data-month-cap-full]')).toBeNull();
    expect((btn(other, 'Duyệt') as HTMLButtonElement).disabled).toBe(false);
  });

  it('phễu lỗi: câu lỗi kèm Thử lại, bấm thì tải lại', async () => {
    const m = stub();
    let fail = true;
    const base = m.fn;
    vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => (u.includes('/funnel') && fail ? Promise.resolve(new Response('{}', { status: 500 })) : base(u, i))));
    const r = mount(<ExternalClaimsTab isAdmin={false} canAct={false} meId="kt1" />);
    await flush();
    const card = await openFunnel(r.container);
    expect(card.textContent).toContain('Không tải được số liệu.');
    fail = false;
    click(btn(card, 'Thử lại'));
    await flush();
    expect(card.textContent).toContain('Đơn sàn tìm thấy: 820');
  });

  it('ADMIN: "Cài đặt và thẻ in mã QR" đóng sẵn, chưa gọi /admin/config; mở ra mới tải cài đặt và hiện thẻ QR', async () => {
    const m = stub();
    const base = m.fn;
    const config = mockFetch({ '/admin/config': { body: [] } });
    vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => (u.includes('/admin/config') ? config.fn(u, i) : base(u, i))));
    const r = mount(<ExternalClaimsTab isAdmin canAct meId="admin1" />);
    await flush();
    const details = r.container.querySelector<HTMLDetailsElement>('[data-external-setup]')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe('Cài đặt và thẻ in mã QR');
    expect(config.calls.filter((c) => !c.url.includes('category='))).toHaveLength(0);
    expect(details.querySelector('[data-external-o2o-settings]')).toBeNull();

    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    await flush();
    expect(config.calls.filter((c) => !c.url.includes('category='))).toHaveLength(1);
    expect(details.querySelector('[data-external-o2o-settings] h3')!.textContent).toBe('Cài đặt tích điểm đơn sàn');
    expect(details.querySelector('[data-external-insert-qr] h3')!.textContent).toBe('Thẻ in mã QR về web');
    expect(r.container.querySelectorAll('h2')).toHaveLength(1);

    // Đóng lại rồi mở: thẻ giữ nguyên (chữ đang gõ còn), không tải lại cấu hình.
    const tag = details.querySelector<HTMLInputElement>('[data-external-insert-qr] input')!;
    typeInto(tag, 'box-2026-11');
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
    await flush();
    expect(details.querySelector('[data-external-o2o-settings]')).not.toBeNull();
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    await flush();
    expect(details.querySelector<HTMLInputElement>('[data-external-insert-qr] input')!.value).toBe('box-2026-11');
    expect(config.calls.filter((c) => !c.url.includes('category='))).toHaveLength(1);
  });

  it('CSKH và KE_TOAN: không có phần cài đặt, không gọi /admin/config lần nào', async () => {
    for (const who of [{ isAdmin: false, canAct: true }, { isAdmin: false, canAct: false }]) {
      const m = stub();
      const r = mount(<ExternalClaimsTab {...who} meId="s1" />);
      await flush();
      expect(r.container.querySelector('[data-external-setup]')).toBeNull();
      expect(r.container.textContent).not.toContain('Cài đặt và thẻ in mã QR');
      expect(m.calls.filter((c) => c.url.includes('/admin/config'))).toHaveLength(0);
      expect(configCalls(m)).toHaveLength(0);
      r.unmount();
      mounted = [];
    }
  });
});
