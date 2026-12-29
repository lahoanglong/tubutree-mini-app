// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { expectNoBannedCopy, wasteRequestDetail, wasteRequestRow, wasteUnmatched } from '@/test-utils/fixtures/waste-admin';
import { formatDateTime } from '@/lib/format-date';
import type { WasteSeed } from './waste-tab';
import { WasteRequestsSection } from './waste-requests-section';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

type Route = { status?: number; body: unknown } | ((init?: RequestInit) => { status?: number; body: unknown });

const PAGE_ONE = {
  rows: [
    wasteRequestRow(),
    wasteRequestRow({ id: 'r2', code: 'TR-BBBB22', status: 'OPEN', waitingReason: 'CUSTOMER_BLOCKED', trackingConflict: true }),
  ],
  nextCursor: 'c2',
};

async function mount(
  opts: {
    isAdmin?: boolean;
    seed?: WasteSeed | null;
    initialUserId?: string | null;
    queue?: Route;
    lookup?: Route;
    receive?: Route;
    receive9?: Route;
    reject?: Route;
    reject9?: Route;
    unmatched?: Route;
    inboxEnabled?: boolean;
    inbox?: Route;
    detail?: Route;
    confirm?: Route;
  } = {},
) {
  const api = mockFetch({
    '/admin/ops/inbox': opts.inbox ?? { body: { generatedAt: '', items: [] } },
    '/admin/waste/requests/r1/confirm':
      opts.confirm ?? { body: { requestId: 'r1', code: 'TR-7K3M9Q', status: 'COMPLETED', pointsAwarded: 20_000, dropsAwarded: 0, quota: null, staffDailyCapRemaining: 5 } },
    '/admin/waste/requests/r1/reject': opts.reject ?? { body: { requestId: 'r1' } },
    '/admin/waste/requests/r9/reject': opts.reject9 ?? { body: { requestId: 'r9' } },
    '/admin/waste/unmatched/un1/resolve': { body: wasteUnmatched({ status: 'RESOLVED' }) },
    '/admin/waste/unmatched/un3/resolve': { body: wasteUnmatched({ id: 'un3', status: 'RESOLVED' }) },
    '/admin/waste/requests/lookup': opts.lookup ?? { body: [] },
    '/admin/waste/requests/r1/receive': opts.receive ?? { body: { outcome: 'RECEIVED', requestId: 'r1', receivedAt: '2026-10-17T02:05:00.000Z' } },
    '/admin/waste/requests/r9/receive': opts.receive9 ?? { body: { outcome: 'RECEIVED', requestId: 'r9', receivedAt: '2026-10-17T02:05:00.000Z' } },
    '/admin/waste/unmatched':
      opts.unmatched ??
      ((init) => ({
        body:
          init?.method === 'POST'
            ? { id: 'un1' }
            : [wasteUnmatched(), wasteUnmatched({ id: 'un3', reason: 'TR_TRACKING_CONFLICT', trackingCode: 'GHN777', relatedRequestId: 'r4' })],
      })),
    '/admin/waste/requests/r1': opts.detail ?? { body: wasteRequestDetail() },
    '/admin/waste/requests': opts.queue ?? { body: PAGE_ONE },
  });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<WasteRequestsSection isAdmin={opts.isAdmin ?? false} seed={opts.seed} initialUserId={opts.initialUserId} inboxEnabled={opts.inboxEnabled} />);
  mounted.push(r);
  await flush();
  return { api, c: r.container };
}

const LOOKUP_INPUT = 'input[aria-label="Mã yêu cầu, SĐT khách, mã đơn hoặc mã vận đơn"]';
const statusSelect = (c: HTMLElement) => c.querySelector<HTMLSelectElement>('select[aria-label="Trạng thái"]')!;
const methodSelect = (c: HTMLElement) => c.querySelector<HTMLSelectElement>('select[aria-label="Cách giao"]');
const picked = (c: HTMLElement) => statusSelect(c).selectedOptions[0]!.textContent;
const pickStatus = (c: HTMLElement, label: string) => {
  const o = Array.from(statusSelect(c).options).find((x) => x.textContent === label);
  if (!o) throw new Error(`ô Trạng thái không có "${label}"`);
  selectValue(statusSelect(c), o.value);
};
const groupTexts = (c: HTMLElement, label: string) => optionTexts(statusSelect(c).querySelector(`optgroup[label="${label}"]`));
const optionTexts = (sel: Element | null) => Array.from(sel!.querySelectorAll('option')).map((o) => o.textContent);
const lastRequestUrl = (api: { calls: { url: string }[] }) => requestUrls(api).at(-1)!;
const btn = (root: Element, label: string) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label) ?? null;
const row = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-request="${id}"]`)!;
const lookupRow = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-lookup-results] [data-request="${id}"]`)!;
const requestUrls = (api: { calls: { url: string }[] }) => api.calls.map((x) => x.url).filter((u) => u.includes('/admin/waste/requests'));
const posts = (api: { calls: { url: string; init?: RequestInit }[] }, part: string) =>
  api.calls.filter((x) => x.url.includes(part) && x.init?.method === 'POST');
const DOOR_REJECT = 'Từ chối tại cửa (chưa trả cước)';
const doorBtn = (c: HTMLElement) => btn(c.querySelector('[data-receive-panel]')!, DOOR_REJECT);
const confirmBtn = (c: HTMLElement) => btn(c.querySelector('[data-receive-panel]')!, 'Xác nhận đã nhận kiện')!;

async function lookup(c: HTMLElement, code = 'GHN123456') {
  typeInto(c.querySelector(LOOKUP_INPUT), code);
  click(byText(c, 'button', 'Tra'));
  await flush();
}

