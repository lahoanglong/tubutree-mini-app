// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest';
import { CatalogBulkEdit, buildOp, localToIso } from './catalog-bulk-edit';
import { answerConfirm, byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import type { BulkPlan } from './catalog-quality-api';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const HITS = [
  { id: 'p1', name: 'Nước rửa chén', slug: 'nuoc-rua-chen', brand: null, thumbnail: null, isActive: true, variations: [] },
  { id: 'p2', name: 'Nước giặt', slug: 'nuoc-giat', brand: null, thumbnail: null, isActive: false, variations: [] },
];
const PLAN: BulkPlan = {
  kind: 'VISIBILITY',
  planHash: 'hash-1',
  counts: { total: 2, apply: 1, skipped: 1 },
  lines: [
    { productId: 'p1', productName: 'Nước rửa chén', variationId: null, variationName: null, before: 'Đang hiện', after: 'Đang ẩn', skip: null },
    { productId: 'p2', productName: 'Nước giặt', variationId: null, variationName: null, before: 'Đang ẩn', after: 'Đang ẩn', skip: 'Đã ẩn rồi.' },
  ],
};

function setup(over: { apply?: { status?: number; body: unknown }; preview?: { status?: number; body: unknown } } = {}) {
  const api = mockFetch({
    '/admin/products/search': { body: HITS },
    '/admin/catalog-products/bulk/preview': over.preview ?? { body: PLAN },
    '/admin/catalog-products/bulk/apply': over.apply ?? { body: { kind: 'VISIBILITY', applied: 1, skipped: 1 } },
  });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<CatalogBulkEdit />);
  mounted.push(r);
  return { ...r, calls: api.calls };
}
const bodyOf = (calls: { url: string; init?: RequestInit }[], part: string) => JSON.parse(String(calls.find((c) => c.url.includes(part))!.init!.body));

async function open(c: HTMLElement) {
  click(byText(c, 'button', /Sửa sản phẩm hàng loạt/));
  await flush();
}
async function pick(c: HTMLElement, name: string) {
  typeInto(c.querySelector('#bulk-search'), 'nước');
  await flush(8);
  click(c.querySelector(`button[aria-label="Thêm ${name}"]`));
  await flush();
}

describe('buildOp', () => {
  const F = { isActive: false, add: '', remove: '', title: '', startAt: '', endAt: '', discountPct: '10', quota: '10' };
  it('thiếu sản phẩm / nhãn / thông tin Giờ vàng → nói thiếu gì', () => {
    expect(buildOp('VISIBILITY', [], F).problem).toContain('ít nhất một sản phẩm');
    expect(buildOp('TAGS', ['p1'], F).problem).toContain('Nhập nhãn');
    expect(buildOp('FLASH', ['p1'], F).problem).toContain('tên đợt');
    expect(buildOp('FLASH', ['p1'], { ...F, title: 'Mừng 12.12' }).problem).toContain('giờ bắt đầu');
    expect(buildOp('FLASH', ['p1'], { ...F, title: 'Mừng 12.12', startAt: '2026-12-12T00:00', endAt: '2026-12-12T23:00', discountPct: '95' }).problem).toContain('1 tới 90');
    expect(buildOp('FLASH', ['p1'], { ...F, title: 'Mừng 12.12', startAt: '2026-12-12T00:00', endAt: '2026-12-12T23:00', quota: '0' }).problem).toContain('từ 1 trở lên');
  });
  it('đủ thông tin: tách nhãn theo dấu phẩy, giờ đổi sang ISO', () => {
    expect(buildOp('TAGS', ['p1'], { ...F, add: ' 12.12 , Tết ', remove: 'cũ' }).op).toEqual({ kind: 'TAGS', productIds: ['p1'], add: ['12.12', 'Tết'], remove: ['cũ'] });
    const f = buildOp('FLASH', ['p1'], { ...F, title: ' Mừng 12.12 ', startAt: '2026-12-12T00:00', endAt: '2026-12-12T23:00', discountPct: '20', quota: '5' });
    expect(f.problem).toBeNull();
    expect(f.op).toMatchObject({ kind: 'FLASH', title: 'Mừng 12.12', discountPct: 20, quota: 5 });
    expect(f.op!.startAt).toBe(localToIso('2026-12-12T00:00'));
    expect(localToIso('')).toBeUndefined();
    expect(localToIso('xx')).toBeUndefined();
  });
});

