// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExternalPhotoClaimsSection, PHOTO_VOID_LABEL, suggestPoints } from './external-photo-claims';
import { useOpsInbox } from './use-ops-inbox';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const ROW = {
  id: 'p1',
  code: 'SPXVN0123456789',
  channel: 'shopee',
  phone: '0901000001',
  member: true,
  photoCount: 1,
  state: 'REVIEW',
  orderValue: null,
  points: null,
  voidCode: null,
  staffNote: null,
  decidedByName: null,
  decidedAt: null,
  createdAt: '2026-12-12T03:00:00.000Z',
  lookupUrl: 'https://spx.vn/track?SPXVN0123456789',
  autoClaimed: false,
  own: false,
};
const PHOTO = 'data:image/jpeg;base64,/9j/AAAA';
const LIST = (rows = [ROW]) => ({ data: rows, meta: { page: 1, limit: 20, total: rows.length }, reviewCount: rows.length, earnPct: 5, softCapPoints: 100_000, hardCapPoints: 200_000 });

function stub(opts: { rows?: (typeof ROW)[]; approve?: (body: Record<string, unknown>) => { status?: number; body: unknown } } = {}) {
  const approvals: Record<string, unknown>[] = [];
  const rejects: Record<string, unknown>[] = [];
  const m = mockFetch({
    '/approve': (init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      approvals.push(body);
      return opts.approve ? opts.approve(body) : { body: { id: 'p1', state: 'CREDITED', points: body.points } };
    },
    '/reject': (init) => {
      rejects.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return { body: { id: 'p1', state: 'VOIDED' } };
    },
    '/photos': { body: { id: 'p1', photos: [PHOTO] } },
    '/admin/external-photo-claims': { body: LIST(opts.rows) },
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  return { m, approvals, rejects };
}

const mount = async (canAct = true) => {
  const r = render(<ExternalPhotoClaimsSection canAct={canAct} />);
  mounted.push(r);
  await flush();
  return r.container;
};
const field = (c: HTMLElement, label: string) => Array.from(c.querySelectorAll('label')).find((l) => l.textContent?.startsWith(label))!.querySelector('input')!;

describe('R52 admin: ảnh đơn chờ duyệt', () => {
  it('nút sao chép mã và SĐT chép đúng chữ vào clipboard', async () => {
    stub();
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const c = await mount();
    click(byText(c, 'button', /Sao chép mã/));
    await flush(2);
    expect(writeText).toHaveBeenLastCalledWith('SPXVN0123456789');
    click(byText(c, 'button', /Sao chép SĐT/));
    await flush(2);
    expect(writeText).toHaveBeenLastCalledWith('0901000001');
    expect(byText(c, 'button', /Đã chép/)).not.toBeNull();
  });

  it('link tra vận đơn; R61 E3: danh sách chỉ có số ảnh, bấm "Xem 1 ảnh đơn" mới tải ảnh dòng đó; ảnh bấm để xem to, đóng lại được', async () => {
    const { m } = stub();
    const c = await mount();
    expect(byText(c, 'a', 'Tra vận đơn')!.getAttribute('href')).toBe(ROW.lookupUrl);
    expect(c.querySelector('button[aria-label="Xem to ảnh 1"]')).toBeNull();
    expect(m.calls.some((x) => x.url.includes('/photos'))).toBe(false);
    click(byText(c, 'button', 'Xem 1 ảnh đơn'));
    await flush(3);
    expect(m.calls.filter((x) => x.url.includes('/admin/external-photo-claims/p1/photos'))).toHaveLength(1);
    click(c.querySelector('button[aria-label="Xem to ảnh 1"]'));
    expect(c.querySelector('[role="dialog"] img')!.getAttribute('src')).toBe(PHOTO);
    click(byText(c, '[role="dialog"] button', 'Đóng'));
    expect(c.querySelector('[role="dialog"]')).toBeNull();
  });

  it('nhập giá trị đơn thì có điểm gợi ý 5%, bấm gợi ý rồi duyệt: gửi điểm + giá trị đơn', async () => {
    const s = stub();
    const c = await mount();
    typeInto(field(c, 'Giá trị đơn'), '300.000');
    click(c.querySelector('[data-photo-suggest]'));
    expect(field(c, 'Số điểm cộng').value).toBe('15000');
    click(c.querySelector('[data-photo-approve]'));
    await flush();
    expect(s.approvals).toEqual([{ points: 15_000, orderValue: 300_000 }]);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã cộng 15.000 điểm');
  });

  it('duyệt xong thì số trên thẻ Hôm nay được tải lại ngay, vì thẻ đếm cả ảnh đơn', async () => {
    const inboxCalls = vi.fn();
    const { m } = stub();
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => {
      if (!u.includes('/admin/ops/inbox')) return m.fn(u, i);
      inboxCalls();
      return new Response(JSON.stringify({ generatedAt: '2026-12-23T03:00:00.000Z', items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const Inbox = () => {
      useOpsInbox({ enabled: true, retry: false });
      return null;
    };
    const r = render(<><Inbox /><ExternalPhotoClaimsSection canAct /></>);
    mounted.push(r);
    await flush();
    const before = inboxCalls.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    typeInto(field(r.container, 'Số điểm cộng'), '1000');
    click(r.container.querySelector('[data-photo-approve]'));
    await flush();
    expect(inboxCalls.mock.calls.length).toBeGreaterThan(before);
  });

  it('máy chủ đòi xác nhận lần hai: hỏi, đồng ý thì gửi lại với confirmHigh', async () => {
    const s = stub({ approve: (b) => (b.confirmHigh ? { body: { id: 'p1', state: 'CREDITED', points: b.points } } : { status: 409, body: { code: 'POINTS_CONFIRM_REQUIRED', message: 'Số điểm lớn hơn mức thường gặp.' } }) });
    const c = await mount();
    typeInto(field(c, 'Số điểm cộng'), '150000');
    click(c.querySelector('[data-photo-approve]'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('lớn hơn mức thường gặp');
    answerConfirm(true);
    await flush();
    expect(s.approvals).toEqual([{ points: 150_000 }, { points: 150_000, confirmHigh: true }]);
  });

  it('điểm vượt trần cứng: chặn ngay ở trình duyệt, không gọi API', async () => {
    const s = stub();
    const c = await mount();
    typeInto(field(c, 'Số điểm cộng'), '300000');
    click(c.querySelector('[data-photo-approve]'));
    await flush();
    expect(s.approvals).toHaveLength(0);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('vượt trần');
  });

  it('từ chối: phải chọn lý do, xác nhận rồi gửi mã lý do', async () => {
    const s = stub();
    const c = await mount();
    click(c.querySelector('[data-photo-reject]'));
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Chọn lý do từ chối.');
    selectValue(c.querySelector('select[aria-label="Lý do từ chối"]'), 'NOT_DELIVERED');
    click(c.querySelector('[data-photo-reject]'));
    await flush();
    expect(confirmDialog()?.textContent).toContain(PHOTO_VOID_LABEL.NOT_DELIVERED);
    answerConfirm(true);
    await flush();
    expect(s.rejects).toEqual([{ voidCode: 'NOT_DELIVERED' }]);
  });

  it('yêu cầu của chính mình hoặc chỉ xem: không bấm duyệt/từ chối được', async () => {
    stub({ rows: [{ ...ROW, own: true }] });
    const c = await mount();
    expect(c.textContent).toContain('người khác phải duyệt');
    expect(c.querySelector<HTMLButtonElement>('[data-photo-approve]')!.disabled).toBe(true);
    expect(c.querySelector<HTMLButtonElement>('[data-photo-reject]')!.disabled).toBe(true);
    mounted.forEach((m) => m.unmount());
    mounted = [];
    stub();
    const ro = await mount(false);
    expect(ro.querySelector('[data-photo-approve]')).toBeNull();
    expect(byText(ro, 'button', /Sao chép mã/)).not.toBeNull();
  });

  it('vai chỉ xem (Kế toán): máy chủ trả SĐT chỉ 3 số cuối, không có nút sao chép SĐT, không có nút xem ảnh đơn', async () => {
    const { m } = stub({ rows: [{ ...ROW, phone: '*******001', phoneMasked: true } as typeof ROW] });
    const c = await mount(false);
    expect(c.querySelector('[data-photo-phone]')?.textContent).toBe('*******001');
    expect(c.querySelector('[data-photo-load]')).toBeNull();
    expect(m.calls.some((x) => x.url.includes('/photos'))).toBe(false);
    expect(Array.from(c.querySelectorAll('button')).some((b) => /Sao chép SĐT/.test(b.textContent ?? ''))).toBe(false);
    expect(Array.from(c.querySelectorAll('button')).some((b) => /Sao chép mã/.test(b.textContent ?? ''))).toBe(true);
  });

  it('không có yêu cầu chờ duyệt: ẩn cả khối', async () => {
    stub({ rows: [] });
    const c = await mount();
    expect(c.querySelector('[data-photo-claims]')).toBeNull();
  });

  it('suggestPoints làm tròn xuống, trống khi chưa có giá trị', () => {
    expect(suggestPoints(123_456, 5)).toBe(6172);
    expect(suggestPoints(null, 5)).toBeNull();
  });
});
