// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WasteDeskRequestDTO } from '@tubutree/shared-types';
import { byText, click, flush, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { headingProblems, unnamedControls } from '@/test-utils/a11y';
import { skin } from '@/components/pro-shared/mini-skin';
import { WAREHOUSE_DESK, makeDeskPoint, makeDeskRequest } from './recycle-fixtures';

// Chép ý recycle-desk.spec.tsx (Mini App, §4.10, §8, §15.3, §15.5): vào màn, tra mã, đếm, xác nhận, từ chối, trao quà.
// Khác Mini App: thông báo là dòng chữ trong trang (status/alert) thay cho snackbar; 403 của máy chủ được nói rõ.

const state = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  points: [] as unknown[],
  pointsGate: null as null | Promise<unknown>,
  pointsError: null as unknown,
  lookup: null as unknown,
  lookupError: null as unknown,
  lookupGate: null as null | Promise<unknown>,
  confirm: null as unknown as (body: unknown) => unknown,
  reject: null as unknown as (body: unknown) => unknown,
  fulfil: null as unknown as (body: unknown) => unknown,
  report: null as unknown,
  reportBy: {} as Record<string, unknown>,
  reportGate: {} as Record<string, Promise<unknown>>,
  reportError: null as unknown,
  config: { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } } as Record<string, unknown>,
  calls: [] as { method: string; path: string; body?: unknown; headers?: unknown }[],
}));

vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => state.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ retrySession: vi.fn() }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => state.config }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string) => {
      state.calls.push({ method: 'GET', path });
      if (path === '/waste/desk/points') {
        await state.pointsGate;
        if (state.pointsError) throw state.pointsError;
        return state.points;
      }
      if (/^\/waste\/desk\/points\/[^/]+\/report$/.test(path)) {
        const pointId = path.split('/')[4]!;
        await state.reportGate[pointId];
        if (state.reportError) throw state.reportError;
        return state.reportBy[pointId] ?? state.report;
      }
      throw new Error(`chưa mock ${path}`);
    },
    post: async (path: string, body?: unknown, opts?: { headers?: unknown }) => {
      state.calls.push({ method: 'POST', path, body, headers: opts?.headers });
      if (path === '/waste/desk/lookup') {
        await state.lookupGate;
        if (state.lookupError) throw state.lookupError;
        return state.lookup;
      }
      if (path === '/waste/desk/requests/req-1/confirm') return state.confirm(body);
      if (path === '/waste/desk/requests/req-1/reject') return state.reject(body);
      if (path === '/waste/desk/gifts/fulfil') return state.fulfil(body);
      throw new Error(`chưa mock ${path}`);
    },
    put: async (path: string, body?: unknown) => {
      state.calls.push({ method: 'PUT', path, body });
      if (path === '/waste/desk/points/pt-1/perk') return makeDeskPoint({ perkPendingText: (body as { perkText: string }).perkText });
      throw new Error(`chưa mock ${path}`);
    },
  },
}));

import { RecycleDesk, deskPreviewPoints } from './recycle-desk';

const REQ = makeDeskRequest();
const LINE0 = REQ.lines[0]!;
const CONFIRMED = { requestId: 'req-1', code: 'TR-8K2M9', status: 'COMPLETED', pointsAwarded: 6000, dropsAwarded: 0, quota: { limit: 500_000, used: 126_000, remaining: 374_000 }, staffDailyCapRemaining: 150_000 };
const GIFT = { id: 'red-1', giftName: 'Gói hạt giống Tubu', customerName: 'Ng*** A', status: 'READY', claimExpiresAt: '2099-12-16T17:30:00.000Z' };
const CODE_LABEL = 'Mã yêu cầu hoặc mã nhận quà';

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<RecycleDesk />);
  mounted.push(r);
  await flush(10);
  return r.container;
};
const button = (c: ParentNode, name: string) => byText(c, 'button', name) as HTMLButtonElement | null;
const label = (c: ParentNode, text: string) => (byText(c, 'label', text) as HTMLLabelElement | null)?.control ?? null;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const lineOf = (c: ParentNode, name: string) => byText(c, '[data-line]', name) as HTMLElement;
const minus = (c: ParentNode, name: string, n: number) => {
  for (let i = 0; i < n; i++) click(lineOf(c, name).querySelector('[aria-label^="Giảm số lượng"]'));
};
const plus = (c: ParentNode, name: string, n: number) => {
  for (let i = 0; i < n; i++) click(lineOf(c, name).querySelector('[aria-label^="Tăng số lượng"]'));
};
const lookupReq = (over: Partial<WasteDeskRequestDTO> = {}) => {
  state.lookup = { type: 'REQUEST', request: { ...REQ, ...over } };
};
async function lookUp(c: ParentNode, code = 'tr-8k2m9') {
  typeInto(label(c, CODE_LABEL), code);
  click(button(c, 'Tra mã'));
  await flush(10);
}
const calls = (path: string) => state.calls.filter((x) => x.method === 'POST' && x.path === path);