describe('buildOp: giờ nhập là giờ Việt Nam dù máy admin ở múi giờ khác', () => {
  const F = { isActive: false, add: '', remove: '', title: '', startAt: '', endAt: '', discountPct: '10', quota: '10' };
  // Máy admin ở UTC-5: mã tính theo giờ máy sẽ đổi 00:00 ngày 12/12 thành 05:00Z (12:00 VN) thay vì 17:00Z ngày 11/12.
  const realTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  });

  it('00:00–02:00 ngày 12/12 (VN) đổi đúng sang 17:00Z–19:00Z ngày 11/12', () => {
    const r = buildOp('FLASH', ['p1'], { ...F, title: 'Test', startAt: '2026-12-12T00:00', endAt: '2026-12-12T02:00', discountPct: '10', quota: '5' });
    expect(r.problem).toBeNull();
    expect(r.op!.startAt).toBe('2026-12-11T17:00:00.000Z');
    expect(r.op!.endAt).toBe('2026-12-11T19:00:00.000Z');
  });

  it('localToIso: giờ VN, rỗng/sai vẫn undefined', () => {
    expect(localToIso('2026-12-12T08:30')).toBe('2026-12-12T01:30:00.000Z');
    expect(localToIso('')).toBeUndefined();
    expect(localToIso('xx')).toBeUndefined();
  });
});

