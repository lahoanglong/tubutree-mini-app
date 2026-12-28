// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CommissionRatesTab } from './commission-rates-tab';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import type { CommissionRatesPage, RateImportPreview } from '@/lib/commission-rates';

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

const PAGE: CommissionRatesPage = {
  items: [
    {
      id: 'p1',
      name: 'Nước rửa chén',
      thumbnail: null,
      brand: 'Tubu Tree',
      isActive: true,
      affiliateBlocked: false,
      approvalStatus: 'APPROVED',
      isPartner: false,
      variations: [
        { id: 'v1', sku: 'NRC-500', name: '500ml', retailPrice: 100_000, salePrice: null, isActive: true, affiliateRate: null, dealerPrices: { t_gold: 80_000 } },
        { id: 'v2', sku: 'NRC-1L', name: '1L', retailPrice: 180_000, salePrice: 160_000, isActive: true, affiliateRate: 7.5, dealerPrices: null },
      ],
    },
    {
      id: 'p2',
      name: 'Xà phòng đối tác',
      thumbnail: null,
      brand: 'B',
      isActive: true,
      affiliateBlocked: true,
      approvalStatus: 'APPROVED',
      isPartner: true,
      variations: [{ id: 'v3', sku: 'XP-1', name: 'Mặc định', retailPrice: 50_000, salePrice: null, isActive: true, affiliateRate: null, dealerPrices: null }],
    },
  ],
  nextCursor: null,
  maxRate: 50,
  defaultRate: 8,
  summary: { missing: 2, missingTubu: 1 },
};

const PREVIEW: RateImportPreview = {
  rows: [
    { line: 1, sku: 'NRC-500', input: '10', status: 'OK', rate: 10, currentRate: null, productName: 'Nước rửa chén', variationName: '500ml', message: null },
    { line: 2, sku: 'ZZZ', input: '5', status: 'NOT_FOUND', rate: 5, currentRate: null, productName: null, variationName: null, message: 'không có biến thể nào mang SKU này' },
  ],
  counts: { OK: 1, UNCHANGED: 0, NOT_FOUND: 1, INVALID: 0, OVER_CAP: 0, DUPLICATE: 0 },
  blocking: 0,
  maxRate: 50,
  canApply: true,
};