beforeEach(() => {
  state.phase = 'authenticated';
  state.points = [makeDeskPoint()];
  state.pointsError = null;
  state.pointsGate = null;
  state.lookupError = null;
  state.lookupGate = null;
  state.reportError = null;
  state.reportBy = {};
  state.reportGate = {};
  state.report = { pointId: 'pt-1', month: '2026-10', confirmations: 0, pointsAwarded: 0, quotaUsed: 0, units: [] };
  state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
  state.calls = [];
  state.confirm = () => CONFIRMED;
  state.reject = () => ({ requestId: 'req-1', code: 'TR-8K2M9', status: 'REJECTED' });
  state.fulfil = () => ({ ...GIFT, status: 'FULFILLED' });
  lookupReq();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/doi-rac/quay: vào màn (§16.1, §4.10)', () => {
  it('khách chưa đăng nhập: mời đăng nhập, không gọi danh sách điểm', async () => {
    state.phase = 'guest';
    const c = await mount();
    expect(c.querySelector('a[href^="/dang-nhap"]')).not.toBeNull();
    expect(state.calls).toEqual([]);
  });
  it('đang khôi phục phiên và phiên không khả dụng: không gọi API, không mời đăng nhập', async () => {
    state.phase = 'loading';
    let c = await mount();
    expect(c.textContent).toContain('Đang tải…');
    state.phase = 'unavailable';
    c = await mount();
    expect(c.textContent).toContain('Không kết nối được với Tubu Tree');
    expect(state.calls).toEqual([]);
  });
  it('không có điểm nào: không có ô nhập mã', async () => {
    state.points = [];
    const c = await mount();
    expect(c.textContent).toContain('Tài khoản của bạn chưa được gắn với điểm nhận nào');
    expect(label(c, CODE_LABEL)).toBeNull();
  });
  it('máy chủ trả 403: nói không có quyền, không hiện nút Thử lại', async () => {
    state.pointsError = Object.assign(new Error('Forbidden'), { status: 403 });
    const c = await mount();
    expect(c.textContent).toContain('Tài khoản này không có quyền nhận hàng tại điểm');
    expect(c.textContent).not.toContain('Forbidden');
    expect(button(c, 'Thử lại')).toBeNull();
  });
  it('danh sách điểm lỗi khác: báo lỗi có Thử lại, bấm thì tải lại và vào được màn', async () => {
    state.pointsError = new Error('Mất kết nối');
    const c = await mount();
    expect(c.textContent).toContain('Mất kết nối');
    state.pointsError = null;
    click(button(c, 'Thử lại'));
    await flush(10);
    expect(label(c, CODE_LABEL)).not.toBeNull();
  });
  it('không có điểm khi chương trình tắt: báo tạm dừng, không báo chưa được gắn', async () => {
    state.points = [];
    state.config = { isLoaded: true, waste: { enabled: false } };
    const c = await mount();
    expect(c.textContent).toContain('Chương trình đang tạm dừng');
    expect(c.textContent).not.toContain('chưa được gắn');
  });
  it('danh sách rỗng khi cấu hình công khai chưa tải: chưa kết luận tạm dừng hay chưa được gắn', async () => {
    state.points = [];
    state.config = { isLoaded: false, waste: { enabled: false } };
    const c = await mount();
    expect(c.textContent).not.toContain('Chương trình đang tạm dừng');
    expect(c.textContent).not.toContain('chưa được gắn');
  });
  it('đại lý: thẻ hạn mức tháng + ghi chú không tự cộng điểm', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Hạn mức điểm tháng này');
    expect(c.textContent).toContain('Đã dùng 120.000 / 500.000 điểm');
    expect(c.textContent).toContain('Còn lại 380.000 điểm');
    expect(c.textContent).toContain('Tubu cộng điểm cho khách theo số bạn xác nhận. Điểm không do cửa hàng cộng.');
  });
  it('một điểm: tên điểm hiện dưới tiêu đề; hạn mức có thanh tiến độ theo đã dùng trên giới hạn', async () => {
    const c = await mount();
    expect(byText(c, 'p', 'Đại lý Cô Ba')).not.toBeNull();
    expect(c.querySelector<HTMLElement>('[data-testid="progress-fill"]')?.style.width).toBe('24%');
  });
  it('khổ điện thoại: tên điểm nằm trên cùng, trước ô nhập mã, như Mini App', async () => {
    const c = await mount();
    const mobileName = Array.from(c.querySelectorAll('p')).find((p) => p.textContent === 'Đại lý Cô Ba' && p.className.includes('md:hidden'))!;
    expect(mobileName).toBeDefined();
    const input = c.querySelector('input')!;
    expect(mobileName.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('nhiều điểm: tên điểm chỉ nằm trên các tab, không lặp thành dòng riêng', async () => {
    state.points = [makeDeskPoint(), WAREHOUSE_DESK];
    const c = await mount();
    expect(byText(c, 'p', 'Đại lý Cô Ba')).toBeNull();
    expect(byText(c, '[role="tab"]', 'Đại lý Cô Ba')).not.toBeNull();
  });
  it('thứ tự như Mini App: ô nhập mã, hạn mức, thẻ yêu cầu, rồi ưu đãi và báo cáo; xác nhận có thanh dính đáy', async () => {
    const c = await mount();
    await lookUp(c);
    const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const quota = byText(c, 'p', 'Hạn mức điểm tháng này')!;
    const input = label(c, CODE_LABEL)!;
    const card = byText(c, 'h2', 'TR-8K2M9')!;
    const perk = byText(c, 'p, h2, h3', 'Ưu đãi riêng của cửa hàng')!;
    const report = c.querySelector('section[aria-label="Báo cáo tháng này"]')!;
    expect(before(input, quota) && before(quota, card) && before(card, perk) && before(perk, report)).toBe(true);
    expect(byText(c.querySelector('[data-testid="sticky-bar"]')!, 'button', 'Xác nhận đã nhận')).not.toBeNull();
  });
  it('nút "Từ chối cả yêu cầu" giống Mini: nền nút phụ, chữ màu cảnh báo', async () => {
    const c = await mount();
    await lookUp(c);
    const cls = button(c, 'Từ chối cả yêu cầu')!.className;
    expect(cls).toContain(skin.btnSecondary);
    expect(cls).toContain('!text-danger-fg');
  });
  it('đại lý không giới hạn hạn mức tháng', async () => {
    state.points = [makeDeskPoint({ quota: null })];
    const c = await mount();
    expect(c.textContent).toContain('Không giới hạn theo tháng');
  });
  it('kho: không có thẻ hạn mức, có dòng trần nhân viên trong ngày', async () => {
    state.points = [WAREHOUSE_DESK];
    const c = await mount();
    expect(c.textContent).toContain('Hôm nay còn xác nhận được 150.000 điểm');
    expect(c.textContent).not.toContain('Hạn mức điểm tháng này');
  });
  it('nhiều điểm: chọn điểm ở đầu màn', async () => {
    state.points = [makeDeskPoint(), WAREHOUSE_DESK];
    const c = await mount();
    click(byText(c, '[role="tab"]', 'Kho Tubu TP.HCM'));
    await flush();
    expect(c.textContent).toContain('Hôm nay còn xác nhận được 150.000 điểm');
  });
  it('một h1, mọi điều khiển có tên', async () => {
    const c = await mount();
    await lookUp(c);
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
  });
});

describe('/doi-rac/quay: tra mã và đếm (§4.10)', () => {
  it('gửi đúng mã đã cắt khoảng trắng; thẻ yêu cầu che tên và số', async () => {
    const c = await mount();
    await lookUp(c, '  tr-8k2m9 ');
    expect(calls('/waste/desk/lookup')[0]!.body).toEqual({ code: 'TR-8K2M9' });
    expect(c.textContent).toContain('Ng*** A');
    expect(c.textContent).toContain('090****567');
    expect(lineOf(c, 'Thùng carton').textContent).toContain('Khách khai 5 thùng');
  });
  it('nút Tra mã khoá khi ô mã trống', async () => {
    const c = await mount();
    expect(button(c, 'Tra mã')!.disabled).toBe(true);
  });
  it('tra mã trượt: hiện nguyên văn lỗi máy chủ', async () => {
    state.lookupError = new Error('Không tìm thấy mã');
    const c = await mount();
    await lookUp(c, 'TR-XXXXX');
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Không tìm thấy mã');
  });
  it('bộ đếm số thực nhận điền sẵn số khai, hiện "Tối đa N", không vượt số khai và chưa hỏi lý do', async () => {
    const c = await mount();
    await lookUp(c);
    expect(lineOf(c, 'Thùng carton').querySelector('[aria-live]')?.textContent).toBe('5');
    expect(lineOf(c, 'Thùng carton').textContent).toContain('Tối đa 5');
    plus(c, 'Thùng carton', 2);
    expect(lineOf(c, 'Thùng carton').querySelector('[aria-live]')?.textContent).toBe('5');
    expect(lineOf(c, 'Thùng carton').querySelector('[aria-label^="Tăng số lượng"]')?.getAttribute('aria-disabled')).toBe('true');
    expect(c.querySelectorAll('select')).toHaveLength(0);
    expect(button(c, 'Xác nhận đã nhận')!.disabled).toBe(false);
    expect(c.textContent).not.toContain('Chọn lý do cho món nhận thiếu để xác nhận');
  });
  it('điểm sẽ cộng tính trực tiếp theo nhóm', async () => {
    const c = await mount();
    await lookUp(c);
    expect(c.textContent).toContain('Điểm Tubu sẽ cộng cho khách: 6.000 điểm');
    minus(c, 'Vỏ hộp sữa', 1);
    expect(c.textContent).toContain('Điểm Tubu sẽ cộng cho khách: 5.000 điểm');
    minus(c, 'Thùng carton', 5);
    minus(c, 'Vỏ hộp sữa', 4);
    expect(c.textContent).toContain('Điểm Tubu sẽ cộng cho khách: 0 điểm');
    expect(deskPreviewPoints([{ unitsPerPoint: 10, pointsPerGroup: 1000 }], { a: 25 }, ['a'])).toBe(2000);
  });
  it('dòng thiếu phải có lý do (7 lý do) thì nút xác nhận mới mở', async () => {
    const c = await mount();
    await lookUp(c);
    minus(c, 'Vỏ hộp sữa', 2);
    expect(button(c, 'Xác nhận đã nhận')!.disabled).toBe(true);
    expect(c.textContent).toContain('Chọn lý do cho món nhận thiếu để xác nhận');
    expect(lineOf(c, 'Vỏ hộp sữa').textContent).toContain('Lý do nhận thiếu');
    const reason = lineOf(c, 'Vỏ hộp sữa').querySelector<HTMLSelectElement>('select[aria-label="Lý do nhận thiếu: Vỏ hộp sữa"]')!;
    expect(reason.options[0]!.textContent).toBe('Chọn lý do');
    expect(reason.options[0]!.disabled).toBe(true);
    expect(reason.value).toBe('');
    expect(Array.from(reason.options).slice(1).map((o) => o.textContent)).toEqual(['Ướt', 'Bẩn', 'Lẫn vật lạ', 'Sai loại', 'Hỏng', 'Không nhận', 'Khác']);
    expect(lineOf(c, 'Thùng carton').querySelector('select')).toBeNull();
    selectValue(reason, 'DIRTY');
    expect(button(c, 'Xác nhận đã nhận')!.disabled).toBe(false);
    expect(c.textContent).not.toContain('Chọn lý do cho món nhận thiếu để xác nhận');
  });
  it('pin: có bộ đếm, nhắc cất riêng, 25 viên cộng 2.000 điểm, gửi số nhận thật không kèm lý do', async () => {
    lookupReq({ lines: [{ ...LINE0, itemId: 'item-battery', itemName: 'Pin đã dùng', unitLabel: 'viên', hazardous: true, declaredQty: 25, unitsPerPoint: 10, pointsPerGroup: 1000 }] });
    const c = await mount();
    await lookUp(c);
    expect(lineOf(c, 'Pin đã dùng').querySelector('[aria-label^="Tăng số lượng"]')).not.toBeNull();
    expect(lineOf(c, 'Pin đã dùng').textContent).toContain('Cất riêng vào thùng kín, không lẫn đồ khác');
    expect(lineOf(c, 'Pin đã dùng').textContent).toContain('Pin phồng, chảy nước: không đếm, không giữ, trả khách; lý do nhận thiếu chọn "Hỏng"');
    expect(c.textContent).toContain('Điểm Tubu sẽ cộng cho khách: 2.000 điểm');
    expect(button(c, 'Xác nhận đã nhận')!.disabled).toBe(false);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/confirm')[0]!.body).toEqual({
      lines: [{ itemId: 'item-battery', declaredQty: 25, receivedQty: 25 }],
    });
  });
  describe('yêu cầu vừa đóng', () => {
    // Chỉ giả Date: hẹn giờ thật vẫn chạy để react-query và flush hoạt động.
    beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-28T08:00:00.000Z') }));
    afterEach(() => void vi.useRealTimers());
    it.each([
      ['COMPLETED', 'Đã duyệt lúc 10:05'],
      ['REJECTED', 'Đã từ chối'],
    ] as const)('yêu cầu %s: thẻ chỉ xem, không bộ đếm, không nút', async (status, text) => {
      lookupReq({ status, closedAt: '2026-10-28T03:05:00.000Z', lines: [{ ...LINE0, receivedQty: 5 }] });
      const c = await mount();
      await lookUp(c);
      expect(c.textContent).toContain(text);
      if (status === 'COMPLETED') expect(lineOf(c, 'Thùng carton').textContent).toContain('Đã nhận 5 thùng');
      expect(c.querySelector('[aria-label^="Tăng số lượng"]')).toBeNull();
      expect(button(c, 'Xác nhận đã nhận')).toBeNull();
      expect(button(c, 'Từ chối cả yêu cầu')).toBeNull();
    });
    it('duyệt từ hôm trước: ghi cả ngày, để không đọc nhầm là hôm nay', async () => {
      lookupReq({ status: 'COMPLETED', closedAt: '2026-10-27T03:05:00.000Z', lines: [{ ...LINE0, receivedQty: 5 }] });
      const c = await mount();
      await lookUp(c);
      expect(c.textContent).toContain('Đã duyệt lúc 10:05 ngày 27/10');
    });
  });
});