describe('CatalogBulkEdit', () => {
  it('đóng mặc định, không gọi API; mở rồi mới có biểu mẫu', async () => {
    const { container, calls } = setup();
    await flush();
    expect(container.querySelector('#bulk-search')).toBeNull();
    expect(calls).toHaveLength(0);
    await open(container);
    expect(container.querySelector('#bulk-search')).not.toBeNull();
  });

  it('chưa chọn sản phẩm: nút Xem trước tắt', async () => {
    const { container } = setup();
    await open(container);
    expect((byText(container, 'button', 'Xem trước') as HTMLButtonElement).disabled).toBe(true);
  });

  it('chọn sản phẩm → xem trước gửi đúng lệnh; bảng nêu trước → sau và lý do bỏ qua; chưa áp dụng thì chưa gọi apply', async () => {
    const { container, calls } = setup();
    await open(container);
    await pick(container, 'Nước rửa chén');
    await pick(container, 'Nước giặt');
    expect(container.textContent).toContain('Đã chọn 2 / 100 sản phẩm');
    click(byText(container, 'button', 'Xem trước'));
    await flush(8);
    expect(bodyOf(calls, 'bulk/preview')).toEqual({ kind: 'VISIBILITY', productIds: ['p1', 'p2'], isActive: false });
    const plan = container.querySelector('[data-testid="bulk-plan"]')!;
    expect(plan.textContent).toContain('1 dòng sẽ đổi, 1 dòng bỏ qua');
    expect(plan.textContent).toContain('Đang hiện → Đang ẩn');
    expect(plan.textContent).toContain('Đã ẩn rồi.');
    expect(calls.some((c) => c.url.includes('bulk/apply'))).toBe(false);
  });

  it('áp dụng: hỏi xác nhận, gửi đúng planHash; huỷ xác nhận thì không gửi', async () => {
    const { container, calls } = setup();
    await open(container);
    await pick(container, 'Nước rửa chén');
    click(byText(container, 'button', 'Xem trước'));
    await flush(8);
    click(byText(container, 'button', 'Áp dụng 1 dòng'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(calls.some((c) => c.url.includes('bulk/apply'))).toBe(false);
    click(byText(container, 'button', 'Áp dụng 1 dòng'));
    await flush();
    answerConfirm(true);
    await flush(8);
    expect(bodyOf(calls, 'bulk/apply')).toEqual({ kind: 'VISIBILITY', productIds: ['p1'], isActive: false, planHash: 'hash-1' });
    expect(container.textContent).toContain('Đã áp dụng cho 1 sản phẩm');
    expect(container.querySelector('[data-testid="bulk-plan"]')).toBeNull(); // kế hoạch cũ bị bỏ sau khi áp dụng
  });

  it('đổi bất cứ thứ gì sau khi xem trước (hay bỏ một sản phẩm) → bảng xem trước biến mất, phải xem trước lại', async () => {
    const { container } = setup();
    await open(container);
    await pick(container, 'Nước rửa chén');
    click(byText(container, 'button', 'Xem trước'));
    await flush(8);
    expect(container.querySelector('[data-testid="bulk-plan"]')).not.toBeNull();
    click(byText(container, 'button', 'Hiện'));
    await flush();
    expect(container.querySelector('[data-testid="bulk-plan"]')).toBeNull();
  });

  it('409 khi áp dụng (dữ liệu đã đổi): báo lỗi và bỏ kế hoạch cũ', async () => {
    const { container } = setup({ apply: { status: 409, body: { message: 'Dữ liệu đã đổi từ lúc xem trước. Bấm xem trước lại rồi áp dụng.' } } });
    await open(container);
    await pick(container, 'Nước rửa chén');
    click(byText(container, 'button', 'Xem trước'));
    await flush(8);
    click(byText(container, 'button', 'Áp dụng 1 dòng'));
    await flush();
    answerConfirm(true);
    await flush(8);
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Dữ liệu đã đổi');
    expect(container.querySelector('[data-testid="bulk-plan"]')).toBeNull();
  });

  it('Giờ vàng: gửi tên, khung giờ ISO, mức giảm và số suất; kết quả nêu số dòng lỗi', async () => {
    const flashPlan: BulkPlan = { ...PLAN, kind: 'FLASH', lines: [{ ...PLAN.lines[0]!, variationId: 'v1', variationName: '500ml', before: '100.000đ', after: '80.000đ · 10 suất' }], counts: { total: 1, apply: 1, skipped: 0 } };
    const { container, calls } = setup({ preview: { body: flashPlan }, apply: { body: { kind: 'FLASH', applied: 1, skipped: 0, saleId: 's1', failed: [{ variationId: 'v9', name: 'Nước giặt · 2L', message: 'Sản phẩm đã có trong đợt flash khác.' }] } } });
    await open(container);
    await pick(container, 'Nước rửa chén');
    click(byText(container, 'button', 'Giá Giờ vàng theo khung giờ'));
    await flush();
    typeInto(container.querySelector('#bulk-title'), 'Mừng 12.12');
    typeInto(container.querySelector('#bulk-start'), '2026-12-12T00:00');
    typeInto(container.querySelector('#bulk-end'), '2026-12-12T23:00');
    typeInto(container.querySelector('#bulk-pct'), '20');
    typeInto(container.querySelector('#bulk-quota'), '5');
    click(byText(container, 'button', 'Xem trước'));
    await flush(8);
    expect(bodyOf(calls, 'bulk/preview')).toMatchObject({ kind: 'FLASH', title: 'Mừng 12.12', discountPct: 20, quota: 5, productIds: ['p1'] });
    expect(container.textContent).toContain('80.000đ · 10 suất');
    click(byText(container, 'button', 'Áp dụng 1 dòng'));
    await flush();
    answerConfirm(true);
    await flush(8);
    expect(container.textContent).toContain('Đã tạo đợt Giờ vàng: 1 dòng giá, 1 dòng lỗi.');
    expect(container.textContent).toContain('Nước giặt · 2L');
    expect(container.textContent).toContain('Sản phẩm đã có trong đợt flash khác.');
  });
});