describe('WasteRequestsSection', () => {
  it('mở từ ngăn người dùng: lọc theo khách, chỉ admin', async () => {
    const a = await mount({ isAdmin: true, initialUserId: 'u1' });
    expect(requestUrls(a.api)[0]!.endsWith('/admin/waste/requests?userId=u1')).toBe(true);
    expect(picked(a.c)).toBe('Yêu cầu của khách đang xem');
    selectValue(methodSelect(a.c), 'PICKUP');
    await flush();
    expect(lastRequestUrl(a.api).endsWith('/admin/waste/requests?method=PICKUP&userId=u1')).toBe(true);
    const s = await mount({ isAdmin: false, initialUserId: 'u1' });
    expect(requestUrls(s.api).some((u) => u.includes('userId='))).toBe(false);
    expect(optionTexts(statusSelect(s.c))).not.toContain('Yêu cầu của khách đang xem');
  });

  it('mặc định mở hàng đợi Kho cần đếm', async () => {
    const { c, api } = await mount();
    expect(requestUrls(api)[0]!.endsWith('/admin/waste/requests?filter=TO_COUNT')).toBe(true);
    expect(picked(c)).toBe('Kho cần đếm');
    expect(methodSelect(c)!.value).toBe('');
  });

  it('nhân viên không thấy danh sách chỉ admin và không gọi bộ lọc chỉ admin (15.4)', async () => {
    const { c, api } = await mount({ isAdmin: false });
    expect(groupTexts(c, 'Cần xử lý')).toEqual(['Kho cần đếm', 'Hàng không rõ chủ', 'Đang gửi về kho', 'Chờ vì khách bị khoá', 'Chờ vì đơn chưa giao']);
    for (const label of optionTexts(statusSelect(c))) {
      pickStatus(c, label!);
      await flush();
    }
    const urls = api.calls.map((x) => x.url);
    expect(urls.some((u) => u.includes('TRANSIT_OVERDUE'))).toBe(false);
    expect(urls.some((u) => u.includes('ORDER_MISMATCH'))).toBe(false);
    expect(urls.some((u) => u.includes('userId='))).toBe(false);
  });

  it('admin có Gửi kho quá hạn xem lại và Mâu thuẫn với đơn', async () => {
    const { c, api } = await mount({ isAdmin: true });
    expect(groupTexts(c, 'Cần xử lý').slice(-2)).toEqual(['Gửi kho quá hạn xem lại', 'Mâu thuẫn với đơn']);
    pickStatus(c, 'Gửi kho quá hạn xem lại');
    await flush();
    expect(requestUrls(api).some((u) => u.endsWith('?filter=TRANSIT_OVERDUE'))).toBe(true);
  });

  it('mã yêu cầu nằm trên một dòng và dùng chữ đơn cách', async () => {
    const { c } = await mount();
    const codeCell = row(c, 'r1').querySelector('td[data-code-cell]')!;
    expect(codeCell.textContent).toBe('TR-7K3M9Q');
    expect(codeCell.className).toContain('whitespace-nowrap');
    expect(codeCell.className).toContain('font-mono');
  });

  it('hai ô lọc thay hai hàng nút: đủ mọi lựa chọn cũ, trạng thái và cách giao lọc chồng nhau', async () => {
    const { c, api } = await mount({ isAdmin: true });
    const filters = c.querySelector('[role="group"][aria-label="Lọc yêu cầu"]')!;
    expect(filters.querySelectorAll('button')).toHaveLength(0);
    expect(filters.querySelectorAll('select')).toHaveLength(2);
    expect(groupTexts(c, 'Trạng thái')).toEqual(['Mọi trạng thái', 'Chờ tiếp nhận', 'Kho đã nhận', 'Hoàn tất', 'Bị từ chối', 'Đã huỷ', 'Hết hạn', 'Đã thu hồi điểm']);
    expect(optionTexts(methodSelect(c))).toEqual(['Mọi cách giao', 'Mang tới điểm nhận', 'Gửi về kho', 'Thu kèm đơn', 'Shipper lấy tận nhà']);

    const steps: [string, string, string][] = [
      ['Chờ tiếp nhận', 'DROP_OFF', '?method=DROP_OFF&filter=AWAITING_RECEIPT'],
      ['Kho đã nhận', 'MAIL_IN', '?method=MAIL_IN&status=RECEIVED'],
      ['Hoàn tất', 'PICKUP', '?method=PICKUP&status=COMPLETED'],
      ['Hết hạn', 'MAIL_IN', '?method=MAIL_IN&status=EXPIRED'],
      ['Mọi trạng thái', 'HOME_PICKUP', '?method=HOME_PICKUP'],
      ['Kho cần đếm', 'PICKUP', '?method=PICKUP&filter=TO_COUNT'],
      ['Mâu thuẫn với đơn', '', '?filter=ORDER_MISMATCH'],
    ];
    for (const [status, method, url] of steps) {
      pickStatus(c, status);
      selectValue(methodSelect(c), method);
      await flush();
      expect(requestUrls(api).map((u) => u.slice(u.indexOf('?'))), `${status} + ${method}`).toContain(url);
    }
  });

  it('nút kính lúp (điện thoại) mở ô tra mã và đưa con trỏ vào ô', async () => {
    const { c } = await mount();
    const open = c.querySelector<HTMLButtonElement>('button[aria-label="Tra mã"]')!;
    const lookupForm = c.querySelector(LOOKUP_INPUT)!.closest('form')!;
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(open.getAttribute('aria-controls')).toBe(lookupForm.id);
    expect(lookupForm.className).toContain('hidden');
    click(open);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    expect(lookupForm.className.split(' ')).not.toContain('hidden');
    expect(document.activeElement).toBe(c.querySelector(LOOKUP_INPUT));
  });

  it('cặp lọc không bao giờ có dòng thì nới ô kia, không để danh sách rỗng oan', async () => {
    const { c, api } = await mount();
    selectValue(methodSelect(c), 'DROP_OFF');
    await flush();
    expect(picked(c)).toBe('Mọi trạng thái');
    expect(lastRequestUrl(api).endsWith('/admin/waste/requests?method=DROP_OFF')).toBe(true);
    pickStatus(c, 'Kho cần đếm');
    await flush();
    expect(methodSelect(c)!.value).toBe('');
    expect(lastRequestUrl(api).endsWith('/admin/waste/requests?filter=TO_COUNT')).toBe(true);
    pickStatus(c, 'Đang gửi về kho');
    await flush();
    expect(lastRequestUrl(api).endsWith('/admin/waste/requests?status=IN_TRANSIT')).toBe(true);
    for (const m of ['MAIL_IN', 'PICKUP', 'HOME_PICKUP']) {
      selectValue(methodSelect(c), m);
      await flush();
      expect(picked(c)).toBe('Đang gửi về kho');
      expect(lastRequestUrl(api).endsWith(`/admin/waste/requests?method=${m}&status=IN_TRANSIT`)).toBe(true);
    }
  });

  it('Mâu thuẫn với đơn chỉ có Thu kèm đơn; Kho đã nhận không có Mang tới điểm nhận: cặp sai cũng nới ô kia', async () => {
    const { c, api } = await mount({ isAdmin: true });
    selectValue(methodSelect(c), 'MAIL_IN');
    pickStatus(c, 'Mâu thuẫn với đơn');
    await flush();
    expect(methodSelect(c)!.value).toBe('');
    expect(lastRequestUrl(api).endsWith('/admin/waste/requests?filter=ORDER_MISMATCH')).toBe(true);
    pickStatus(c, 'Kho đã nhận');
    selectValue(methodSelect(c), 'DROP_OFF');
    await flush();
    expect(picked(c)).toBe('Mọi trạng thái');
    pickStatus(c, 'Kho đã nhận');
    await flush();
    expect(methodSelect(c)!.value).toBe('');
    expect(lastRequestUrl(api).endsWith('/admin/waste/requests?status=RECEIVED')).toBe(true);
  });

  it('máy tính còn tiêu đề cột; dạng thẻ ghi rõ nơi nhận', async () => {
    const { c } = await mount();
    expect(c.querySelector('thead')!.className).toContain('lg:not-sr-only');
    expect(row(c, 'r1').textContent).toContain('Nhận tại ');
  });

  it('số đếm ở ô Trạng thái lấy từ hộp việc: ẩn số 0, ẩn khi đang lọc cách giao, không gọi khi vai trò không mở được hộp việc', async () => {
    const inbox = {
      body: { generatedAt: '2026-10-17T02:05:00.000Z', items: [{ key: 'wasteToCount', count: 3 }, { key: 'wasteUnmatched', count: 0 }, { key: 'wasteTransitOverdue', count: 2 }] },
    };
    const { c } = await mount({ isAdmin: true, inboxEnabled: true, inbox });
    expect(picked(c)).toBe('Kho cần đếm (3)');
    expect(optionTexts(statusSelect(c))).toContain('Hàng không rõ chủ');
    expect(optionTexts(statusSelect(c))).toContain('Gửi kho quá hạn xem lại (2)');
    selectValue(methodSelect(c), 'PICKUP');
    await flush();
    expect(picked(c)).toBe('Kho cần đếm');
    const off = await mount({ inbox });
    expect(off.api.calls.some((x) => x.url.includes('/admin/ops/inbox'))).toBe(false);
  });

  it('w7-03: ô tra nhận SĐT khách (gửi nguyên văn để máy chủ chuẩn hoá), trần 64 ký tự', async () => {
    const { c, api } = await mount({ lookup: { body: [wasteRequestRow()] } });
    expect(c.querySelector<HTMLInputElement>(LOOKUP_INPUT)!.maxLength).toBe(64);
    await lookup(c, '0901 234 567');
    const urls = api.calls.map((x) => x.url).filter((u) => u.includes('/lookup'));
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]!, 'http://x').searchParams.get('code')).toBe('0901 234 567');
    expect(lookupRow(c, 'r1')).not.toBeNull();
  });

  it('dòng yêu cầu: nhãn tiếng Việt, số điện thoại đúng như máy chủ trả, lý do chờ, trùng mã vận đơn', async () => {
    const { c } = await mount();
    const r1 = row(c, 'r1').textContent!;
    for (const t of ['TR-7K3M9Q', 'Gửi về kho', 'Đang gửi', 'L** V** An', '091****678', 'GHN · GHN123456', '20.000 điểm ước tính', formatDateTime('2026-10-10T02:00:00.000Z')]) {
      expect(r1).toContain(t);
    }
    const r2 = row(c, 'r2').textContent!;
    expect(r2).toContain('Chờ: khách bị khoá');
    expect(r2).toContain('Trùng mã vận đơn');
  });

  it('Tải thêm theo cursor', async () => {
    let n = 0;
    const { c, api } = await mount({
      queue: () => {
        n += 1;
        return n === 1 ? { body: PAGE_ONE } : { body: { rows: [wasteRequestRow({ id: 'r4', code: 'TR-DDDD44' })], nextCursor: null } };
      },
    });
    click(byText(c, 'button', 'Tải thêm'));
    await flush();
    const urls = requestUrls(api);
    expect(urls[urls.length - 1]!.endsWith('?filter=TO_COUNT&cursor=c2')).toBe(true);
    expect(row(c, 'r1')).not.toBeNull();
    expect(row(c, 'r4')).not.toBeNull();
    expect(byText(c, 'button', 'Tải thêm')).toBeNull();
  });

  it('tra mã nhiều kết quả: liệt kê, không tự chọn dòng nào (15.4)', async () => {
    const { c, api } = await mount({ lookup: { body: [wasteRequestRow(), wasteRequestRow({ id: 'r3', code: 'TR-CCCC33' })] } });
    await lookup(c);
    expect(api.calls.some((x) => x.url.endsWith('/admin/waste/requests/lookup?code=GHN123456'))).toBe(true);
    expect(c.querySelectorAll('[data-lookup-results] [data-request]')).toHaveLength(2);
    expect(c.querySelector('[data-receive-panel]')).toBeNull();
    expect(c.querySelector('[data-request-detail]')).toBeNull();
  });

  it('tra SĐT khách chưa có yêu cầu nào: nói rõ là chưa có, không báo lỗi và không vẽ bảng rỗng', async () => {
    const { c } = await mount({ lookup: { body: [] } });
    await lookup(c, '0901234567');
    const box = c.querySelector('[data-lookup-results]')!;
    expect(box.querySelector('[role="status"]')?.textContent).toBe('Khách này chưa có yêu cầu đổi rác nào.');
    expect(box.querySelector('table')).toBeNull();
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });

  it('tra mã không ra kết quả', async () => {
    const { c } = await mount({ lookup: { status: 404, body: { message: 'Không tìm thấy mã' } } });
    await lookup(c, 'XXX');
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Không tìm thấy mã');
    expect(c.querySelectorAll('[data-lookup-results] [data-request]')).toHaveLength(0);
  });

  it('nhận kiện gửi kho theo mã TR- trên kiện, kèm cân nặng tuỳ chọn', async () => {
    const { c, api } = await mount({ lookup: { body: [wasteRequestRow()] } });
    await lookup(c);
    click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
    const panel = c.querySelector('[data-receive-panel]')!;
    expect(panel).not.toBeNull();
    expect(confirmBtn(c).disabled).toBe(true);
    expect(panel.textContent).toContain('Nhập mã TR- trên kiện hoặc tick đối chiếu số điện thoại');
    typeInto(panel.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
    typeInto(panel.querySelector('input[name="receivedWeightGrams"]'), '1200');
    click(confirmBtn(c));
    await flush();
    const sent = posts(api, '/admin/waste/requests/r1/receive');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ match: { parcelCode: 'TR-7K3M9Q' }, receivedWeightGrams: 1200 });
    expect(c.textContent).toContain('Đã nhận kiện lúc 09:05. Mở màn đếm để đếm số thực nhận.');
  });

  it('không có mã TR-: tick đối chiếu số điện thoại; cân nặng trống thì không gửi', async () => {
    const { c, api } = await mount({ lookup: { body: [wasteRequestRow()] } });
    await lookup(c);
    click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
    const panel = c.querySelector('[data-receive-panel]')!;
    expect(panel.textContent).toContain('Không có mã TR-, số điện thoại người gửi trên nhãn khớp số đã che');
    click(panel.querySelector('input[name="phoneMatchConfirmed"]'));
    expect(confirmBtn(c).disabled).toBe(false);
    click(confirmBtn(c));
    await flush();
    const sent = posts(api, '/admin/waste/requests/r1/receive');
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ match: { phoneMatchConfirmed: true } });
  });

  it('mã vận đơn trên kiện: ô tuỳ chọn, chỉ gửi khi có nhập, không tự bật nút', async () => {
    const { c, api } = await mount({
      lookup: {
        body: [
          wasteRequestRow(),
          wasteRequestRow({ id: 'r9', code: 'TR-PICK99', method: 'PICKUP', orderCode: 'TUBU2026101546241', carrier: null, trackingCode: null }),
        ],
      },
    });
    await lookup(c, 'TR-7K3M9Q');
    click(btn(lookupRow(c, 'r9'), 'Nhận kiện'));
    expect(c.querySelector('[data-receive-panel]')).not.toBeNull();
    expect(c.querySelector('input[name="parcelTracking"]')).toBeNull();
    click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
    const tracking = c.querySelector<HTMLInputElement>('input[name="parcelTracking"]')!;
    expect(tracking.maxLength).toBe(64);
    expect(c.querySelector('[data-receive-panel]')!.textContent).toContain('Mã vận đơn trên kiện (nếu có)');
    typeInto(tracking, '  GHN999  ');
    expect(confirmBtn(c).disabled).toBe(true);
    typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
    click(confirmBtn(c));
    await flush();
    const sent = posts(api, '/admin/waste/requests/r1/receive');
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ match: { parcelCode: 'TR-7K3M9Q', parcelTracking: 'GHN999' } });
  });

  describe('từ chối tại cửa (chưa trả cước)', () => {
    const PICKUP_OPEN = wasteRequestRow({ id: 'r9', code: 'TR-PICK99', method: 'PICKUP', status: 'OPEN', orderCode: 'TUBU2026101546241', carrier: null, trackingCode: null });

    it('chỉ có cho gửi kho đang gửi; không có cho lấy hàng, mang tới điểm nhận hay đã nhận', async () => {
      const { c } = await mount({
        lookup: {
          body: [
            wasteRequestRow(),
            PICKUP_OPEN,
            wasteRequestRow({ id: 'r5', code: 'TR-RECV55', status: 'RECEIVED', receivedAt: '2026-10-12T02:00:00.000Z' }),
            wasteRequestRow({ id: 'r6', code: 'TR-DROP66', method: 'DROP_OFF', status: 'OPEN', carrier: null, trackingCode: null }),
            wasteRequestRow({ id: 'r7', code: 'TR-EXPD77', status: 'EXPIRED', closeReason: 'HOLD_EXPIRED' }),
            wasteRequestRow({ id: 'r8', code: 'TR-DONE88', status: 'COMPLETED', pointsAwarded: 20_000 }),
          ],
        },
      });
      await lookup(c);
      click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
      expect(doorBtn(c)).not.toBeNull();
      // Túi thu kèm đơn nhận một chạm qua hộp thoại, không mở bảng nhận kiện nên không có lối từ chối tại cửa.
      expect(lookupRow(c, 'r9').querySelector('[data-quick="receive"]')).not.toBeNull();
      click(btn(lookupRow(c, 'r5'), 'Nhận kiện'));
      expect(c.querySelector('[data-receive-panel]')).not.toBeNull();
      expect(doorBtn(c)).toBeNull();
      for (const closed of ['r7', 'r8']) {
        click(btn(lookupRow(c, closed), 'Nhận kiện'));
        expect(c.querySelector('[data-receive-panel]')).not.toBeNull();
        expect(doorBtn(c)).toBeNull();
      }
      expect(btn(lookupRow(c, 'r6'), 'Nhận kiện')).toBeNull();
    });

    it('gửi kho: cần căn cứ đối chiếu như khi nhận kiện', async () => {
      const { c } = await mount({ lookup: { body: [wasteRequestRow()] } });
      await lookup(c);
      click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
      expect(doorBtn(c)!.disabled).toBe(true);
      typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
      expect(doorBtn(c)!.disabled).toBe(false);
    });

    it('gửi kho: chỉ tick số điện thoại khớp mà chưa có mã TR- thì vẫn không từ chối được tại cửa', async () => {
      const { c, api } = await mount({ lookup: { body: [wasteRequestRow()] } });
      await lookup(c);
      click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
      click(c.querySelector('input[name="phoneMatchConfirmed"]'));
      expect(confirmBtn(c)!.disabled).toBe(false);
      expect(doorBtn(c)!.disabled).toBe(true);
      click(doorBtn(c));
      await flush();
      expect(confirmDialog()).toBeNull();
      expect(posts(api, '/reject')).toHaveLength(0);
    });

    it('xác nhận gửi lý do UNPAID_POSTAGE cùng căn cứ đối chiếu của nhận kiện, không gửi cân nặng', async () => {
      const { c, api } = await mount({ lookup: { body: [wasteRequestRow()] } });
      await lookup(c);
      click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
      typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
      typeInto(c.querySelector('input[name="parcelTracking"]'), '  GHN999  ');
      typeInto(c.querySelector('input[name="receivedWeightGrams"]'), '1200');
      click(doorBtn(c));
      await flush();
      expect(posts(api, '/reject')).toHaveLength(0);
      const d = confirmDialog()!;
      expect(d.textContent).toContain(DOOR_REJECT);
      typeInto(d.querySelector('textarea'), '  Khách chưa trả cước  ');
      answerConfirm(true);
      await flush();
      const sent = posts(api, '/admin/waste/requests/r1/reject');
      expect(sent).toHaveLength(1);
      expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({
        rejectionReason: 'UNPAID_POSTAGE',
        rejectionNote: 'Khách chưa trả cước',
        match: { parcelCode: 'TR-7K3M9Q', parcelTracking: 'GHN999' },
      });
      expect(posts(api, '/receive')).toHaveLength(0);
      expect(c.textContent).toContain('Đã từ chối kiện tại cửa.');
      expect(confirmBtn(c)).toBeNull();
      expect(doorBtn(c)).toBeNull();
      expect(api.calls.filter((x) => x.url.includes('/admin/waste/requests?')).length).toBeGreaterThan(1);
    });

    it('ghi chú để trống thì không gửi ghi chú; căn cứ chỉ có mã TR-, không bao giờ có phoneMatchConfirmed', async () => {
      const { c, api } = await mount({ lookup: { body: [wasteRequestRow()] } });
      await lookup(c);
      click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
      click(c.querySelector('input[name="phoneMatchConfirmed"]'));
      typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
      click(doorBtn(c));
      await flush();
      answerConfirm(true);
      await flush();
      const sent = posts(api, '/admin/waste/requests/r1/reject');
      expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ rejectionReason: 'UNPAID_POSTAGE', match: { parcelCode: 'TR-7K3M9Q' } });
    });

    it('huỷ hộp thoại thì không gửi gì và panel vẫn mở', async () => {
      const { c, api } = await mount({ lookup: { body: [wasteRequestRow()] } });
      await lookup(c);
      click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
      typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
      click(doorBtn(c));
      await flush();
      answerConfirm(false);
      await flush();
      expect(posts(api, '/reject')).toHaveLength(0);
      expect(c.querySelector('[data-receive-panel]')).not.toBeNull();
      expect(doorBtn(c)).not.toBeNull();

      click(doorBtn(c));
      await flush();
      answerConfirm(true);
      await flush();
      expect(posts(api, '/admin/waste/requests/r1/reject')).toHaveLength(1);
    });

    it('lỗi máy chủ: hiện đúng thông báo và giữ panel mở', async () => {
      const { c } = await mount({ lookup: { body: [wasteRequestRow()] }, reject: { status: 409, body: { message: 'Căn cứ đối chiếu không hợp lệ' } } });
      await lookup(c);
      click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
      typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
      click(doorBtn(c));
      await flush();
      answerConfirm(true);
      await flush();
      const panel = c.querySelector('[data-receive-panel]')!;
      expect(panel.querySelector('[role="alert"]')!.textContent).toContain('Căn cứ đối chiếu không hợp lệ');
      expect(doorBtn(c)).not.toBeNull();
      expect(c.textContent).not.toContain('Đã từ chối kiện tại cửa.');
    });
  });

  it('cân nặng ngoài 1..100000 gram bị chặn', async () => {
    const { c } = await mount({ lookup: { body: [wasteRequestRow()] } });
    await lookup(c);
    click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
    const panel = c.querySelector('[data-receive-panel]')!;
    typeInto(panel.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
    expect(confirmBtn(c).disabled).toBe(false);
    for (const bad of ['0', '100001']) {
      typeInto(panel.querySelector('input[name="receivedWeightGrams"]'), bad);
      expect(panel.textContent).toContain('Cân nặng là số nguyên từ 1 tới 100000 gram');
      expect(confirmBtn(c).disabled).toBe(true);
    }
  });

  it('kiện đã nhận rồi: báo giờ nhận và cho ghi vào hàng không rõ chủ (15.4)', async () => {
    const { c, api } = await mount({
      lookup: { body: [wasteRequestRow()] },
      receive: { body: { outcome: 'ALREADY_RECEIVED', receivedAt: '2026-10-17T02:05:00.000Z' } },
    });
    await lookup(c);
    click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
    typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
    click(confirmBtn(c));
    await flush();
    expect(c.textContent).toContain('Kiện này đã được nhận lúc 09:05. Nếu đây là kiện khác, hãy ghi vào hàng không rõ chủ');
    const b = byText(c, 'button', 'Ghi vào hàng không rõ chủ');
    click(b);
    click(b);
    await flush();
    const sent = posts(api, '/admin/waste/unmatched');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ carrier: 'GHN', trackingCode: 'GHN123456', description: 'Kiện thứ hai mang mã TR-7K3M9Q' });
    expect(c.textContent).toContain('Đã ghi vào hàng không rõ chủ.');
    expect(byText(c, 'button', 'Ghi vào hàng không rõ chủ')).toBeNull();
  });

  it('không khớp: kiện đã chuyển vào hàng không rõ chủ', async () => {
    const { c } = await mount({
      lookup: { body: [wasteRequestRow()] },
      receive: { body: { outcome: 'UNMATCHED', unmatchedId: 'un2', reason: 'EXPIRED_REQUEST' } },
    });
    await lookup(c);
    click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
    typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
    click(confirmBtn(c));
    await flush();
    expect(c.textContent).toContain('Yêu cầu đã hết hạn: kiện đã chuyển vào hàng không rõ chủ');
  });

  it('kiện của yêu cầu đã hết hạn hay đã xử lý: vẫn Nhận kiện, kiện vào hàng không rõ chủ kèm mã yêu cầu (15.4)', async () => {
    const { c, api } = await mount({
      lookup: {
        body: [
          wasteRequestRow({ status: 'EXPIRED', closeReason: 'HOLD_EXPIRED' }),
          wasteRequestRow({ id: 'r5', code: 'TR-EEEE55', status: 'COMPLETED', pointsAwarded: 20_000 }),
          wasteRequestRow({ id: 'r6', code: 'TR-FFFF66', status: 'CANCELLED' }),
          wasteRequestRow({ id: 'r7', code: 'TR-GGGG77', method: 'DROP_OFF', status: 'OPEN', carrier: null, trackingCode: null }),
        ],
      },
      receive: { body: { outcome: 'UNMATCHED', unmatchedId: 'un3', reason: 'EXPIRED_REQUEST' } },
    });
    await lookup(c, 'TR-7K3M9Q');
    expect(btn(lookupRow(c, 'r1'), 'Nhận kiện')).not.toBeNull();
    expect(btn(lookupRow(c, 'r5'), 'Nhận kiện')).not.toBeNull();
    expect(btn(lookupRow(c, 'r6'), 'Nhận kiện')).toBeNull();
    expect(btn(lookupRow(c, 'r7'), 'Nhận kiện')).toBeNull();
    click(btn(lookupRow(c, 'r1'), 'Nhận kiện'));
    typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
    click(confirmBtn(c));
    await flush();
    const sent = posts(api, '/admin/waste/requests/r1/receive');
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ match: { parcelCode: 'TR-7K3M9Q' } });
    expect(c.textContent).toContain('Yêu cầu đã hết hạn: kiện đã chuyển vào hàng không rõ chủ');
  });

  const PICK = { id: 'r9', code: 'TR-PICK99', method: 'PICKUP', status: 'OPEN', orderCode: 'TUBU2026101546241', carrier: null, trackingCode: null } as const;

  it('thu kèm đơn đã giao: Nhận kiện một chạm theo mã đơn, hỏi lại rồi gửi thân rỗng, tra lại để dòng đổi trạng thái', async () => {
    const { c, api } = await mount({ lookup: { body: [wasteRequestRow(PICK)] } });
    await lookup(c, 'TUBU2026101546241');
    const b = lookupRow(c, 'r9').querySelector<HTMLButtonElement>('[data-quick="receive"]')!;
    expect(b.textContent).toBe('Nhận kiện');
    click(b);
    click(b);
    await flush();
    expect(c.querySelector('[data-receive-panel]')).toBeNull();
    expect(confirmDialog()!.textContent).toContain('Kho đã nhận túi thu kèm đơn TUBU2026101546241');
    answerConfirm(true);
    await flush();
    await flush();
    const sent = posts(api, '/admin/waste/requests/r9/receive');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({});
    expect(c.textContent).toContain('Đã nhận TR-PICK99 lúc 09:05.');
    // Vá dòng tại chỗ, không tra lại (tra lại yêu cầu đã xong ra 404 và ghi LOOKUP_MISS).
    expect(api.calls.filter((x) => x.url.includes('/admin/waste/requests/lookup'))).toHaveLength(1);
    expect(lookupRow(c, 'r9').textContent).toContain('Kho đã nhận');
    expect(lookupRow(c, 'r9').querySelector('[data-quick="receive"]')).toBeNull();
    expect(lookupRow(c, 'r9').querySelector('[data-quick="count"]')).not.toBeNull();
  });

  it('thu kèm đơn: huỷ hộp thoại thì không gửi gì; đơn chưa giao hay yêu cầu không còn mở thì không có nút một chạm', async () => {
    const { c, api } = await mount({
      lookup: {
        body: [
          wasteRequestRow(PICK),
          wasteRequestRow({ ...PICK, id: 'r10', code: 'TR-PICK10', waitingReason: 'ORDER_NOT_DELIVERED' }),
          wasteRequestRow({ ...PICK, id: 'r11', code: 'TR-PICK11', status: 'COMPLETED', pointsAwarded: 5000 }),
        ],
      },
    });
    await lookup(c, 'TUBU2026101546241');
    click(lookupRow(c, 'r9').querySelector('[data-quick="receive"]'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(posts(api, '/receive')).toHaveLength(0);
    expect(lookupRow(c, 'r10').querySelector('[data-quick="receive"]')).toBeNull();
    expect(lookupRow(c, 'r11').querySelector('[data-quick="receive"]')).toBeNull();
    expect(btn(lookupRow(c, 'r11'), 'Nhận kiện')).not.toBeNull();
  });

  // Đúng 10 vỏ khai: còn trong trần một chạm (w8-01). Mặc định của wasteRequestDetail là 60.
  const tenUnits = () => wasteRequestDetail({ lines: wasteRequestDetail().lines.map((l, i) => ({ ...l, declaredQty: i === 0 ? 4 : 6 })) });

  it('w7-03: Cộng điểm một chạm đọc chi tiết, hỏi lại kèm số điểm theo khai, gửi số nhận bằng số khai', async () => {
    const { c, api } = await mount({
      queue: { body: { rows: [wasteRequestRow({ status: 'RECEIVED', declaredQtyTotal: 10 }), wasteRequestRow({ id: 'r2', code: 'TR-BBBB22' })], nextCursor: null } },
      detail: { body: tenUnits() },
    });
    expect(row(c, 'r2').querySelector('[data-quick]')).toBeNull();
    const b = row(c, 'r1').querySelector<HTMLButtonElement>('[data-quick="count"]')!;
    expect(b.textContent).toBe('Cộng điểm');
    click(b);
    await flush();
    expect(confirmDialog()!.textContent).toContain('Cộng 5.000 điểm theo đúng số khách khai: 4 thùng Thùng carton cũ, 6 vỏ Vỏ hộp sữa');
    answerConfirm(true);
    await flush();
    const sent = posts(api, '/admin/waste/requests/r1/confirm');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({
      lines: [
        { itemId: 'i1', declaredQty: 4, receivedQty: 4 },
        { itemId: 'i3', declaredQty: 6, receivedQty: 6 },
      ],
      oneTap: true,
    });
    expect(c.textContent).toContain('Đã cộng 20.000 điểm cho TR-7K3M9Q.');
  });

  it('w7-03: Cộng điểm chỉ có ở kiện kho đã nhận; gặp món nguy hại hay chi tiết đã đổi trạng thái thì mở chi tiết, không hỏi và không gửi', async () => {
    const detail = wasteRequestDetail();
    const hazardous = { ...detail, lines: detail.lines.map((l, i) => (i === 0 ? { ...l, hazardous: true } : l)) };
    const a = await mount({ queue: { body: { rows: [wasteRequestRow({ status: 'RECEIVED' })], nextCursor: null } }, detail: { body: hazardous } });
    click(row(a.c, 'r1').querySelector('[data-quick="count"]'));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(a.c.textContent).toContain('TR-7K3M9Q có món nguy hại cần kiểm: đếm ở màn chi tiết.');
    expect(posts(a.api, '/confirm')).toHaveLength(0);
    a.c.ownerDocument.body.innerHTML = '';

    const b = await mount({
      queue: {
        body: {
          rows: [wasteRequestRow({ status: 'RECEIVED' }), wasteRequestRow({ id: 'r7', code: 'TR-GGGG77', method: 'DROP_OFF', status: 'OPEN', carrier: null, trackingCode: null })],
          nextCursor: null,
        },
      },
      detail: { body: wasteRequestDetail({ status: 'COMPLETED' }) },
    });
    // Mang tới kho còn mở: chưa chắc khách đã tới, nên không có nút cộng điểm thẳng.
    expect(row(b.c, 'r7').querySelector('[data-quick="count"]')).toBeNull();
    click(row(b.c, 'r1').querySelector('[data-quick="count"]'));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(b.c.textContent).toContain('TR-7K3M9Q chưa tới bước đếm ở kho: đếm ở màn chi tiết.');
    expect(posts(b.api, '/confirm')).toHaveLength(0);
  });

  it('w8-01: dòng khai trên 10 vỏ không có nút Cộng điểm, thay bằng chú thích đếm tay; đúng 10 vỏ vẫn có nút', async () => {
    const { c } = await mount({
      queue: {
        body: {
          rows: [wasteRequestRow({ status: 'RECEIVED', declaredQtyTotal: 11 }), wasteRequestRow({ id: 'r2', code: 'TR-BBBB22', status: 'RECEIVED', declaredQtyTotal: 10 })],
          nextCursor: null,
        },
      },
    });
    expect(row(c, 'r1').querySelector('[data-quick="count"]')).toBeNull();
    expect(row(c, 'r1').querySelector('[data-quick-locked="count"]')!.textContent).toBe('Đơn trên 10 vỏ — vui lòng nhập số đếm thực tế từng dòng');
    expect(btn(row(c, 'r1'), 'Mở')).not.toBeNull();
    expect(row(c, 'r2').querySelector('[data-quick="count"]')).not.toBeNull();
    expect(row(c, 'r2').querySelector('[data-quick-locked]')).toBeNull();
  });

  it('w8-01: dòng chưa có tổng khai (bản cũ) mà chi tiết trên 10 vỏ thì mở chi tiết kèm chú thích, không hỏi và không gửi', async () => {
    const { c, api } = await mount({ queue: { body: { rows: [wasteRequestRow({ status: 'RECEIVED' })], nextCursor: null } } });
    click(row(c, 'r1').querySelector('[data-quick="count"]'));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(c.textContent).toContain('TR-7K3M9Q: Đơn trên 10 vỏ — vui lòng nhập số đếm thực tế từng dòng.');
    expect(posts(api, '/confirm')).toHaveLength(0);
  });

  it('w7-03: lỗi máy chủ khi Cộng điểm hiện nguyên văn kèm mã yêu cầu', async () => {
    const { c, api } = await mount({
      queue: { body: { rows: [wasteRequestRow({ status: 'RECEIVED' })], nextCursor: null } },
      detail: { body: tenUnits() },
      confirm: { status: 409, body: { message: 'Yêu cầu đã được xác nhận' } },
    });
    click(row(c, 'r1').querySelector('[data-quick="count"]'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('TR-7K3M9Q: Yêu cầu đã được xác nhận');
    // Lỗi cũng làm mới danh sách: người khác có thể đã xử lý yêu cầu.
    expect(requestUrls(api).filter((u) => u.includes('/admin/waste/requests?')).length).toBeGreaterThan(1);
  });

  it('nhận kiện từ hàng đợi: kết quả vẫn hiện sau khi danh sách tải lại', async () => {
    let received = false;
    const { c } = await mount({
      seed: { section: 'requests', preset: 'inTransit', n: 1 },
      receive: () => {
        received = true;
        return { body: { outcome: 'RECEIVED', requestId: 'r1', receivedAt: '2026-10-17T02:05:00.000Z' } };
      },
      queue: () => ({ body: { rows: received ? [] : [wasteRequestRow()], nextCursor: null } }),
    });
    click(btn(row(c, 'r1'), 'Nhận kiện'));
    typeInto(c.querySelector('input[name="parcelCode"]'), 'TR-7K3M9Q');
    click(confirmBtn(c));
    await flush();
    await flush();
    expect(c.querySelector('[data-receive-panel]')).not.toBeNull();
    expect(c.textContent).toContain('Đã nhận kiện lúc 09:05. Mở màn đếm để đếm số thực nhận.');
  });

  it('seed của hộp việc chọn sẵn hàng đợi; nhân viên bỏ qua hàng đợi chỉ admin (D3)', async () => {
    const a = await mount({ isAdmin: true, seed: { section: 'requests', preset: 'customerBlocked', n: 1 } });
    expect(picked(a.c)).toBe('Chờ vì khách bị khoá');
    expect(requestUrls(a.api)[0]!.endsWith('/admin/waste/requests?filter=CUSTOMER_BLOCKED')).toBe(true);
    const b = await mount({ isAdmin: true, seed: { section: 'requests', preset: 'orderMismatch', n: 2 } });
    expect(requestUrls(b.api).some((u) => u.endsWith('?filter=ORDER_MISMATCH'))).toBe(true);
    const s = await mount({ isAdmin: false, seed: { section: 'requests', preset: 'transitOverdue', n: 3 } });
    expect(picked(s.c)).toBe('Kho cần đếm');
    expect(s.api.calls.some((x) => x.url.includes('TRANSIT_OVERDUE'))).toBe(false);
    const o = await mount({ isAdmin: true, seed: { section: 'gifts', preset: 'orderMismatch', n: 4 } });
    expect(picked(o.c)).toBe('Kho cần đếm');
  });

  it('không có chữ cấm', async () => {
    const admin = await mount({ isAdmin: true, lookup: { body: [wasteRequestRow()] } });
    await lookup(admin.c);
    click(btn(lookupRow(admin.c, 'r1'), 'Nhận kiện'));
    expectNoBannedCopy(admin.c.textContent);
    const staff = await mount({ isAdmin: false });
    expectNoBannedCopy(staff.c.textContent);
  });
});

describe('hàng không rõ chủ', () => {
  const unmatchedUrls = (api: { calls: { url: string }[] }) => api.calls.map((x) => x.url).filter((u) => u.includes('/admin/waste/unmatched'));
  const unRow = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-unmatched="${id}"]`)!;
  const form = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-unmatched-form]')!;
  const openView = async (opts: Parameters<typeof mount>[0] = {}) => {
    const m = await mount(opts);
    pickStatus(m.c, 'Hàng không rõ chủ');
    await flush();
    return m;
  };

  it('danh sách kiện đang mở: giờ nhận, mã vận đơn, mô tả, lý do', async () => {
    const { c, api } = await openView();
    expect(unmatchedUrls(api).pop()!.endsWith('/admin/waste/unmatched')).toBe(true);
    const t = unRow(c, 'un1').textContent!;
    for (const x of [formatDateTime('2026-10-16T02:00:00.000Z'), 'GHN · GHN999', 'Thùng carton băng keo xanh', 'Không khớp yêu cầu nào']) {
      expect(t).toContain(x);
    }
    click(c.querySelector('input[name="showResolved"]'));
    await flush();
    expect(unmatchedUrls(api).pop()!.endsWith('/admin/waste/unmatched?status=RESOLVED')).toBe(true);
    expect(byText(c, 'label', 'Xem kiện đã xử lý')).not.toBeNull();
  });

  it('ghi kiện không rõ chủ: chỉ mô tả kiện, không ghi tên hay số điện thoại', async () => {
    const { c, api } = await openView();
    const f = form(c);
    expect(f.textContent).toContain('Chỉ mô tả kiện, không ghi tên hay số điện thoại người gửi.');
    expect(Array.from(f.querySelectorAll('input, textarea')).map((e) => e.getAttribute('name'))).toEqual(['carrier', 'trackingCode', 'description']);
    expect(btn(f, 'Ghi kiện')!.disabled).toBe(true);
    typeInto(f.querySelector('input[name="carrier"]'), 'GHN');
    typeInto(f.querySelector('input[name="trackingCode"]'), 'GHN555');
    typeInto(f.querySelector('input[name="description"]'), 'Bao nilon đen 3 kg');
    const b = btn(f, 'Ghi kiện')!;
    click(b);
    click(b);
    await flush();
    const sent = posts(api, '/admin/waste/unmatched');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url.endsWith('/admin/waste/unmatched')).toBe(true);
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ carrier: 'GHN', trackingCode: 'GHN555', description: 'Bao nilon đen 3 kg' });
    expect((form(c).querySelector('input[name="description"]') as HTMLInputElement).value).toBe('');
  });

  it('mô tả quá 200 ký tự hay để trống thì không ghi được', async () => {
    const { c } = await openView();
    const f = form(c);
    typeInto(f.querySelector('input[name="description"]'), 'a'.repeat(201));
    expect(f.textContent).toContain('Mô tả tối đa 200 ký tự');
    expect(btn(f, 'Ghi kiện')!.disabled).toBe(true);
    typeInto(f.querySelector('input[name="description"]'), 'a'.repeat(200));
    expect(f.textContent).not.toContain('Mô tả tối đa 200 ký tự');
    expect(btn(f, 'Ghi kiện')!.disabled).toBe(false);
    typeInto(f.querySelector('input[name="description"]'), '   ');
    expect(btn(f, 'Ghi kiện')!.disabled).toBe(true);
  });

  it('khớp kiện với yêu cầu: tra mã, chọn dòng (không tự chọn), ghi chú bắt buộc', async () => {
    const { c, api } = await openView({ lookup: { body: [wasteRequestRow()] } });
    click(btn(unRow(c, 'un1'), 'Khớp yêu cầu'));
    const panel = c.querySelector<HTMLElement>('[data-match-panel]')!;
    typeInto(panel.querySelector('input[name="matchCode"]'), 'TR-7K3M9Q');
    click(btn(panel, 'Tra'));
    await flush();
    const radios = panel.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(radios).toHaveLength(1);
    expect(radios[0]!.checked).toBe(false);
    const ok = () => btn(panel, 'Xác nhận khớp')!;
    expect(ok().disabled).toBe(true);
    click(radios[0]!);
    expect(ok().disabled).toBe(true);
    typeInto(panel.querySelector('textarea[name="resolveNote"]'), 'Mã TR trên kiện khớp');
    expect(ok().disabled).toBe(false);
    click(ok());
    click(ok());
    await flush();
    const sent = posts(api, '/admin/waste/unmatched/un1/resolve');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ action: 'MATCH', requestId: 'r1', note: 'Mã TR trên kiện khớp' });
    expect(c.querySelector('[data-match-panel]')).toBeNull();
  });

  it('bảng khớp, tra SĐT khách chưa có yêu cầu nào: nói rõ là chưa có, không hiện danh sách chọn rỗng', async () => {
    const { c } = await openView({ lookup: { body: [] } });
    click(btn(unRow(c, 'un1'), 'Khớp yêu cầu'));
    const panel = c.querySelector<HTMLElement>('[data-match-panel]')!;
    typeInto(panel.querySelector('input[name="matchCode"]'), '0900000123');
    click(btn(panel, 'Tra'));
    await flush();
    expect(panel.querySelector('[role="status"]')?.textContent).toBe('Khách này chưa có yêu cầu đổi rác nào.');
    expect(panel.querySelector('[data-match-results]')).toBeNull();
  });

  it('tra mã không thấy: lỗi hiện nguyên văn trong bảng khớp', async () => {
    const { c } = await openView({ lookup: { status: 404, body: { message: 'Không tìm thấy mã' } } });
    click(btn(unRow(c, 'un1'), 'Khớp yêu cầu'));
    const panel = c.querySelector<HTMLElement>('[data-match-panel]')!;
    typeInto(panel.querySelector('input[name="matchCode"]'), 'XXX');
    click(btn(panel, 'Tra'));
    await flush();
    expect(panel.querySelector('[role="alert"]')!.textContent).toContain('Không tìm thấy mã');
    expect(panel.querySelectorAll('input[type="radio"]')).toHaveLength(0);
  });

  it('nút đóng kiện không đọc như đóng bảng', async () => {
    const { c } = await openView();
    expect(btn(unRow(c, 'un1'), 'Đóng')).toBeNull();
    expect(btn(unRow(c, 'un1'), 'Đóng kiện')).not.toBeNull();
  });

  it('đóng kiện hỏi ghi chú rồi gửi CLOSE', async () => {
    const { c, api } = await openView();
    click(btn(unRow(c, 'un1'), 'Đóng kiện'));
    await flush();
    const d = confirmDialog()!;
    expect(d.textContent).toContain('Đóng kiện không rõ chủ');
    const ta = d.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(ta).not.toBeNull();
    expect(d.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!.disabled).toBe(true);
    typeInto(ta, 'Đã trả lại hãng');
    answerConfirm(true);
    await flush();
    const sent = posts(api, '/admin/waste/unmatched/un1/resolve');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({ action: 'CLOSE', note: 'Đã trả lại hãng' });
  });

  it('huỷ hộp thoại đóng kiện thì không gửi gì', async () => {
    const { c, api } = await openView();
    click(btn(unRow(c, 'un1'), 'Đóng kiện'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(posts(api, '/resolve')).toHaveLength(0);
  });

  it('kiện mâu thuẫn mã TR- và mã vận đơn: chỉ admin khớp được', async () => {
    const staff = await openView({ isAdmin: false });
    const s3 = unRow(staff.c, 'un3');
    expect(btn(s3, 'Khớp yêu cầu')).toBeNull();
    expect(s3.textContent).toContain('Chỉ admin khớp được kiện này');
    expect(btn(s3, 'Đóng kiện')).not.toBeNull();
    expect(btn(unRow(staff.c, 'un1'), 'Khớp yêu cầu')).not.toBeNull();
    const admin = await openView({ isAdmin: true });
    expect(btn(unRow(admin.c, 'un3'), 'Khớp yêu cầu')).not.toBeNull();
    expect(unRow(admin.c, 'un3').textContent).not.toContain('Chỉ admin khớp được kiện này');
  });

  it('lỗi của máy chủ hiện nguyên văn', async () => {
    const { c } = await openView({ unmatched: (init) => (init?.method === 'POST' ? { status: 400, body: { message: 'Mô tả không hợp lệ' } } : { body: [wasteUnmatched()] }) });
    const f = form(c);
    typeInto(f.querySelector('input[name="description"]'), 'Thùng nhỏ');
    click(btn(f, 'Ghi kiện'));
    await flush();
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Mô tả không hợp lệ');
    expect(btn(form(c), 'Ghi kiện')!.disabled).toBe(false);
  });

  it('seed wasteUnmatched mở thẳng hàng không rõ chủ (D3)', async () => {
    const { c, api } = await mount({ isAdmin: false, seed: { section: 'requests', preset: 'unmatched', n: 1 } });
    expect(picked(c)).toBe('Hàng không rõ chủ');
    expect(methodSelect(c)).toBeNull();
    expect(form(c).closest('details')!.open).toBe(false);
    expect(unmatchedUrls(api).some((u) => u.endsWith('/admin/waste/unmatched'))).toBe(true);
    expect(unRow(c, 'un1')).not.toBeNull();
    pickStatus(c, 'Kho cần đếm');
    await flush();
    expect(unRow(c, 'un1')).toBeNull();
    expect(row(c, 'r1')).not.toBeNull();
  });

  it('Mở trên dòng r1 hiện chi tiết yêu cầu', async () => {
    const { c } = await mount();
    click(btn(row(c, 'r1'), 'Mở'));
    await flush();
    expect(c.querySelector('[data-request-detail="r1"]')).not.toBeNull();
  });

  it('không có chữ cấm', async () => {
    const admin = await openView({ isAdmin: true });
    click(btn(unRow(admin.c, 'un1'), 'Khớp yêu cầu'));
    expectNoBannedCopy(admin.c.textContent);
    const staff = await openView({ isAdmin: false });
    expectNoBannedCopy(staff.c.textContent);
  });
});

describe('w17-03: nhận kiện hàng loạt và gợi ý khớp kiện', () => {
  const unRow = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-unmatched="${id}"]`)!;
  const cand = {
    requestId: 'r7',
    code: 'TR-CAND77',
    method: 'MAIL_IN' as const,
    status: 'IN_TRANSIT' as const,
    basis: 'TRACKING' as const,
    customerName: 'N*** A',
    customerPhone: '090***4567',
    carrier: 'GHN',
    trackingCode: 'GHN123456',
    createdAt: '2026-10-15T02:00:00.000Z',
  };
  const withCandidates = (init?: RequestInit) => ({
    body:
      init?.method === 'POST'
        ? { id: 'un1' }
        : [
            wasteUnmatched({ candidates: [cand] }),
            wasteUnmatched({ id: 'un3', reason: 'TR_TRACKING_CONFLICT', trackingCode: 'GHN777', relatedRequestId: 'r4', candidates: [{ ...cand, requestId: 'r8', code: 'TR-CAND88' }] }),
          ],
  });

  it('hàng đợi có ô chọn 44×44 cho yêu cầu còn chờ nhận; staff chỉ có Nhận kiện', async () => {
    const { c } = await mount({ isAdmin: false });
    const pick = c.querySelector<HTMLElement>('[data-waste-bulk-select="TR-7K3M9Q"]')!;
    expect(pick.className).toContain('min-h-[44px]');
    click(pick.querySelector('input'));
    await flush();
    const bar = document.querySelector<HTMLElement>('[data-waste-bulk-bar]')!;
    expect(bar.textContent).toContain('Đã chọn 1/50 yêu cầu');
    expect(bar.querySelector('select')).toBeNull();
    expect(byText(bar, 'button', 'Xem trước: Nhận kiện')).not.toBeNull();
  });

  it('admin ở hàng Gửi kho quá hạn chọn được Đóng vì thất lạc; đổi hàng đợi thì bỏ chọn', async () => {
    const { c } = await mount({ isAdmin: true, seed: { section: 'requests', preset: 'transitOverdue', n: 1 } });
    click(c.querySelector('[data-waste-bulk-select="TR-7K3M9Q"] input'));
    await flush();
    const options = Array.from(document.querySelectorAll('[data-waste-bulk-bar] select option')).map((o) => o.textContent);
    expect(options).toEqual(['Nhận kiện', 'Đóng vì thất lạc']);
    pickStatus(c, 'Kho cần đếm');
    await flush();
    expect(document.querySelector('[data-waste-bulk-bar]')).toBeNull();
  });

  it('kiện không rõ chủ có gợi ý: Khớp & nhận hỏi xác nhận rồi gửi MATCH kèm suggestion', async () => {
    const { c, api } = await mount({ isAdmin: false, unmatched: withCandidates });
    pickStatus(c, 'Hàng không rõ chủ');
    await flush();
    const list = unRow(c, 'un1').querySelector<HTMLElement>('[data-unmatched-candidates]')!;
    expect(list.textContent).toContain('TR-CAND77');
    expect(list.textContent).toContain('090***4567');
    expect(list.textContent).toContain('Trùng mã vận đơn');
    const go = byText(list, 'button', 'Khớp & nhận')!;
    expect(go.getAttribute('aria-label')).toBe('Khớp & nhận kiện với TR-CAND77');
    click(go);
    await flush();
    expect(confirmDialog()!.textContent).toContain('TR-CAND77');
    answerConfirm(true);
    await flush();
    const sent = posts(api, '/admin/waste/unmatched/un1/resolve');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]!.init!.body))).toEqual({
      action: 'MATCH',
      requestId: 'r7',
      note: 'Khớp nhanh theo gợi ý: trùng mã vận đơn TR-CAND77',
      suggestion: 'TRACKING',
    });
  });

  it('huỷ xác nhận thì không gửi; kiện tranh chấp TR- không hiện gợi ý cho staff', async () => {
    const { c, api } = await mount({ isAdmin: false, unmatched: withCandidates });
    pickStatus(c, 'Hàng không rõ chủ');
    await flush();
    expect(unRow(c, 'un3').querySelector('[data-unmatched-candidates]')).toBeNull();
    click(byText(unRow(c, 'un1'), 'button', 'Khớp & nhận'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(posts(api, '/resolve')).toHaveLength(0);
  });
});