describe('/doi-rac/quay: món chỉ kho HCMC nhận', () => {
  const MILK_ONLY = { ...REQ.lines[1]!, itemName: 'Vỏ chai Tubu', warehouseOnly: true };
  it('điểm đối tác: dòng đó mặc định 0, có câu giải thích, không bộ đếm; duyệt gửi số nhận 0 kèm lý do "Không nhận"', async () => {
    lookupReq({ lines: [LINE0, MILK_ONLY] });
    const c = await mount();
    await lookUp(c);
    expect(lineOf(c, 'Vỏ chai Tubu').textContent).toContain('Chỉ kho TP.HCM nhận, trả lại khách');
    expect(lineOf(c, 'Vỏ chai Tubu').querySelector('[aria-label^="Tăng số lượng"]')).toBeNull();
    expect(lineOf(c, 'Vỏ chai Tubu').querySelector('select')).toBeNull();
    expect(lineOf(c, 'Thùng carton').textContent).not.toContain('Chỉ kho TP.HCM nhận');
    expect(c.textContent).toContain('Điểm Tubu sẽ cộng cho khách: 5.000 điểm');
    expect(button(c, 'Xác nhận đã nhận')!.disabled).toBe(false);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/confirm')[0]!.body).toEqual({
      lines: [
        { itemId: 'item-carton', declaredQty: 5, receivedQty: 5 },
        { itemId: 'item-milk', declaredQty: 5, receivedQty: 0, shortfallReason: 'NOT_ACCEPTED' },
      ],
    });
  });
  it('kho Tubu: món chỉ kho nhận vẫn mặc định số khai, có bộ đếm', async () => {
    state.points = [WAREHOUSE_DESK];
    lookupReq({ pointId: 'wh-1', lines: [LINE0, MILK_ONLY] });
    const c = await mount();
    await lookUp(c);
    expect(c.textContent).not.toContain('Chỉ kho TP.HCM nhận, trả lại khách');
    expect(lineOf(c, 'Vỏ chai Tubu').querySelector('[aria-label^="Tăng số lượng"]')).not.toBeNull();
    expect(c.textContent).toContain('Điểm Tubu sẽ cộng cho khách: 6.000 điểm');
  });
  it('tra yêu cầu của điểm khác tab đang chọn: tự chuyển sang tab của điểm đó để thẻ hạn mức khớp yêu cầu', async () => {
    state.points = [makeDeskPoint(), WAREHOUSE_DESK];
    lookupReq({ method: 'MAIL_IN', pointId: 'wh-1', lines: [LINE0] });
    const c = await mount();
    expect(byText(c, '[role="tab"]', 'Đại lý Cô Ba')!.getAttribute('aria-selected')).toBe('true');
    await lookUp(c);
    expect(byText(c, '[role="tab"]', 'Kho Tubu TP.HCM')!.getAttribute('aria-selected')).toBe('true');
  });
  it('đang ở tab đối tác nhưng tra kiện về kho: theo luật của kho, không khoá dòng', async () => {
    state.points = [makeDeskPoint(), WAREHOUSE_DESK];
    lookupReq({ method: 'MAIL_IN', pointId: 'wh-1', lines: [LINE0, MILK_ONLY] });
    const c = await mount();
    await lookUp(c);
    expect(c.textContent).not.toContain('Chỉ kho TP.HCM nhận, trả lại khách');
    expect(lineOf(c, 'Vỏ chai Tubu').querySelector('[aria-label^="Tăng số lượng"]')).not.toBeNull();
  });
});

describe('/doi-rac/quay: duyệt mà chưa đủ để cộng điểm', () => {
  it('0 điểm: tiêu đề không nói "cộng 0 điểm"', async () => {
    state.confirm = () => ({ ...CONFIRMED, pointsAwarded: 0, quota: null });
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    const status = c.querySelector('[role="status"]')!;
    expect(status.textContent).toContain('Đã ghi nhận. Lần này chưa đủ để cộng điểm');
    expect(status.textContent).not.toMatch(/cộng 0/);
  });
});