type Routes = Parameters<typeof mockFetch>[0];
function stub(extra: Routes = {}, page: CommissionRatesPage = PAGE) {
  const m = mockFetch({
    '/admin/dealer-tiers': { body: [{ id: 't_gold', name: 'Vàng', minOrderVolume: 0, creditLimit: 0, paymentTerms: null }] },
    ...extra,
    '/admin/commission-rates?': { body: page },
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  return m;
}
const bodyOf = (m: ReturnType<typeof mockFetch>, part: string) => {
  const c = m.calls.find((x) => x.url.includes(part));
  return c ? JSON.parse(String(c.init?.body)) : undefined;
};

/** Mở một mục trong nút "Thêm"; nội dung nằm trong ngăn kéo dựng ra `body`. */
const openMore = async (container: HTMLElement, label: string) => {
  click(container.querySelector('button[aria-haspopup="menu"][aria-label="Thêm"]'));
  click([...document.body.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === label) ?? null);
  await flush();
  return document.body.querySelector<HTMLElement>('[role="dialog"]')!;
};

describe('Màn gọn: danh sách món lên đầu, việc hàng loạt vào nút "Thêm"', () => {
  it('ngoài danh sách chỉ còn ô tìm, bộ lọc kèm số và nút "Thêm"; không form nào mở sẵn; giải thích một câu', async () => {
    stub();
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.querySelector('input[aria-label="% áp cho biến thể chưa có %"]')).toBeNull();
    expect(byText(container, 'button', 'Chưa có % (2 loại)')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('Để trống thì hưởng mức mặc định 8%, trần 50% (đổi ở Cấu hình, tab Đối tác).');
    expect(container.textContent).not.toContain('10 nghĩa là 10%');
    expect(container.textContent).not.toMatch(/CTV|CSV|SKU/);
  });

  it('"Thêm" có đủ bốn việc cũ; cách tính giữ đủ các ý của đoạn giải thích trước đây', async () => {
    stub();
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    click(container.querySelector('button[aria-label="Thêm"]'));
    expect([...document.body.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual([
      'Áp một mức cho nhiều món',
      'Nhập hoa hồng từ Excel',
      'Nhập giá sỉ từ Excel',
      'Cách tính hoa hồng',
    ]);
    click(container.querySelector('button[aria-label="Thêm"]'));
    const text = (await openMore(container, 'Cách tính hoa hồng')).textContent!;
    for (const part of ['số tiền khách trả', '10 nghĩa là 10%', 'mức mặc định 8%', 'gian hàng đối tác', '0%', 'Trần mỗi loại hàng là 50%']) expect(text).toContain(part);
  });

  it('không còn món Tubu nào thiếu %: mở "Áp một mức" thì nói rõ, không có ô nhập', async () => {
    stub({}, { ...PAGE, summary: { missing: 0, missingTubu: 0 } });
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    const dialog = await openMore(container, 'Áp một mức cho nhiều món');
    expect(dialog.textContent).toContain('Mọi loại hàng Tubu đang bán đã có % riêng.');
    expect(dialog.querySelector('input')).toBeNull();
  });

  it('đang ghi thì không đóng được ngăn, để kết quả không mất và không gửi lại lần hai', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const m = stub();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('fill-missing')) {
          await held;
          return new Response(JSON.stringify({ updated: 1, affiliateRate: 10 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return m.fn(url, init);
      }),
    );
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    const dialog = await openMore(container, 'Áp một mức cho nhiều món');
    typeInto(dialog.querySelector('input'), '10');
    click(byText(dialog, 'button', 'Áp dụng'));
    await flush();
    answerConfirm(true);
    await flush();
    click(dialog.querySelector('button[aria-label="Đóng"]'));
    await flush();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    release();
    await flush();
    await flush();
    expect(dialog.textContent).toContain('Đã đặt 10% cho 1 biến thể.');
    click(dialog.querySelector('button[aria-label="Đóng"]'));
    await flush();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('CommissionRatesTab (Mức hoa hồng, D1-01)', () => {
  it('trạng thái tải → danh sách: tóm tắt thiếu %, biến thể chưa có %, giá sỉ theo tên bậc, nhãn đối tác/chặn cộng tác viên', async () => {
    const m = stub();
    const { container } = mount(<CommissionRatesTab />);
    expect(container.textContent).toContain('Đang tải…');
    await flush();
    const t = container.textContent ?? '';
    expect(t).toContain('Chưa có % (2 loại)');
    expect(t).toContain('mức mặc định 8%');
    expect(container.querySelectorAll('[data-commission-product]')).toHaveLength(2);
    const rows = container.querySelectorAll<HTMLElement>('[data-commission-variation]');
    // NULL hiện tỉ lệ hiệu lực: hàng Tubu theo mức mặc định 8%, hàng đối tác 0đ.
    expect(rows[0]!.textContent).toContain('Mặc định 8% ≈ 8.000đ/sp');
    expect(rows[2]!.textContent).toContain('Bị chặn: 0đ');
    expect(rows[0]!.textContent).toContain('Giá sỉ: Vàng 80.000');
    expect(rows[1]!.textContent).toContain('7,5%');
    // Đã có "%" đứng sau ô: gợi ý trong ô không lặp thêm dấu nữa.
    expect(rows[0]!.querySelector('input')!.getAttribute('placeholder')).toBeNull();
    expect(t).toContain('Gian hàng đối tác');
    expect(t).toContain('Chặn cộng tác viên: luôn 0đ');
    // Mặc định lọc "chỉ chưa có %".
    expect(m.calls.some((c) => c.url.includes('/admin/commission-rates?') && c.url.includes('missing=1'))).toBe(true);
  });

  it('sản phẩm bị chặn CTV: không hiện "≈ Xđ/sp" dù biến thể có % (hoa hồng luôn 0đ)', async () => {
    const blockedPage: CommissionRatesPage = {
      ...PAGE,
      items: [PAGE.items[1]!].map((p) => ({ ...p, variations: p.variations.map((v) => ({ ...v, affiliateRate: 10 })) })),
    };
    stub({}, blockedPage);
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    const row = container.querySelector<HTMLElement>('[data-commission-variation]')!;
    expect(row.textContent).toContain('10%');
    expect(row.textContent).not.toContain('≈');

    mounted.forEach((m) => m.unmount());
    mounted = [];
    stub();
    const open = mount(<CommissionRatesTab />);
    await flush();
    const rows = open.container.querySelectorAll<HTMLElement>('[data-commission-variation]');
    expect(rows[1]!.textContent).toContain('≈ 12.000');
  });

  it('"Về mặc định": chỉ hiện ở biến thể có % riêng, hỏi xác nhận nêu mức mặc định, đồng ý → PUT rate null', async () => {
    const m = stub({ '/admin/commission-rates/variations/v2': { body: { id: 'v2', sku: 'NRC-1L', affiliateRate: null } } });
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    const rows = container.querySelectorAll<HTMLElement>('[data-commission-variation]');
    expect(rows[0]!.textContent).not.toContain('Về mặc định');
    click(byText(rows[1]!, 'button', 'Về mặc định'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('sẽ trả 8% mặc định');
    answerConfirm(false);
    await flush();
    expect(m.calls.some((c) => c.url.includes('/variations/v2'))).toBe(false);
    click(byText(rows[1]!, 'button', 'Về mặc định'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(bodyOf(m, '/variations/v2')).toEqual({ rate: null });
    expect(m.calls.find((c) => c.url.includes('/variations/v2'))?.init?.method).toBe('PUT');
  });

  it('hàng đối tác không bị chặn mà % để trống: "Hàng đối tác chưa đặt %: 0đ"', async () => {
    stub({}, { ...PAGE, items: [{ ...PAGE.items[1]!, affiliateBlocked: false }] });
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    expect(container.querySelector<HTMLElement>('[data-commission-variation]')!.textContent).toContain('Hàng đối tác chưa đặt %: 0đ');
  });

  it('sản phẩm bị chặn hoa hồng mà % để trống: ghi "Bị chặn: 0đ", không ghi mặc định', async () => {
    stub({}, { ...PAGE, items: [{ ...PAGE.items[0]!, affiliateBlocked: true }] });
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    const row = container.querySelector<HTMLElement>('[data-commission-variation]')!;
    expect(row.textContent).toContain('Bị chặn: 0đ');
    expect(row.textContent).not.toContain('Mặc định 8%');
  });

  it('lưu xong, danh sách tải lại với mức mới: "Đã lưu" vẫn hiện, ô nhập theo mức mới', async () => {
    let saved: number | null = null;
    const m = mockFetch({
      '/admin/dealer-tiers': { body: [] },
      '/admin/commission-rates/variations/v1': (init) => {
        saved = JSON.parse(String(init?.body)).rate;
        return { body: { id: 'v1', sku: 'NRC-500', affiliateRate: saved } };
      },
      '/admin/commission-rates?': () => ({
        body: {
          ...PAGE,
          items: [{ ...PAGE.items[0]!, variations: PAGE.items[0]!.variations.map((v) => (v.id === 'v1' ? { ...v, affiliateRate: saved } : v)) }],
        },
      }),
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    const input = container.querySelector<HTMLInputElement>('input[aria-label="% hoa hồng NRC-500"]')!;
    typeInto(input, '9');
    click(byText(input.closest('[data-commission-variation]')!, 'button', 'Lưu'));
    await flush();
    await flush();
    expect(m.calls.filter((c) => c.url.includes('/admin/commission-rates?')).length).toBeGreaterThan(1);
    const row = container.querySelector<HTMLElement>('[data-commission-variation]')!;
    expect(row.textContent).toContain('Đã lưu 9%.');
    expect(row.textContent).toContain('≈ 9.000');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="% hoa hồng NRC-500"]')!.value).toBe('9');
  });

  it('QTUI-07: lưu đủ % khiến sản phẩm rơi khỏi bộ lọc "chưa có %" → thẻ ở lại với dấu "Đã đủ %" và câu "Đã lưu"; đổi bộ lọc thì bỏ', async () => {
    const SOLO = { ...PAGE.items[0]!, variations: [PAGE.items[0]!.variations[0]!] };
    let saved = false;
    const m = mockFetch({
      '/admin/dealer-tiers': { body: [] },
      '/admin/commission-rates/variations/v1': () => {
        saved = true;
        return { body: { id: 'v1', sku: 'NRC-500', affiliateRate: 10 } };
      },
      '/admin/commission-rates?': () => ({ body: saved ? { ...PAGE, items: [], summary: { missing: 0, missingTubu: 0 } } : { ...PAGE, items: [SOLO] } }),
    });
    vi.stubGlobal('fetch', vi.fn(m.fn));
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    typeInto(container.querySelector('input[aria-label="% hoa hồng NRC-500"]'), '10');
    click(byText(container.querySelector('[data-commission-variation]')!, 'button', 'Lưu'));
    await flush();
    await flush();
    const card = container.querySelector<HTMLElement>('[data-commission-product]')!;
    expect(card).toBeTruthy();
    expect(card.textContent).toContain('Đã đủ %');
    expect(card.textContent).toContain('Đã lưu 10%.');
    expect(card.textContent).toContain('≈ 10.000');
    expect(container.textContent).not.toContain('Không còn sản phẩm nào thiếu % hoa hồng.');

    click(byText(container, 'button', /^Chưa có %/));
    await flush();
    expect(container.querySelector('[data-commission-product]')).toBeNull();
  });

  it('rỗng → câu rõ ràng; lỗi → thông báo + Thử lại', async () => {
    stub({}, { ...PAGE, items: [], summary: { missing: 0, missingTubu: 0 } });
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    expect(container.textContent).toContain('Không còn sản phẩm nào thiếu % hoa hồng.');
    mounted.forEach((x) => x.unmount());
    mounted = [];

    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/commission-rates?': { status: 500, body: { message: 'Lỗi máy chủ' } }, '/admin/dealer-tiers': { body: [] } }).fn));
    const r = mount(<CommissionRatesTab />);
    await flush();
    expect(r.container.querySelector('[role="alert"]')?.textContent).toContain('Thử lại');
  });

  it('sửa tại chỗ: gõ 8 → PUT rate 8; vượt trần hoặc số lẻ (7,5 / 0.1) → báo lỗi, không gọi API', async () => {
    const m = stub({ '/admin/commission-rates/variations/v1': { body: { id: 'v1', sku: 'NRC-500', affiliateRate: 8 } } });
    const { container } = mount(<CommissionRatesTab />);
    await flush();
    const input = container.querySelector('input[aria-label="% hoa hồng NRC-500"]');
    const row = input!.closest('[data-commission-variation]')!;
    typeInto(input, '60');
    click(byText(row, 'button', 'Lưu'));
    expect(row.textContent).toContain('Tối đa 50%');
    expect(m.calls.some((c) => c.url.includes('/variations/v1'))).toBe(false);

    for (const frac of ['7,5', '0.1']) {
      typeInto(input, frac);
      click(byText(row, 'button', 'Lưu'));
      expect(row.textContent).toContain('Nhập số nguyên, vd 10 cho 10%.');
    }
    expect(m.calls.some((c) => c.url.includes('/variations/v1'))).toBe(false);

    typeInto(input, '8');
    click(byText(row, 'button', 'Lưu'));
    await flush();
    expect(bodyOf(m, '/variations/v1')).toEqual({ rate: 8 });
    expect(m.calls.find((c) => c.url.includes('/variations/v1'))?.init?.method).toBe('PUT');
  });

  it('áp cho biến thể chưa có %: hỏi xác nhận kèm số biến thể, huỷ thì không gọi, đồng ý thì POST', async () => {
    const m = stub({ '/admin/commission-rates/fill-missing': { body: { updated: 1, affiliateRate: 10 } } });
    const view = mount(<CommissionRatesTab />);
    await flush();
    const container = await openMore(view.container, 'Áp một mức cho nhiều món');
    typeInto(container.querySelector('input[aria-label="% áp cho biến thể chưa có %"]'), '10');
    click(byText(container, 'button', 'Áp dụng'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('1 biến thể đang bán chưa có % của hàng Tubu');
    answerConfirm(false);
    await flush();
    expect(m.calls.some((c) => c.url.includes('fill-missing'))).toBe(false);

    click(byText(container, 'button', 'Áp dụng'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(bodyOf(m, 'fill-missing')).toEqual({ rate: 10 });
    expect(container.textContent).toContain('Đã đặt 10% cho 1 biến thể.');
  });

  it('nhập CSV: xem trước hiện từng dòng theo trạng thái; áp dụng sau xác nhận; sửa nội dung thì phải xem trước lại', async () => {
    const m = stub({
      '/import/preview': { body: PREVIEW },
      '/import/apply': { body: { updated: 1, unchanged: 0, notFound: ['ZZZ'] } },
    });
    const view = mount(<CommissionRatesTab />);
    await flush();
    const container = await openMore(view.container, 'Nhập hoa hồng từ Excel');
    const ta = container.querySelector('textarea[aria-label="Nội dung CSV sku,% hoa hồng"]');
    typeInto(ta, 'NRC-500,10\nZZZ,5');
    click(byText(container, 'button', 'Xem trước'));
    await flush();
    expect(bodyOf(m, '/import/preview')).toEqual({ csv: 'NRC-500,10\nZZZ,5' });
    const rows = container.querySelectorAll<HTMLElement>('[data-import-row]');
    expect([...rows].map((r) => r.dataset.importRow)).toEqual(['NOT_FOUND', 'OK']);
    expect(rows[1]!.textContent).toContain('mặc định → 10%');

    typeInto(ta, 'NRC-500,10\nZZZ,6');
    expect(byText(container, 'button', 'Áp dụng 1 dòng')).toBeNull();
    typeInto(ta, 'NRC-500,10\nZZZ,5');
    click(byText(container, 'button', 'Xem trước'));
    await flush();
    click(byText(container, 'button', 'Áp dụng 1 dòng'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('bỏ qua 1 mã hàng không khớp');
    answerConfirm(true);
    await flush();
    expect(bodyOf(m, '/import/apply')).toEqual({ csv: 'NRC-500,10\nZZZ,5' });
    expect(container.textContent).toContain('Đã đổi % cho 1 biến thể');
    expect(container.textContent).toContain('ZZZ');
  });

  it('CSV còn dòng lỗi → nút áp dụng bị khoá, báo phải sửa file', async () => {
    stub({ '/import/preview': { body: { ...PREVIEW, blocking: 1, canApply: false, counts: { ...PREVIEW.counts, INVALID: 1 } } } });
    const view = mount(<CommissionRatesTab />);
    await flush();
    const container = await openMore(view.container, 'Nhập hoa hồng từ Excel');
    typeInto(container.querySelector('textarea[aria-label="Nội dung CSV sku,% hoa hồng"]'), 'X,abc');
    click(byText(container, 'button', 'Xem trước'));
    await flush();
    expect((byText(container, 'button', 'Áp dụng') as HTMLButtonElement | null)?.disabled).toBe(true);
    expect(container.textContent).toContain('Còn 1 dòng lỗi');
  });

  it('giá sỉ đại lý: chọn bậc → xem trước (giá đọc kiểu VN, giá lẻ) → xác nhận → ghi', async () => {
    const preview = {
      tierId: 't_gold',
      rows: [
        { line: 1, sku: 'NRC-500', input: '185.000', status: 'OK', price: 185_000, currentPrice: null, retailPrice: 200_000, productName: 'Nước rửa chén', variationName: '500ml', message: null },
        { line: 2, sku: 'ZZZ', input: '100.000', status: 'NOT_FOUND', price: 100_000, currentPrice: null, retailPrice: null, productName: null, variationName: null, message: 'không có biến thể nào mang SKU này' },
      ],
      counts: { OK: 1, UNCHANGED: 0, NOT_FOUND: 1, INVALID: 0, OUT_OF_RANGE: 0, DUPLICATE: 0 },
      blocking: 0,
      canApply: true,
    };
    const m = stub({
      '/admin/dealer-prices/import/preview': { body: preview },
      '/admin/dealer-prices/import': { body: { tierId: 't_gold', updated: 1, unchanged: 0, skipped: 1, notFound: ['ZZZ'] } },
    });
    const view = mount(<CommissionRatesTab />);
    await flush();
    const container = await openMore(view.container, 'Nhập giá sỉ từ Excel');
    const csv ='NRC-500;185.000\nZZZ;100.000';
    typeInto(container.querySelector('textarea[aria-label="Nội dung CSV sku,giá sỉ"]'), csv);
    click(byText(container, 'button', 'Xem trước giá sỉ'));
    expect(container.textContent).toContain('Chọn bậc đại lý trước.');
    selectValue(container.querySelector('select[aria-label="Bậc đại lý"]'), 't_gold');
    click(byText(container, 'button', 'Xem trước giá sỉ'));
    await flush();
    expect(bodyOf(m, '/import/preview')).toEqual({ tierId: 't_gold', csv });
    const rows = container.querySelectorAll<HTMLElement>('[data-dealer-row]');
    expect([...rows].map((r) => r.dataset.dealerRow)).toEqual(['NOT_FOUND', 'OK']);
    expect(rows[1]!.textContent).toContain('chưa có → 185.000');
    expect(rows[1]!.textContent).toContain('giá lẻ 200.000');

    click(byText(container, 'button', 'Ghi 1 giá sỉ'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('bỏ qua 1 mã hàng không khớp');
    answerConfirm(true);
    await flush();
    const apply = m.calls.find((c) => c.url.endsWith('/admin/dealer-prices/import'));
    expect(JSON.parse(String(apply?.init?.body))).toEqual({ tierId: 't_gold', csv });
    expect(container.textContent).toContain('Đã cập nhật 1 giá sỉ');
  });

  it('giá sỉ còn dòng lỗi (ngoài khoảng giá lẻ) → không có nút ghi bật, báo sửa file', async () => {
    stub({
      '/admin/dealer-prices/import/preview': {
        body: {
          tierId: 't_gold',
          rows: [{ line: 1, sku: 'NRC-500', input: '185', status: 'OUT_OF_RANGE', price: 185, currentPrice: null, retailPrice: 200_000, productName: 'N', variationName: null, message: 'thấp hơn sàn 110.000đ — giá lẻ 200.000đ trừ chiết khấu đại lý tối đa (khoá dealer.max_discount_pct); gõ thiếu số?' }],
          counts: { OK: 0, UNCHANGED: 0, NOT_FOUND: 0, INVALID: 0, OUT_OF_RANGE: 1, DUPLICATE: 0 },
          blocking: 1,
          canApply: false,
        },
      },
    });
    const view = mount(<CommissionRatesTab />);
    await flush();
    const container = await openMore(view.container, 'Nhập giá sỉ từ Excel');
    selectValue(container.querySelector('select[aria-label="Bậc đại lý"]'), 't_gold');
    typeInto(container.querySelector('textarea[aria-label="Nội dung CSV sku,giá sỉ"]'), 'NRC-500,185');
    click(byText(container, 'button', 'Xem trước giá sỉ'));
    await flush();
    expect((byText(container, 'button', 'Ghi 0 giá sỉ') as HTMLButtonElement | null)?.disabled).toBe(true);
    expect(container.textContent).toContain('Ngoài khoảng giá');
    expect(container.textContent).toContain('thấp hơn sàn 110.000đ');
    expect(container.textContent).toContain('Còn 1 dòng lỗi');
  });
});