describe('/doi-rac/quay: quét mã bằng camera trình duyệt', () => {
  const stopTrack = vi.fn();
  const scan = { value: 'TR-8K2M9', throwOnce: false };
  const supported = { formats: ['qr_code', 'ean_13'] as string[] | Error };
  class FakeDetector {
    static async getSupportedFormats() {
      if (supported.formats instanceof Error) throw supported.formats;
      return supported.formats;
    }
    async detect() {
      if (scan.throwOnce) {
        scan.throwOnce = false;
        throw new Error('khung hình chưa sẵn sàng');
      }
      return [{ rawValue: scan.value }];
    }
  }
  const camera = (getUserMedia: () => Promise<unknown>) =>
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  const waitFrames = () => act(async () => void (await new Promise((r) => setTimeout(r, 700))));

  beforeEach(() => {
    stopTrack.mockClear();
    scan.value = 'TR-8K2M9';
    scan.throwOnce = false;
    supported.formats = ['qr_code', 'ean_13'];
    Object.defineProperty(window, 'BarcodeDetector', { configurable: true, writable: true, value: FakeDetector });
    camera(async () => ({ getTracks: () => [{ stop: stopTrack }] }));
    // jsdom chưa cài đặt play() của thẻ video.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  it('có BarcodeDetector: nút nằm trước ô gõ, quét ra mã thì tra luôn và tắt camera', async () => {
    const c = await mount();
    const scanBtn = button(c, 'Quét mã của khách')!;
    expect(scanBtn).not.toBeNull();
    expect(Boolean(scanBtn.compareDocumentPosition(label(c, CODE_LABEL)!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    click(scanBtn);
    await flush(3);
    expect(dialog()).not.toBeNull();
    await waitFrames();
    expect(calls('/waste/desk/lookup')[0]!.body).toEqual({ code: 'TR-8K2M9' });
    expect(label(c, CODE_LABEL)).toHaveProperty('value', 'TR-8K2M9');
    expect(stopTrack).toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });
  it('quầy đang xác nhận: nút quét báo aria-disabled và không mở camera; mã quét ra giữa chừng không tra chồng', async () => {
    const gate = deferred();
    state.confirm = () => gate.promise;
    const c = await mount();
    await lookUp(c);
    const scanBtn = button(c, 'Quét mã của khách')!;
    click(scanBtn);
    await flush(3);
    expect(dialog()).not.toBeNull();
    click(button(c, 'Xác nhận đã nhận'));
    await flush(3);
    expect(calls('/waste/desk/requests/req-1/confirm')).toHaveLength(1);
    expect(scanBtn.disabled).toBe(false);
    expect(scanBtn.getAttribute('aria-disabled')).toBe('true');
    await waitFrames();
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
    gate.resolve(CONFIRMED);
    await flush(10);
  });
  it('quét ra mã lúc quầy bận: mã được điền vào ô và giữ qua lúc xác nhận xong, không tra tự động; hết bận bấm Tra mã thì tra', async () => {
    const gate = deferred();
    state.confirm = () => gate.promise;
    scan.value = 'TR-NX77K';
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Quét mã của khách'));
    await flush(3);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(3);
    await waitFrames();
    expect(dialog()).toBeNull();
    expect(label(c, CODE_LABEL)).toHaveProperty('value', 'TR-NX77K');
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
    gate.resolve(CONFIRMED);
    await flush(10);
    expect(label(c, CODE_LABEL)).toHaveProperty('value', 'TR-NX77K');
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
    click(button(c, 'Tra mã'));
    await flush(6);
    expect(calls('/waste/desk/lookup')).toHaveLength(2);
    expect(calls('/waste/desk/lookup')[1]!.body).toEqual({ code: 'TR-NX77K' });
  });
  it('quét ra mã: lúc lệnh tra còn bay, bấm Tra mã không tra chồng', async () => {
    const gate = deferred();
    state.lookupGate = gate.promise;
    const c = await mount();
    click(button(c, 'Quét mã của khách'));
    await flush(3);
    await waitFrames();
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
    click(button(c, 'Tra mã'));
    await flush(4);
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
    gate.resolve(undefined);
    await flush(8);
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
  });
  it('quét nội dung không phải mã Đổi rác: báo trong khung quét, không tra', async () => {
    scan.value = 'https://example.com';
    const c = await mount();
    click(button(c, 'Quét mã của khách'));
    await flush(3);
    await waitFrames();
    expect(dialog()?.textContent).toContain('Mã QR này không phải mã Đổi rác');
    expect(calls('/waste/desk/lookup')).toHaveLength(0);
    click(button(dialog()!, 'Đóng'));
    await flush(2);
    expect(stopTrack).toHaveBeenCalled();
  });
  it('khung hình chưa sẵn sàng làm detect lỗi một nhịp: vẫn quét tiếp ở nhịp sau', async () => {
    scan.throwOnce = true;
    const c = await mount();
    click(button(c, 'Quét mã của khách'));
    await flush(3);
    await waitFrames();
    expect(calls('/waste/desk/lookup')[0]!.body).toEqual({ code: 'TR-8K2M9' });
  });
  it('không cấp quyền camera: đóng khung quét, báo gõ tay, ô gõ vẫn dùng được', async () => {
    camera(async () => {
      throw new Error('NotAllowedError');
    });
    const c = await mount();
    click(button(c, 'Quét mã của khách'));
    await flush(5);
    expect(dialog()).toBeNull();
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('gõ mã');
    expect(calls('/waste/desk/lookup')).toHaveLength(0);
    expect(label(c, CODE_LABEL)).not.toBeNull();
  });
  it('quyền camera bị chặn: câu báo bảo cho phép camera, không bảo "thử lại"', async () => {
    camera(async () => {
      throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    });
    const c = await mount();
    click(button(c, 'Quét mã của khách'));
    await flush(5);
    expect(dialog()).toBeNull();
    const alert = c.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('Hãy cho phép camera');
    expect(alert).toContain('gõ mã bên dưới');
    expect(alert).not.toContain('thử lại');
  });
  it('BarcodeDetector không đọc được QR (thiếu Play Services) hay không hỏi được định dạng: vẫn hiện nút quét (W45: bộ đọc JS đọc thay)', async () => {
    supported.formats = ['ean_13', 'code_128'];
    expect(button(await mount(), 'Quét mã của khách')).not.toBeNull();
    supported.formats = new Error('không hỏi được');
    expect(button(await mount(), 'Quét mã của khách')).not.toBeNull();
  });
  it('không có BarcodeDetector (iPhone): vẫn có nút quét là nút chính, lối chụp/chọn ảnh mã QR, ô gõ và nút Tra mã (W45)', async () => {
    delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
    const c = await mount();
    expect(button(c, 'Quét mã của khách')).not.toBeNull();
    expect(button(c, 'Chụp/chọn ảnh mã QR')).not.toBeNull();
    expect(button(c, 'Tra mã')!.className).toContain(skin.btnSecondary);
    expect(label(c, CODE_LABEL)).not.toBeNull();
    expect(button(c, 'Tra mã')).not.toBeNull();
    click(button(c, 'Quét mã của khách'));
    await flush(3);
    expect(dialog()).not.toBeNull();
  });
  it('không có API camera (WebView cũ): không có nút quét, còn lối chụp/chọn ảnh; "Tra mã" là nút chính', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    const c = await mount();
    expect(button(c, 'Quét mã của khách')).toBeNull();
    expect(button(c, 'Chụp/chọn ảnh mã QR')).not.toBeNull();
    typeInto(label(c, CODE_LABEL), 'TR-8K2M9');
    expect(button(c, 'Tra mã')!.className).not.toContain(skin.btnSecondary);
  });
});

describe('/doi-rac/quay: xác nhận và từ chối (§4.10, §15.5)', () => {
  it('xác nhận: body đủ dòng, báo Tubu sẽ cộng, hạn mức mới, xoá thẻ; không gửi match cho điểm đại lý', async () => {
    const c = await mount();
    await lookUp(c);
    state.points = [makeDeskPoint({ quota: { limit: 500_000, used: 126_000, remaining: 374_000 } })];
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    const sent = calls('/waste/desk/requests/req-1/confirm');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({ lines: [{ itemId: 'item-carton', declaredQty: 5, receivedQty: 5 }, { itemId: 'item-milk', declaredQty: 5, receivedQty: 5 }] });
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã ghi nhận. Tubu sẽ cộng 6.000 điểm cho khách');
    expect(c.textContent).toContain('Còn lại 374.000 điểm');
    expect(button(c, 'Xác nhận đã nhận')).toBeNull();
    expect(button(c, 'Từ chối cả yêu cầu')).toBeNull();
    expect(c.textContent).toContain('Yêu cầu TR-8K2M9 của Ng*** A đã xong');
    expect(c.textContent).toContain('Hạn mức còn lại: 374.000 điểm');
    expect(label(c, CODE_LABEL)).toHaveProperty('value', '');
  });
  it('thẻ kết quả ở lại màn tới khi bấm "Nhận yêu cầu khác"; số hạn mức lấy từ phản hồi, không bịa khi điểm không giới hạn', async () => {
    state.confirm = () => ({ ...CONFIRMED, quota: null });
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect(c.textContent).toContain('Yêu cầu TR-8K2M9 của Ng*** A đã xong');
    expect(c.textContent).not.toContain('Hạn mức còn lại:');
    click(button(c, 'Nhận yêu cầu khác'));
    await flush();
    expect(c.querySelector('[role="status"]')).toBeNull();
    expect(label(c, CODE_LABEL)).toHaveProperty('value', '');
  });
  it('kho: thẻ kết quả nêu số điểm còn được xác nhận hôm nay lấy từ phản hồi', async () => {
    state.points = [WAREHOUSE_DESK];
    lookupReq({ method: 'MAIL_IN', status: 'RECEIVED', pointId: 'wh-1', lines: [LINE0] });
    state.confirm = () => ({ ...CONFIRMED, quota: null });
    const c = await mount();
    await lookUp(c, 'TR-8K2M9');
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect(c.textContent).toContain('Còn được xác nhận hôm nay: 150.000 điểm');
    expect(c.textContent).not.toContain('Hạn mức còn lại:');
  });
  it('dòng thiếu gửi kèm shortfallReason', async () => {
    const c = await mount();
    await lookUp(c);
    minus(c, 'Vỏ hộp sữa', 5);
    selectValue(lineOf(c, 'Vỏ hộp sữa').querySelector('select'), 'WET');
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    const body = calls('/waste/desk/requests/req-1/confirm')[0]!.body as { lines: unknown[] };
    expect(body.lines[1]).toEqual({ itemId: 'item-milk', declaredQty: 5, receivedQty: 0, shortfallReason: 'WET' });
  });
  it('kho + Gửi về kho chưa nhận: xác nhận và từ chối gửi match.parcelCode là mã đã tra', async () => {
    state.points = [WAREHOUSE_DESK];
    lookupReq({ method: 'MAIL_IN', status: 'IN_TRANSIT', pointId: 'wh-1', lines: [LINE0] });
    state.confirm = () => {
      throw new Error('Vui lòng thử lại');
    };
    const c = await mount();
    await lookUp(c, 'TR-8K2M9');
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/confirm')[0]!.body).toEqual({
      lines: [{ itemId: 'item-carton', declaredQty: 5, receivedQty: 5 }],
      match: { parcelCode: 'TR-8K2M9' },
    });
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Vui lòng thử lại');
    click(button(c, 'Từ chối cả yêu cầu'));
    await flush();
    click(dialog()!.querySelector('input[type="radio"][aria-label="Ướt"]'));
    click(byText(dialog()!, 'button', 'Từ chối yêu cầu'));
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/reject')[0]!.body).toEqual({ rejectionReason: 'WET', match: { parcelCode: 'TR-8K2M9' } });
  });
  it('bưu kiện về kho tra khi đang ở tab đối tác: vẫn gửi match, thẻ xong nói số của kho chứ không phải của tab cũ', async () => {
    state.points = [makeDeskPoint(), WAREHOUSE_DESK];
    lookupReq({ method: 'MAIL_IN', status: 'IN_TRANSIT', pointId: 'wh-1', lines: [LINE0] });
    state.confirm = () => ({ ...CONFIRMED, quota: null, staffDailyCapRemaining: 145_000 });
    const c = await mount();
    await lookUp(c, 'TR-8K2M9');
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect((calls('/waste/desk/requests/req-1/confirm')[0]!.body as { match: unknown }).match).toEqual({ parcelCode: 'TR-8K2M9' });
    expect(byText(c, '[role="tab"]', 'Kho Tubu TP.HCM')!.getAttribute('aria-selected')).toBe('true');
    expect(c.textContent).toContain('Còn được xác nhận hôm nay: 145.000 điểm');
    expect(c.textContent).not.toContain('Còn lại 380.000 điểm');
  });
  it('kho + kiện đã RECEIVED: không gửi match', async () => {
    state.points = [WAREHOUSE_DESK];
    lookupReq({ method: 'MAIL_IN', status: 'RECEIVED', pointId: 'wh-1', lines: [LINE0] });
    const c = await mount();
    await lookUp(c, 'TR-8K2M9');
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/confirm')[0]!.body).not.toHaveProperty('match');
  });
  it.each([
    'Điểm đã hết hạn mức tháng, còn 3.000 điểm',
    'Khách đang bị khoá, không cộng điểm được',
    'Bạn đã chạm trần điểm xác nhận hôm nay',
    'Khách vừa sửa yêu cầu, vui lòng tra lại mã',
  ])('lỗi máy chủ "%s" hiện nguyên văn', async (msg) => {
    state.confirm = () => {
      throw new Error(msg);
    };
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain(msg);
    expect(c.textContent).toContain('Ng*** A');
  });
  it('lỗi 403 khi xác nhận: hiện lời nói rõ không có quyền', async () => {
    state.confirm = () => {
      throw Object.assign(new Error('Forbidden'), { status: 403 });
    };
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Tài khoản này không có quyền nhận hàng tại điểm');
  });
  it('"Từ chối cả yêu cầu": danh sách lý do của điểm rồi gọi reject kèm ghi chú', async () => {
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Từ chối cả yêu cầu'));
    await flush();
    const sheet = dialog()!;
    expect(sheet.querySelector('[role="radiogroup"][aria-label="Lý do từ chối"]')).not.toBeNull();
    expect(Array.from(sheet.querySelectorAll('input[type="radio"]')).map((r) => r.getAttribute('aria-label'))).toEqual([
      'Ướt', 'Bẩn', 'Lẫn vật lạ', 'Sai loại', 'Hỏng', 'Không nhận', 'Quá khổ', 'Có pin hoặc vật nguy hại', 'Khác',
    ]);
    const send = byText(sheet, 'button', 'Từ chối yêu cầu') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(sheet.textContent).toContain('Chọn một lý do');
    click(sheet.querySelector('input[type="radio"][aria-label="Ướt"]'));
    expect(sheet.textContent).not.toContain('Chọn một lý do');
    typeInto(label(sheet, 'Ghi chú (không bắt buộc)'), 'thùng ướt hết');
    click(send);
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/reject')[0]!.body).toEqual({ rejectionReason: 'WET', rejectionNote: 'thùng ướt hết' });
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã từ chối yêu cầu TR-8K2M9');
    expect(dialog()).toBeNull();
  });
  it('lý do Khác bắt buộc ghi chú', async () => {
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Từ chối cả yêu cầu'));
    await flush();
    const sheet = dialog()!;
    click(sheet.querySelector('input[type="radio"][aria-label="Khác"]'));
    const send = byText(sheet, 'button', 'Từ chối yêu cầu') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    typeInto(label(sheet, 'Ghi chú (bắt buộc với lý do Khác)'), 'thùng lẫn đồ khác');
    expect(send.disabled).toBe(false);
  });
});

describe('/doi-rac/quay: trao quà ở kho (§8, §15.3)', () => {
  beforeEach(() => {
    state.points = [WAREHOUSE_DESK];
    state.lookup = { type: 'GIFT', redemption: GIFT };
  });
  it('mã QG-: tên quà, khách che, hạn nhận; "Trao quà" gửi code + pointId', async () => {
    const c = await mount();
    await lookUp(c, 'qg-8k2m9p4t');
    expect(c.textContent).toContain('Gói hạt giống Tubu');
    expect(c.textContent).toContain('Hạn nhận 17/12/2099');
    click(button(c, 'Trao quà'));
    await flush(10);
    expect(calls('/waste/desk/gifts/fulfil')[0]!.body).toEqual({ code: 'QG-8K2M9P4T', pointId: 'wh-1' });
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã trao Gói hạt giống Tubu');
    expect(button(c, 'Trao quà')).toBeNull();
  });
  it('Trao quà dùng mã đã tra, không dùng chữ đang gõ dở', async () => {
    const c = await mount();
    await lookUp(c, 'QG-AAAAAAAA');
    typeInto(label(c, CODE_LABEL), 'QG-BBBBBBBB');
    click(button(c, 'Trao quà'));
    await flush(10);
    expect(calls('/waste/desk/gifts/fulfil')[0]!.body).toEqual({ code: 'QG-AAAAAAAA', pointId: 'wh-1' });
  });
  it('đang gửi thì nút khoá: bấm hai lần chỉ gọi một lần', async () => {
    state.fulfil = () => new Promise(() => {});
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    click(button(c, 'Trao quà'));
    await flush();
    // Không `disabled` thật khi đang gửi (Chromium thả focus về body): báo aria-busy/aria-disabled, chặn ở handler.
    expect(button(c, 'Trao quà')!.disabled).toBe(false);
    expect(button(c, 'Trao quà')!.getAttribute('aria-disabled')).toBe('true');
    expect(button(c, 'Trao quà')!.getAttribute('aria-busy')).toBe('true');
    click(button(c, 'Trao quà'));
    expect(calls('/waste/desk/gifts/fulfil')).toHaveLength(1);
  });
  it('điểm không bật trao quà: không có nút, có câu giải thích', async () => {
    state.points = [{ ...WAREHOUSE_DESK, giftHandoverEnabled: false }];
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    expect(c.textContent).toContain('Điểm này không trao quà');
    expect(button(c, 'Trao quà')).toBeNull();
  });
  it('quầy kho mà nhân viên không có nhóm KHO (giftHandoverAllowed=false): không có nút, có câu nói rõ vì sao', async () => {
    state.points = [{ ...WAREHOUSE_DESK, giftHandoverAllowed: false }];
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    expect(c.textContent).toContain('Chỉ nhân viên nhóm Kho hoặc quản trị viên trao quà tại kho');
    expect(button(c, 'Trao quà')).toBeNull();
    expect(calls('/waste/desk/gifts/fulfil')).toHaveLength(0);
  });
  it.each([
    ['FULFILLED', 'Quà đã được trao'],
    ['CANCELLED', 'Lượt đổi quà đã huỷ'],
  ] as const)('lượt không còn READY (%s): hiện trạng thái, không có nút', async (status, text) => {
    state.lookup = { type: 'GIFT', redemption: { ...GIFT, status } };
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    expect(c.textContent).toContain(text);
    expect(button(c, 'Trao quà')).toBeNull();
  });
  it('lượt đã huỷ do quá hạn: hiện lý do và điểm đã hoàn, chỉ đọc', async () => {
    state.lookup = {
      type: 'GIFT',
      redemption: { ...GIFT, status: 'CANCELLED', cancelledAt: '2026-11-11T03:00:00.000Z', cancelReason: 'Quá hạn nhận', pointsCost: 30000, refundedPoints: 30000 },
    };
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    expect(c.textContent).toContain('Lượt đổi quà đã huỷ');
    expect(c.textContent).toContain('Lý do: Quá hạn nhận');
    expect(c.textContent).toMatch(/Đã hoàn 30\.000 điểm cho khách/);
    expect(button(c, 'Trao quà')).toBeNull();
  });
  it('lượt đã trao: hiện giờ trao và số điểm đã đổi, không có nút', async () => {
    state.lookup = { type: 'GIFT', redemption: { ...GIFT, status: 'FULFILLED', fulfilledAt: '2026-11-10T03:00:00.000Z', pointsCost: 30000 } };
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    expect(c.textContent).toContain('Trao lúc 10:00 10/11/2026');
    expect(c.textContent).toMatch(/Khách đổi bằng 30\.000 điểm/);
    expect(button(c, 'Trao quà')).toBeNull();
  });
  it('quà còn READY nhưng đã quá hạn: báo quá hạn, không có nút Trao quà', async () => {
    state.lookup = { type: 'GIFT', redemption: { ...GIFT, claimExpiresAt: '2020-01-01T00:00:00.000Z' } };
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    expect(c.textContent).toContain('Quà đã quá hạn nhận');
    expect(button(c, 'Trao quà')).toBeNull();
  });
  it('lỗi trao quà hiện nguyên văn và giữ thẻ quà', async () => {
    state.fulfil = () => {
      throw new Error('Quà đã được trao trước đó');
    };
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    click(button(c, 'Trao quà'));
    await flush(10);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Quà đã được trao trước đó');
    expect(c.textContent).toContain('Gói hạt giống Tubu');
  });
});

describe('/doi-rac/quay: ưu đãi và báo cáo tháng', () => {
  it('đại lý có thẻ ưu đãi và báo cáo; kho thì không có thẻ ưu đãi', async () => {
    state.points = [makeDeskPoint(), WAREHOUSE_DESK];
    state.report = { pointId: 'pt-1', month: '2026-10', confirmations: 12, pointsAwarded: 48_000, quotaUsed: 48_000, units: [{ itemId: 'item-carton', itemName: 'Thùng carton', unitLabel: 'thùng', qty: 30 }] };
    const c = await mount();
    expect(c.textContent).toContain('Ưu đãi riêng của cửa hàng');
    expect(c.textContent).toContain('Giảm 10% hoá đơn đầu');
    expect(c.textContent).toContain('12 lượt xác nhận');
    expect(c.textContent).toContain('Tubu đã cộng 48.000 điểm cho khách');
    expect(c.textContent).toContain('Thùng carton: 30 thùng');
    click(byText(c, '[role="tab"]', 'Kho Tubu TP.HCM'));
    await flush();
    expect(c.textContent).not.toContain('Ưu đãi riêng của cửa hàng');
  });
  it('báo cáo lỗi: có nút Thử lại', async () => {
    state.reportError = new Error('x');
    const c = await mount();
    expect(c.textContent).toContain('Chưa tải được báo cáo');
    state.reportError = null;
    click(button(c, 'Thử lại'));
    await flush(10);
    expect(c.textContent).toContain('Báo cáo tháng này');
  });
  it('chủ điểm sửa ưu đãi: gửi duyệt PUT perk, hiện đang chờ duyệt; nhân viên không có nút Chỉnh sửa', async () => {
    const c = await mount();
    click(button(c, 'Chỉnh sửa'));
    await flush();
    const sheet = dialog()!;
    const send = byText(sheet, 'button', 'Gửi duyệt') as HTMLButtonElement;
    typeInto(label(sheet, 'Nội dung ưu đãi'), '');
    expect(send.disabled).toBe(true);
    typeInto(label(sheet, 'Nội dung ưu đãi'), 'Tặng túi vải');
    click(send);
    await flush(10);
    expect(state.calls.find((x) => x.method === 'PUT')!.body).toEqual({ perkText: 'Tặng túi vải' });
    expect(c.textContent).toContain('Đã gửi, chờ Tubu duyệt');
    expect(dialog()).toBeNull();
  });
  it('chữ trả/thưởng tiền mặt: báo lỗi ngay, khoá nút Gửi duyệt, không gọi API', async () => {
    const c = await mount();
    click(button(c, 'Chỉnh sửa'));
    await flush();
    const sheet = dialog()!;
    typeInto(label(sheet, 'Nội dung ưu đãi'), 'Tặng 10k cho khách mang vỏ chai');
    expect(sheet.querySelector('[role=alert]')?.textContent).toContain('Zalo không cho phép');
    expect(sheet.querySelector('[role=alert]')?.textContent).toContain('Chữ "Tặng 10k" nói về');
    const send = byText(sheet, 'button', 'Gửi duyệt') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    click(send);
    await flush(10);
    expect(state.calls.find((x) => x.method === 'PUT')).toBeUndefined();
    typeInto(label(sheet, 'Nội dung ưu đãi'), 'Giảm 10k đơn từ 100k, tặng túi vải');
    expect(sheet.querySelector('[role=alert]')).toBeNull();
    expect((byText(sheet, 'button', 'Gửi duyệt') as HTMLButtonElement).disabled).toBe(false);
  });
  it('chủ hai điểm: gửi duyệt ở điểm A rồi đổi sang điểm B thì B không hiện "Đã gửi"', async () => {
    state.points = [makeDeskPoint(), makeDeskPoint({ id: 'pt-2', name: 'Đại lý B' })];
    const c = await mount();
    click(button(c, 'Chỉnh sửa'));
    await flush();
    typeInto(label(dialog()!, 'Nội dung ưu đãi'), 'Tặng túi vải');
    click(byText(dialog()!, 'button', 'Gửi duyệt'));
    await flush(10);
    expect(c.textContent).toContain('Đã gửi, chờ Tubu duyệt');
    click(byText(c, '[role="tab"]', 'Đại lý B'));
    await flush();
    expect(c.textContent).not.toContain('Đã gửi, chờ Tubu duyệt');
  });
  it('nhân viên đại lý không có nút Chỉnh sửa', async () => {
    state.points = [makeDeskPoint({ myRole: 'STAFF' })];
    const c = await mount();
    expect(button(c, 'Chỉnh sửa')).toBeNull();
  });
});

describe('/doi-rac/quay — diện mạo Mini App ở điện thoại', () => {
  it('thẻ Hạn mức không viền, đệm 12px, chữ cỡ body-md', async () => {
    const c = await mount();
    const card = c.querySelector<HTMLElement>('section[aria-label="Hạn mức"]')!;
    expect(card.className).toContain('max-md:border-transparent');
    expect(card.className).toContain('max-md:p-3');
    expect(card.querySelector('p:nth-of-type(2)')!.className).toContain('max-md:text-[length:var(--type-body-md-size)]');
  });
});

// Quầy làm MỘT việc một lúc (tra mã, xác nhận, từ chối, trao quà): hai cú chạm trong CÙNG một act (chưa có lần vẽ lại xen giữa)
// chỉ ra một lời gọi API; nút đang gửi không `disabled` thật (Chromium thả focus) mà báo aria-busy + aria-disabled; lỗi thì nhả khoá.
const twice = (el: Element | null) =>
  act(() => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
function deferred<T = unknown>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const pickReason = async (c: HTMLElement, reason = 'Ướt') => {
  click(button(c, 'Từ chối cả yêu cầu'));
  await flush();
  const sheet = dialog()!;
  click(sheet.querySelector(`input[type="radio"][aria-label="${reason}"]`));
  return byText(sheet, 'button', 'Từ chối yêu cầu') as HTMLButtonElement;
};

describe('/doi-rac/quay: khoá một việc một lúc (cùng một act)', () => {
  it('Tra mã: chạm đúp trong cùng một act chỉ một lần tra; nút không disabled, aria-busy + aria-disabled, focus không rời nút', async () => {
    const gate = deferred();
    state.lookupGate = gate.promise;
    const c = await mount();
    typeInto(label(c, CODE_LABEL), 'tr-8k2m9');
    const search = button(c, 'Tra mã')!;
    search.focus();
    await twice(search);
    await flush(4);
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
    expect(search.disabled).toBe(false);
    expect(search.getAttribute('aria-busy')).toBe('true');
    expect(search.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(search);
    gate.resolve(undefined);
    await flush(8);
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
    expect(search.hasAttribute('aria-busy')).toBe(false);
    expect(search.hasAttribute('aria-disabled')).toBe(false);
  });

  it('Xác nhận đã nhận: chạm đúp chỉ một POST; nút không disabled, aria-busy + aria-disabled, focus không rời nút', async () => {
    const gate = deferred();
    state.confirm = () => gate.promise;
    const c = await mount();
    await lookUp(c);
    const confirm = button(c, 'Xác nhận đã nhận')!;
    confirm.focus();
    await twice(confirm);
    await flush(4);
    expect(calls('/waste/desk/requests/req-1/confirm')).toHaveLength(1);
    expect(confirm.disabled).toBe(false);
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(button(c, 'Tra mã')!.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(confirm);
    gate.resolve(CONFIRMED);
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/confirm')).toHaveLength(1);
    expect(c.textContent).toContain('Yêu cầu TR-8K2M9 của Ng*** A đã xong');
  });

  it('xác nhận còn bay: từ chối và tra mã khác không gửi chồng; xong rồi tra mã lại được', async () => {
    const gate = deferred();
    state.confirm = () => gate.promise;
    const c = await mount();
    await lookUp(c);
    const send = await pickReason(c);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(4);
    expect(send.getAttribute('aria-busy')).toBe('true');
    expect(send.getAttribute('aria-disabled')).toBe('true');
    click(send);
    await flush(4);
    expect(calls('/waste/desk/requests/req-1/reject')).toHaveLength(0);
    typeInto(label(c, CODE_LABEL), 'tr-khac');
    click(button(c, 'Tra mã'));
    await flush(4);
    expect(calls('/waste/desk/lookup')).toHaveLength(1);
    gate.resolve(CONFIRMED);
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/confirm')).toHaveLength(1);
    typeInto(label(c, CODE_LABEL), 'tr-khac');
    click(button(c, 'Tra mã'));
    await flush(6);
    expect(calls('/waste/desk/lookup')).toHaveLength(2);
  });

  it('xác nhận còn bay: "Từ chối cả yêu cầu" báo aria-disabled và không mở sheet; xong thì mở được', async () => {
    const gate = deferred();
    state.confirm = () => gate.promise;
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Xác nhận đã nhận'));
    await flush(4);
    const reject = button(c, 'Từ chối cả yêu cầu')!;
    expect(reject.disabled).toBe(false);
    expect(reject.getAttribute('aria-disabled')).toBe('true');
    click(reject);
    await flush(4);
    expect(dialog()).toBeNull();
    gate.resolve(CONFIRMED);
    await flush(10);
    lookupReq({ id: 'req-2', code: 'TR-NEXT22' });
    await lookUp(c, 'tr-next22');
    const next = button(c, 'Từ chối cả yêu cầu')!;
    expect(next.hasAttribute('aria-disabled')).toBe(false);
    click(next);
    await flush(4);
    expect(dialog()).not.toBeNull();
  });

  it('xác nhận xong khi sheet Từ chối còn mở: tra yêu cầu kế tiếp thì sheet không tự bật', async () => {
    const gate = deferred();
    state.confirm = () => gate.promise;
    const c = await mount();
    await lookUp(c);
    click(button(c, 'Từ chối cả yêu cầu'));
    await flush(4);
    expect(dialog()).not.toBeNull();
    click(button(c, 'Xác nhận đã nhận'));
    await flush(4);
    gate.resolve(CONFIRMED);
    await flush(10);
    expect(dialog()).toBeNull();
    lookupReq({ id: 'req-2', code: 'TR-NEXT22' });
    await lookUp(c, 'tr-next22');
    expect(button(c, 'Xác nhận đã nhận')).not.toBeNull();
    expect(dialog()).toBeNull();
  });

  it('lỗi xác nhận: hiện lời lỗi, nhả khoá và gỡ aria-busy/aria-disabled để xác nhận lại', async () => {
    let n = 0;
    state.confirm = () => {
      if (++n === 1) throw Object.assign(new Error('Forbidden'), { status: 403 });
      return CONFIRMED;
    };
    const c = await mount();
    await lookUp(c);
    const confirm = button(c, 'Xác nhận đã nhận')!;
    click(confirm);
    await flush(8);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Tài khoản này không có quyền nhận hàng tại điểm');
    expect(confirm.hasAttribute('aria-busy')).toBe(false);
    expect(confirm.hasAttribute('aria-disabled')).toBe(false);
    click(confirm);
    await flush(10);
    expect(calls('/waste/desk/requests/req-1/confirm')).toHaveLength(2);
    expect(c.textContent).toContain('Yêu cầu TR-8K2M9 của Ng*** A đã xong');
  });

  it('Từ chối yêu cầu: chạm đúp chỉ một POST; nút trong sheet không disabled, aria-busy + aria-disabled; lỗi thì nhả khoá', async () => {
    const gate = deferred();
    state.reject = () => gate.promise;
    const c = await mount();
    await lookUp(c);
    const send = await pickReason(c);
    send.focus();
    await twice(send);
    await flush(4);
    expect(calls('/waste/desk/requests/req-1/reject')).toHaveLength(1);
    expect(send.disabled).toBe(false);
    expect(send.getAttribute('aria-busy')).toBe('true');
    expect(send.getAttribute('aria-disabled')).toBe('true');
    expect(send.className).toContain('aria-disabled:opacity-50');
    expect(button(c, 'Tra mã')!.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(send);
    gate.reject(new Error('Yêu cầu đã đóng'));
    await flush(8);
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain('Yêu cầu đã đóng');
    expect(send.hasAttribute('aria-busy')).toBe(false);
    expect(send.hasAttribute('aria-disabled')).toBe(false);
    state.reject = () => ({ requestId: 'req-1', code: 'TR-8K2M9', status: 'REJECTED' });
    click(send);
    await flush(8);
    expect(calls('/waste/desk/requests/req-1/reject')).toHaveLength(2);
    expect(dialog()).toBeNull();
  });

  it('Trao quà: chạm đúp trong cùng một act chỉ một POST, nút giữ focus', async () => {
    const gate = deferred();
    state.fulfil = () => gate.promise;
    state.points = [{ ...WAREHOUSE_DESK }];
    state.lookup = { type: 'GIFT', redemption: GIFT };
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    const give = button(c, 'Trao quà')!;
    give.focus();
    await twice(give);
    await flush(4);
    expect(calls('/waste/desk/gifts/fulfil')).toHaveLength(1);
    expect(give.disabled).toBe(false);
    expect(give.getAttribute('aria-disabled')).toBe('true');
    expect(button(c, 'Tra mã')!.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(give);
    gate.resolve({ ...GIFT, status: 'FULFILLED' });
    await flush(8);
    expect(calls('/waste/desk/gifts/fulfil')).toHaveLength(1);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã trao Gói hạt giống Tubu');
  });

  it('Trao quà lỗi: nhả khoá, gỡ aria-busy/aria-disabled, bấm lại gửi lần hai', async () => {
    let n = 0;
    state.fulfil = () => {
      n += 1;
      if (n === 1) throw new Error('Mạng chập chờn');
      return { ...GIFT, status: 'FULFILLED' };
    };
    state.points = [{ ...WAREHOUSE_DESK }];
    state.lookup = { type: 'GIFT', redemption: GIFT };
    const c = await mount();
    await lookUp(c, 'QG-8K2M9P4T');
    click(button(c, 'Trao quà'));
    await flush(10);
    expect(calls('/waste/desk/gifts/fulfil')).toHaveLength(1);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Mạng chập chờn');
    const again = button(c, 'Trao quà')!;
    expect(again.hasAttribute('aria-busy')).toBe(false);
    expect(again.hasAttribute('aria-disabled')).toBe(false);
    click(again);
    await flush(10);
    expect(calls('/waste/desk/gifts/fulfil')).toHaveLength(2);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã trao Gói hạt giống Tubu');
  });

  it('số đều: khung chính của quầy dùng tabular-nums', async () => {
    const c = await mount();
    expect(c.querySelector('main')?.className).toContain('tabular-nums');
  });
});

const pressEscape = () =>
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

describe('/doi-rac/quay: sheet Từ chối không đóng được khi đang gửi', () => {
  it('Esc, bấm nền và nút Đóng đều không đóng sheet; lỗi hiện ngay trong sheet còn mở; hết bận thì đóng được', async () => {
    const gate = deferred();
    state.reject = () => gate.promise;
    const c = await mount();
    await lookUp(c);
    const send = await pickReason(c);
    expect(dialog()!.querySelector('[aria-label="Đóng"]')).not.toBeNull();
    click(send);
    await flush(4);
    expect(calls('/waste/desk/requests/req-1/reject')).toHaveLength(1);
    expect(dialog()!.querySelector('[aria-label="Đóng"]')).toBeNull();
    pressEscape();
    click(document.querySelector('[data-sheet-backdrop]'));
    await flush(2);
    expect(dialog()).not.toBeNull();

    await act(async () => gate.reject(Object.assign(new Error('Forbidden'), { status: 403 })));
    await flush(6);
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain('Tài khoản này không có quyền nhận hàng tại điểm');
    expect(dialog()!.querySelector('[aria-label="Đóng"]')).not.toBeNull();
    pressEscape();
    await flush(2);
    expect(dialog()).toBeNull();
  });
});

describe('/doi-rac/quay: báo cáo tháng theo điểm không bị lẫn khi đổi tab nhanh', () => {
  const reportOf = (pointId: string, confirmations: number) => ({ pointId, month: '2026-10', confirmations, pointsAwarded: 0, quotaUsed: 0, units: [] });
  beforeEach(() => {
    state.points = [makeDeskPoint(), makeDeskPoint({ id: 'pt-2', name: 'Đại lý B' })];
  });

  it('báo cáo của điểm A về chậm sau khi đã sang điểm B: màn vẫn là số của B, quay lại A thì ra số của A', async () => {
    const slowA = deferred();
    state.reportGate['pt-1'] = slowA.promise;
    state.reportBy = { 'pt-1': reportOf('pt-1', 99), 'pt-2': reportOf('pt-2', 3) };
    const c = await mount();
    click(byText(c, '[role="tab"]', 'Đại lý B'));
    await flush(6);
    expect(c.textContent).toContain('3 lượt xác nhận');
    slowA.resolve(undefined);
    await flush(8);
    expect(c.textContent).toContain('3 lượt xác nhận');
    expect(c.textContent).not.toContain('99 lượt xác nhận');
    click(byText(c, '[role="tab"]', 'Đại lý Cô Ba'));
    await flush(6);
    expect(c.textContent).toContain('99 lượt xác nhận');
    expect(c.textContent).not.toContain('3 lượt xác nhận');
  });

  it('sang điểm B khi báo cáo của B chưa về: không giữ số của A trên màn', async () => {
    const slowB = deferred();
    state.reportGate['pt-2'] = slowB.promise;
    state.reportBy = { 'pt-1': reportOf('pt-1', 99), 'pt-2': reportOf('pt-2', 3) };
    const c = await mount();
    expect(c.textContent).toContain('99 lượt xác nhận');
    click(byText(c, '[role="tab"]', 'Đại lý B'));
    await flush(6);
    expect(c.textContent).not.toContain('99 lượt xác nhận');
    expect(c.querySelector('section[aria-label="Báo cáo tháng này"]')).toBeNull();
    slowB.resolve(undefined);
    await flush(8);
    expect(c.textContent).toContain('3 lượt xác nhận');
  });
});

describe('/doi-rac/quay: gửi duyệt ưu đãi xong, danh sách điểm chưa làm mới', () => {
  it('đổi sang điểm B rồi quay lại A trong lúc làm mới: "Chỉnh sửa" của A còn báo bận, xong thì nạp đúng chữ vừa gửi', async () => {
    const A = makeDeskPoint();
    state.points = [A, makeDeskPoint({ id: 'pt-2', name: 'Đại lý B' })];
    const c = await mount();
    click(button(c, 'Chỉnh sửa'));
    await flush();
    typeInto(label(dialog()!, 'Nội dung ưu đãi'), 'Tặng túi vải');
    const refresh = deferred();
    state.pointsGate = refresh.promise;
    click(byText(dialog()!, 'button', 'Gửi duyệt'));
    await flush(10);
    expect(dialog()).toBeNull();
    click(byText(c, '[role="tab"]', 'Đại lý B'));
    await flush(4);
    click(byText(c, '[role="tab"]', 'Đại lý Cô Ba'));
    await flush(4);
    const edit = button(c, 'Chỉnh sửa')!;
    expect(edit.getAttribute('aria-disabled')).toBe('true');
    click(edit);
    await flush(3);
    expect(dialog()).toBeNull();

    state.points = [makeDeskPoint({ perkPendingText: 'Tặng túi vải' }), makeDeskPoint({ id: 'pt-2', name: 'Đại lý B' })];
    refresh.resolve(undefined);
    await flush(10);
    expect(button(c, 'Chỉnh sửa')!.hasAttribute('aria-disabled')).toBe(false);
    click(button(c, 'Chỉnh sửa'));
    await flush(3);
    expect((label(dialog()!, 'Nội dung ưu đãi') as HTMLInputElement).value).toBe('Tặng túi vải');
  });
});

describe('/doi-rac/quay: cộng theo số thực nhận (W424, máy chủ gửi receivedCredit)', () => {
  const credit = {
    addable: [{ itemId: 'item-bottle', itemName: 'Chai nhựa', unitLabel: 'chai', unitsPerPoint: 1, pointsPerGroup: 500, hazardous: false }],
  };
  const ADD = 'Khách mang thêm món khác';
  const qty = (c: ParentNode, name: string) => lineOf(c, name).querySelector<HTMLInputElement>('input[aria-label^="Số lượng"]');
  const addSelect = (c: ParentNode) => c.querySelector<HTMLSelectElement>(`select[aria-label="${ADD}"]`);

  it('không có receivedCredit: như cũ, không nhập quá số khai, không có chỗ thêm món', async () => {
    const c = await mount();
    await lookUp(c);
    expect(addSelect(c)).toBeNull();
    expect(qty(c, 'Thùng carton')).toBeNull();
    expect(c.textContent).toContain('Tối đa 5');
  });

  it('có receivedCredit: nhập quá số khai, điểm tạm tính cộng đủ, không câu về trần tháng', async () => {
    lookupReq({ receivedCredit: credit });
    const c = await mount();
    await lookUp(c);
    expect(c.textContent).not.toContain('Tối đa 5');
    expect(c.textContent).toContain('Nhận nhiều hơn số khai vẫn cộng theo số thực nhận.');
    expect(c.textContent).toContain('Điểm Tubu sẽ cộng cho khách: 6.000 điểm');
    typeInto(qty(c, 'Thùng carton'), '20');
    await flush();
    expect(c.textContent).toContain('Điểm Tubu sẽ cộng cho khách: 21.000 điểm');
    expect(c.textContent).not.toContain('trong tháng này');
  });

  it('thêm món khách không khai: gửi dòng khai 0; món thêm để 0 thì không gửi', async () => {
    lookupReq({ receivedCredit: credit });
    const c = await mount();
    await lookUp(c);
    selectValue(addSelect(c), 'item-bottle');
    await flush();
    expect(addSelect(c)).toBeNull();
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect((calls('/waste/desk/requests/req-1/confirm')[0]!.body as { lines: unknown[] }).lines).toHaveLength(2);

    lookupReq({ receivedCredit: credit });
    state.calls = [];
    click(button(c, 'Nhận yêu cầu khác'));
    await flush();
    await lookUp(c);
    selectValue(addSelect(c), 'item-bottle');
    await flush();
    typeInto(qty(c, 'Chai nhựa'), '4');
    await flush();
    click(button(c, 'Xác nhận đã nhận'));
    await flush(10);
    expect((calls('/waste/desk/requests/req-1/confirm')[0]!.body as { lines: unknown[] }).lines).toEqual([
      { itemId: 'item-carton', declaredQty: 5, receivedQty: 5 },
      { itemId: 'item-milk', declaredQty: 5, receivedQty: 5 },
      { itemId: 'item-bottle', declaredQty: 0, receivedQty: 4 },
    ]);
  });
});
