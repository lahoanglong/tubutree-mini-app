// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WastePreviewDTO, WastePreviewRequest } from '@tubutree/shared-types';
import { byText, click, flush, render, selectValue, type Rendered } from '@/test-utils/dom';
import { headingProblems, unnamedControls } from '@/test-utils/a11y';
import { makeRewardCatalog } from '@/components/loyalty/reward-fixtures';
import { EMPTY_DRAFT, loadDraft, loadPointsNav, markResume, markSubmitted, peekResume, saveDraft, saveReturn, takeSubmitted, type WasteWizardDraft } from '@/lib/recycle-wizard';
import { ApiError } from '@/lib/client-api';
import { makeRequestDetail, makeWasteMe, makeWastePoint } from './recycle-fixtures';
import { METHOD_LABELS } from './recycle-labels';

// Chép ý recycle-new.spec.tsx (Mini App, §4.2, §4.3, §15.2, §16.1): chọn món, ước tính debounce, chọn cách giao, cam kết,
// tạo yêu cầu với Idempotency-Key. Khác Mini App: nháp nằm trong sessionStorage, không có "Nhanh nhất" vì web không xin
// vị trí, khách chưa đủ điều kiện thấy MiniAppOnlyNotice (Q2).

const state = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  search: '',
  push: vi.fn(),
  replace: vi.fn(),
  me: null as unknown,
  points: [] as unknown[],
  rewards: null as unknown,
  preview: null as unknown as (b: unknown) => unknown,
  provinces: [] as unknown[],
  failProvinces: false,
  rules: { text: 'Thể lệ' } as { text: string; version?: string },
  rulesGate: null as Promise<void> | null,
  create: null as unknown as (b: unknown, key: string) => unknown,
  calls: [] as { path: string; body?: unknown; headers?: Record<string, string> }[],
  keySeq: 0,
  config: { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } } as Record<string, unknown>,
  packaging: { suggestion: null } as unknown,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: state.push, replace: state.replace }),
  useSearchParams: () => new URLSearchParams(state.search),
  usePathname: () => '/doi-rac/tao',
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => state.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ retrySession: vi.fn() }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => state.config }));
vi.mock('@/lib/idempotency-key', () => ({ newIdempotencyKey: () => `key-${++state.keySeq}` }));
vi.mock('./recycle-labels', async (orig) => ({ ...(await orig<object>()), PREVIEW_DEBOUNCE_MS: 0 }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string, opts?: { query?: Record<string, string> }) => {
      state.calls.push({ path, ...(path === '/waste/return-packaging' ? { body: opts?.query } : {}) });
      if (path === '/waste/me') return state.me;
      if (path === '/waste/return-packaging') return state.packaging;
      if (path.startsWith('/waste/points')) return state.points;
      if (path === '/me/loyalty/rewards') return state.rewards;
      if (path === '/waste/rules') {
        if (state.rulesGate) await state.rulesGate;
        return state.rules;
      }
      if (path === '/geo/provinces') {
        if (state.failProvinces) throw new Error('offline');
        return state.provinces;
      }
      if (path === '/me/addresses') return [{ id: 'addr-1', phone: '0912345678', isDefault: true }];
      throw new Error(`chưa mock ${path}`);
    },
    patch: async (path: string, body: { phone: string }) => {
      state.calls.push({ path, body });
      state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true } });
      return { id: 'u1', phone: body.phone };
    },
    post: async (path: string, body: unknown, opts?: { headers?: Record<string, string> }) => {
      state.calls.push({ path, body, headers: opts?.headers });
      if (path === '/waste/preview') return state.preview(body);
      if (path === '/waste/requests') return state.create(body, opts?.headers?.['Idempotency-Key'] ?? '');
      throw new Error(`chưa mock ${path}`);
    },
  },
}));

import { RecycleNew } from './recycle-new';

const preview = (over: Partial<WastePreviewDTO> = {}): WastePreviewDTO => ({
  estimatedPoints: 6000,
  estimatedDrops: 0,
  estimatedGrams: null,
  pointsValueVnd: 6000,
  blocks: [],
  feeEstimate: null,
  itemCaps: [],
  pointsMonthRemaining: 190_000,
  ...over,
});
const FEE = { zoneName: 'Miền Bắc', provinceCode: '01', provinceName: 'Hà Nội', low: 30000, high: 45000 };
const DRAFT: WasteWizardDraft = { ...EMPTY_DRAFT, lines: { 'item-carton': 5, 'item-milk': 5 } };
const PICKED: WasteWizardDraft = { ...DRAFT, method: 'DROP_OFF', pointId: 'pt-1', pickedPoint: makeWastePoint() };
const atStep2 = (draft: WasteWizardDraft = DRAFT) => {
  state.search = 'step=method';
  saveDraft(draft);
  markResume();
};
const toLineInputsOf = (d: WasteWizardDraft | null) => Object.entries(d?.lines ?? {}).filter(([, q]) => q > 0);
const CONSENT = 'Tôi đồng ý với Thể lệ Đổi rác và để Tubu Tree xử lý yêu cầu này';

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<RecycleNew />);
  mounted.push(r);
  await flush(10);
  return r.container;
};
const bar = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="sticky-bar"]')!;
const barButton = (c: HTMLElement, name: string) => byText(bar(c), 'button', name) as HTMLButtonElement;
const card = (c: HTMLElement, name: string) => byText(c, '[data-item]', name)!;
const qtyOf = (c: HTMLElement, item: string) => card(c, item).querySelector<HTMLInputElement>('input[aria-label^="Số lượng"]')?.value;
const stepper = (c: HTMLElement, item: string, label: 'Tăng số lượng' | 'Giảm số lượng') =>
  card(c, item).querySelector<HTMLElement>(`button[aria-label^="${label}"]`)!;
const methods = (c: HTMLElement) => Array.from(c.querySelectorAll('[role="radio"]')).map((r) => r.getAttribute('data-method'));
const method = (c: HTMLElement, m: string) => c.querySelector<HTMLElement>(`[data-method="${m}"]`)!;
const check = (c: HTMLElement, text: string) => byText(c, 'label', text)!.querySelector<HTMLInputElement>('input')!;
const previewCalls = () => state.calls.filter((x) => x.path === '/waste/preview').map((x) => x.body as WastePreviewRequest);
const createCalls = () => state.calls.filter((x) => x.path === '/waste/requests');

beforeEach(() => {
  window.sessionStorage.clear();
  state.phase = 'authenticated';
  state.search = '';
  state.push = vi.fn();
  state.replace = vi.fn();
  state.calls = [];
  state.failProvinces = false;
  state.rules = { text: 'Thể lệ' };
  state.rulesGate = null;
  state.keySeq = 0;
  state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
  state.packaging = { suggestion: null };
  state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true } });
  state.points = [makeWastePoint()];
  state.rewards = makeRewardCatalog({ redeemablePoints: 14_000 });
  state.provinces = [
    { code: '01', name: 'Hà Nội' },
    { code: '79', name: 'TP.HCM' },
  ];
  state.preview = (b) => {
    const req = b as WastePreviewRequest;
    return preview(
      req.method === 'MAIL_IN'
        ? { feeEstimate: { ...FEE, provinceCode: '79', provinceName: 'TP.HCM', low: 20000, high: 25000 }, estimatedPoints: 30_000, pointsValueVnd: 30000 }
        : {},
    );
  };
  state.create = () => makeRequestDetail({ id: 'req-9' });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('bước 1: chọn món (§4.2)', () => {
  it('thẻ món và tiêu đề: một h1, mọi điều khiển có tên, "Tiếp tục" khoá khi chưa chọn món', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Bước 1/2: Chọn món');
    expect(card(c, 'Thùng carton').textContent).toContain('1 thùng = 1.000 điểm');
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(barButton(c, 'Tiếp tục').disabled).toBe(true);
    expect(c.querySelector('a[aria-label="Đổi rác lấy quà"]')?.getAttribute('href')).toBe('/doi-rac');
  });
  it('điểm ước tính từ /waste/preview, quy ra tiền, câu so với quà kế tiếp; nhiều lần bấm nhanh chỉ một lời gọi', async () => {
    const c = await mount();
    const plus = stepper(c, 'Thùng carton', 'Tăng số lượng');
    click(plus);
    click(plus);
    click(plus);
    await flush(10);
    expect(previewCalls()).toEqual([{ lines: [{ itemId: 'item-carton', declaredQty: 3 }] }]);
    expect(bar(c).textContent).toContain('Điểm tạm tính 6.000 điểm');
    expect(bar(c).textContent).toContain('Chỉ cộng khi kho Tubu xác nhận');
    expect(bar(c).textContent).toContain('Dùng như 6.000đ khi mua sắm');
    // redeemablePoints 14.000 + 6.000 ước tính = 20.000: Miễn phí vận chuyển đã đủ, quà kế tiếp là Gói hạt giống Tubu (25.000)
    expect(bar(c).textContent).toContain('Còn 5.000 điểm tới Gói hạt giống Tubu');
  });
  it('trần tháng chạm ở bước 1: lời khoá thay cho ước tính, "Tiếp tục" khoá; trong trần thì mở lại', async () => {
    state.preview = (b) => {
      const qty = (b as WastePreviewRequest).lines[0]?.declaredQty;
      if (qty === 3) return preview({ estimatedPoints: 70_000, pointsValueVnd: 70_000, blocks: [{ code: 'POINTS_MONTH_CAP', pointsRemaining: 60_000 }] });
      if (qty === 2) {
        return preview({ blocks: [{ code: 'ITEM_MONTH_CAP', itemId: 'item-carton' }], itemCaps: [{ itemId: 'item-carton', monthRemainingQty: 1, dayRemainingQty: null }] });
      }
      return preview();
    };
    const c = await mount();
    const plus = stepper(c, 'Thùng carton', 'Tăng số lượng');
    click(plus);
    await flush(10);
    expect(bar(c).textContent).toContain('Điểm tạm tính 6.000 điểm');
    expect(barButton(c, 'Tiếp tục').disabled).toBe(false);
    click(plus);
    await flush(10);
    expect(bar(c).textContent).toContain('Tháng này Thùng carton còn 1 thùng');
    expect(bar(c).textContent).not.toContain('Điểm tạm tính');
    expect(barButton(c, 'Tiếp tục').disabled).toBe(true);
    click(plus);
    await flush(10);
    expect(bar(c).textContent).toContain('Tháng này bạn còn 60.000 điểm trong trần tháng');
    expect(bar(c).textContent).not.toContain('Dùng như');
    expect(barButton(c, 'Tiếp tục').disabled).toBe(true);
    click(stepper(c, 'Thùng carton', 'Giảm số lượng'));
    click(stepper(c, 'Thùng carton', 'Giảm số lượng'));
    await flush(10);
    expect(barButton(c, 'Tiếp tục').disabled).toBe(false);
  });
  it('"Tiếp tục" khoá cả lúc ước tính cũ chưa kịp thay (đang tải), mở lại khi ước tính mới không khoá', async () => {
    let release: (v: WastePreviewDTO) => void = () => undefined;
    state.preview = (b) =>
      (b as WastePreviewRequest).lines[0]?.declaredQty === 2 ? new Promise<WastePreviewDTO>((res) => (release = res)) : preview();
    const c = await mount();
    const plus = stepper(c, 'Thùng carton', 'Tăng số lượng');
    click(plus);
    await flush(10);
    expect(barButton(c, 'Tiếp tục').disabled).toBe(false);
    click(plus);
    expect(barButton(c, 'Tiếp tục').disabled).toBe(true);
    await flush(10);
    expect(barButton(c, 'Tiếp tục').disabled).toBe(true);
    release(preview({ blocks: [{ code: 'ITEM_MONTH_CAP', itemId: 'item-carton' }], itemCaps: [{ itemId: 'item-carton', monthRemainingQty: 1, dayRemainingQty: null }] }));
    await flush(10);
    expect(bar(c).textContent).toContain('Tháng này Thùng carton còn 1 thùng');
    expect(barButton(c, 'Tiếp tục').disabled).toBe(true);
    click(stepper(c, 'Thùng carton', 'Giảm số lượng'));
    await flush(10);
    expect(barButton(c, 'Tiếp tục').disabled).toBe(false);
  });
  it('ước tính lỗi thì "Tiếp tục" vẫn mở', async () => {
    state.preview = () => {
      throw new Error('Mất kết nối');
    };
    const c = await mount();
    click(stepper(c, 'Thùng carton', 'Tăng số lượng'));
    await flush(10);
    expect(barButton(c, 'Tiếp tục').disabled).toBe(false);
  });
  it('"Tiếp tục" lưu nháp vào sessionStorage rồi đẩy ?step=method', async () => {
    const c = await mount();
    click(stepper(c, 'Thùng carton', 'Tăng số lượng'));
    await flush(10);
    click(barButton(c, 'Tiếp tục'));
    expect(loadDraft()).toEqual({ ...EMPTY_DRAFT, lines: { 'item-carton': 1 } });
    expect(state.push).toHaveBeenCalledWith('/doi-rac/tao?step=method');
  });
  it('W180: mở với ?method=PICKUP (thẻ ở chi tiết đơn đã giao) → nháp mang sẵn PICKUP sang bước 2', async () => {
    state.search = 'method=PICKUP';
    const c = await mount();
    click(stepper(c, 'Thùng carton', 'Tăng số lượng'));
    await flush(10);
    click(barButton(c, 'Tiếp tục'));
    expect(loadDraft()).toEqual({ ...EMPTY_DRAFT, method: 'PICKUP', lines: { 'item-carton': 1 } });
    expect(state.push).toHaveBeenCalledWith('/doi-rac/tao?step=method');
  });
  it('?from=<mã đơn> (thẻ bao bì ở chi tiết đơn): điền sẵn bao bì của đơn, kẹp theo trần còn lại, bỏ món không có trên màn', async () => {
    state.config = { ...state.config, returnPackagingNudgeEnabled: true };
    state.search = 'method=PICKUP&from=TT100';
    const base = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true } });
    state.me = { ...base, items: base.items.map((i) => (i.id === 'item-carton' ? { ...i, monthRemainingQty: 3 } : i)) };
    state.packaging = {
      suggestion: {
        orderCodes: ['TT100'],
        lines: [
          { itemId: 'item-carton', code: 'CARTON', name: 'Thùng carton', unitLabel: 'thùng', qty: 5, unitsPerPoint: 1, pointsPerGroup: 1000 },
          { itemId: 'item-gone', code: 'TUBU_BOTTLE', name: 'Vỏ chai', unitLabel: 'vỏ', qty: 2, unitsPerPoint: 1, pointsPerGroup: 1000 },
        ],
        estimatedPoints: 7000,
        minPoints: 3000,
      },
    };
    const c = await mount();
    expect(state.calls).toContainEqual({ path: '/waste/return-packaging', body: { orderCode: 'TT100' } });
    expect(qtyOf(c, 'Thùng carton')).toBe('3');
    click(barButton(c, 'Tiếp tục'));
    expect(loadDraft()).toEqual({ ...EMPTY_DRAFT, method: 'PICKUP', lines: { 'item-carton': 3 } });
  });
  it('?from= mà nháp đã có món (quay lại từ bước 2): giữ nguyên lựa chọn của khách', async () => {
    state.config = { ...state.config, returnPackagingNudgeEnabled: true };
    state.search = 'method=PICKUP&from=TT100';
    saveDraft({ ...EMPTY_DRAFT, method: 'PICKUP', lines: { 'item-milk': 4 } });
    markResume();
    state.packaging = {
      suggestion: {
        orderCodes: ['TT100'],
        lines: [{ itemId: 'item-carton', code: 'CARTON', name: 'Thùng carton', unitLabel: 'thùng', qty: 2, unitsPerPoint: 1, pointsPerGroup: 1000 }],
        estimatedPoints: 2000,
        minPoints: 3000,
      },
    };
    const c = await mount();
    click(barButton(c, 'Tiếp tục'));
    expect(loadDraft()?.lines).toEqual({ 'item-milk': 4 });
  });
  it('?from= khi cờ tắt: không gọi API bao bì', async () => {
    state.search = 'method=PICKUP&from=TT100';
    await mount();
    expect(state.calls.some((x) => x.path === '/waste/return-packaging')).toBe(false);
  });
  it('W180: ?method= khác PICKUP (kể cả cách giao hợp lệ khác) bị bỏ, nháp vẫn chưa chọn cách giao', async () => {
    state.search = 'method=MAIL_IN';
    const c = await mount();
    click(stepper(c, 'Thùng carton', 'Tăng số lượng'));
    await flush(10);
    click(barButton(c, 'Tiếp tục'));
    expect(loadDraft()).toEqual({ ...EMPTY_DRAFT, lines: { 'item-carton': 1 } });
  });
  it('quay lại bước 1 từ bước 2 (đã bấm Tiếp tục) giữ nguyên số lượng đã chọn', async () => {
    saveDraft({ ...EMPTY_DRAFT, lines: { 'item-carton': 7 } });
    markResume();
    const c = await mount();
    expect(qtyOf(c, 'Thùng carton')).toBe('7');
    expect(state.replace).not.toHaveBeenCalled();
  });
  it('vào mới bước 1 (không từ trong wizard) → nháp rỗng, nháp cũ bị xoá', async () => {
    saveDraft({ ...EMPTY_DRAFT, lines: { 'item-carton': 7, 'item-gone': 3 } });
    const c = await mount();
    expect(qtyOf(c, 'Thùng carton')).not.toBe('7');
    expect(toLineInputsOf(loadDraft())).toEqual([]);
  });
  it('nháp còn món đã ẩn hoặc sắp ra mắt: bỏ khỏi nháp và khỏi body ước tính', async () => {
    saveDraft({ ...EMPTY_DRAFT, lines: { 'item-carton': 3, 'item-battery': 2 } });
    markResume();
    const c = await mount();
    await flush(10);
    expect(qtyOf(c, 'Thùng carton')).toBe('3');
    expect(toLineInputsOf(loadDraft())).toEqual([['item-carton', 3]]);
    expect(previewCalls().every((b) => b.lines.every((l) => l.itemId !== 'item-battery'))).toBe(true);
    expect(previewCalls().length).toBeGreaterThan(0);
  });
  it('rời wizard ở bước 2 rồi vào mới bước 1 → nháp rỗng (cờ nạp lại không sống sót sau khi rời)', async () => {
    const first = render(<RecycleNew />);
    await flush(10);
    click(stepper(first.container, 'Thùng carton', 'Tăng số lượng'));
    await flush(10);
    click(barButton(first.container, 'Tiếp tục'));
    expect(peekResume()).toBe(true);
    first.unmount();
    expect(peekResume()).toBe(false);
    const c = await mount();
    expect(card(c, 'Thùng carton').textContent).toMatch(/0$/);
    expect(barButton(c, 'Tiếp tục').disabled).toBe(true);
    expect(toLineInputsOf(loadDraft())).toEqual([]);
  });
  it('sang trang chọn điểm không coi là rời wizard: cờ nạp lại còn nguyên', async () => {
    atStep2();
    const r = render(<RecycleNew />);
    await flush(10);
    click(method(r.container, 'DROP_OFF'));
    click(byText(r.container, 'button', 'Chọn điểm nhận'));
    r.unmount();
    expect(peekResume()).toBe(true);
  });
  it('chương trình tắt hoặc tài khoản bị khoá → về /doi-rac', async () => {
    state.me = makeWasteMe({ blocked: true });
    await mount();
    expect(state.replace).toHaveBeenCalledWith('/doi-rac');
  });
  it('chưa đủ điều kiện (thiếu SĐT): hiện thẻ xác nhận SĐT ngay trên Web, bấm 1 chạm mở thẳng Bước 1 chọn món', async () => {
    state.me = makeWasteMe({ eligibility: 'NEED_PHONE', balance: null, monthUsage: null });
    const c = await mount();
    expect(c.querySelector('[data-testid="web-recycle-phone-card"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
    expect(c.querySelector('[data-item]')).toBeNull();
    expect(c.querySelector('[data-testid="sticky-bar"]')).toBeNull();
    expect(state.replace).not.toHaveBeenCalled();
    click(byText(c, 'button', 'Xác nhận SĐT & Đổi rác ngay'));
    await flush(10);
    expect(c.querySelector('[data-item]')).not.toBeNull();
  });
  it('khách chưa đăng nhập về trang Đổi rác (có giới thiệu và nút đăng nhập), không gọi API', async () => {
    state.phase = 'guest';
    await mount();
    expect(state.replace).toHaveBeenCalledWith('/doi-rac');
    expect(state.calls).toEqual([]);
  });
  it('quay lại bước 1 sau khi đã gửi yêu cầu thì về trang Đổi rác thay vì form trống; cờ chỉ dùng một lần', async () => {
    markSubmitted();
    await mount();
    expect(state.replace).toHaveBeenCalledWith('/doi-rac');
    state.replace = vi.fn();
    await mount();
    expect(state.replace).not.toHaveBeenCalledWith('/doi-rac');
  });
  it('phiên không khả dụng và lỗi tải /waste/me có trạng thái riêng', async () => {
    state.phase = 'unavailable';
    const c = await mount();
    expect(c.textContent).toContain('Không kết nối được với Tubu Tree');
  });
});

describe('bước 2: chọn cách giao (§4.3)', () => {
  it('?step=method mà không có nháp → về bước 1', async () => {
    state.search = 'step=method';
    await mount();
    expect(state.replace).toHaveBeenCalledWith('/doi-rac/tao');
  });
  it('W179-B: đã có đủ 2 yêu cầu mở → chặn sớm bằng 1 thông báo và 1 nút "Xem yêu cầu đang mở" dẫn tới /doi-rac/yeu-cau', async () => {
    state.me = makeWasteMe({
      thresholds: { mailinMinPoints: 15_000, pickupMinPoints: 10_000, maxOpenRequests: 2 },
      openRequests: [
        { id: 'r1', code: 'TR-1', method: 'DROP_OFF', status: 'OPEN', pointName: 'Kho', estimatedPoints: 3000, pointsAwarded: null, orderCode: null, closeReason: null, expiresAt: null, createdAt: '2026-10-20T00:00:00Z', lines: [] },
        { id: 'r2', code: 'TR-2', method: 'MAIL_IN', status: 'IN_TRANSIT', pointName: 'Kho', estimatedPoints: 4000, pointsAwarded: null, orderCode: null, closeReason: null, expiresAt: null, createdAt: '2026-10-21T00:00:00Z', lines: [] },
      ],
    });
    const c = await mount();
    expect(c.querySelector('[data-testid="waste-max-open-notice"]')?.textContent).toBe(
      'Bạn đang có 2 yêu cầu đổi rác chưa xong. Xong hoặc huỷ bớt rồi tạo mới nhé.',
    );
    const link = c.querySelector<HTMLAnchorElement>('a[href="/doi-rac/yeu-cau"]');
    expect(link?.textContent).toBe('Xem yêu cầu đang mở');
  });
  it('không còn cách giao nào đang mở → câu giải thích thay cho nhóm chọn, "Tạo yêu cầu" khoá', async () => {
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: false, mailin: false, pickup: false } };
    atStep2();
    const c = await mount();
    expect(c.textContent).toContain('Hiện chưa có cách giao nào đang mở, bạn quay lại sau nhé.');
    expect(c.querySelector('[role="radiogroup"]')).toBeNull();
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(true);
  });
  it('một preview cho mỗi cách đang bật, đúng thứ tự Mang tới, Thu kèm, Gửi về kho', async () => {
    atStep2();
    const c = await mount();
    expect(methods(c)).toEqual(['DROP_OFF', 'PICKUP', 'MAIL_IN', 'HOME_PICKUP']);
    expect(previewCalls().map((b) => b.method).sort()).toEqual(['DROP_OFF', 'MAIL_IN', 'PICKUP']);
  });
  it('tỉnh của khách không có điểm nhận → Gửi về kho và Thu kèm lên đầu', async () => {
    state.points = [makeWastePoint({ provinceCode: '01' })];
    atStep2();
    const c = await mount();
    expect(methods(c)).toEqual(['MAIL_IN', 'PICKUP', 'DROP_OFF', 'HOME_PICKUP']);
  });
  it('Gửi về kho: khoảng phí theo bảng niêm yết, gói tối thiểu, giới hạn kiện (một lần cho mỗi cách)', async () => {
    atStep2();
    const c = await mount();
    const mail = method(c, 'MAIL_IN');
    expect(mail.textContent).toContain('Phí ship ước tính từ TP.HCM: 20.000đ – 25.000đ, ước tính theo bảng giá niêm yết');
    expect(mail.textContent).toContain('Gói tối thiểu 15.000 điểm');
    expect(mail.parentElement?.textContent).toContain('Mỗi kiện tối đa 10 kg, cạnh dài tối đa 60 cm. Hàng gửi về kho không hoàn lại. Kiện còn cước phải trả khi nhận bị kho từ chối ngay ở cửa.');
    expect(c.textContent?.match(/Kiện còn cước phải trả khi nhận/g)).toHaveLength(1);
  });
  describe('thẻ Thu kèm đơn: dòng cân (W376, cờ waste.collect_guide_enabled)', () => {
    const pickupLine = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="waste-pickup-limit"]')?.textContent;

    it('cờ tắt: chữ cũ (giới hạn kiện bưu kiện 10 kg, cạnh dài 60 cm)', async () => {
      state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true }, laneLimits: { pickup: { minWeightKg: 0.5, maxWeightKg: 7 } } });
      atStep2();
      const c = await mount();
      expect(pickupLine(c)).toBe('Mỗi kiện tối đa 10 kg, cạnh dài tối đa 60 cm.');
    });

    it('cờ bật + me.laneLimits: "Theo cân nặng đơn mua, tối đa 7 kg." (số của thu tận nhà, KHÔNG dùng parcelLimits 10 kg của gửi bưu kiện); thẻ Gửi về kho vẫn nói giới hạn kiện', async () => {
      state.config = { ...state.config, wasteCollectGuideEnabled: true };
      state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true }, laneLimits: { pickup: { minWeightKg: 0.5, maxWeightKg: 7 } } });
      atStep2();
      const c = await mount();
      expect(pickupLine(c)).toBe('Theo cân nặng đơn mua, tối đa 7 kg.');
      expect(pickupLine(c)).not.toContain('10 kg');
      expect(method(c, 'MAIL_IN').parentElement?.textContent).toContain('Mỗi kiện tối đa 10 kg, cạnh dài tối đa 60 cm.');
    });

    it('cờ bật nhưng máy chủ chưa gửi laneLimits (API cũ): giữ chữ cũ, không bịa số', async () => {
      state.config = { ...state.config, wasteCollectGuideEnabled: true };
      atStep2();
      const c = await mount();
      expect(pickupLine(c)).toBe('Mỗi kiện tối đa 10 kg, cạnh dài tối đa 60 cm.');
    });
  });
  it('giá trị điểm có thể thấp hơn phí → cảnh báo và lối thay thế đang bật', async () => {
    state.preview = (b) => preview((b as WastePreviewRequest).method === 'MAIL_IN' ? { feeEstimate: FEE, estimatedPoints: 40_000, pointsValueVnd: 40000 } : {});
    atStep2();
    const c = await mount();
    expect(c.textContent).toContain('Phí ship có thể cao hơn giá trị điểm bạn nhận được');
    expect(byText(c, 'button', 'Chọn Mang tới điểm nhận')).not.toBeNull();
    expect(byText(c, 'button', 'Chọn Thu kèm đơn mua')).not.toBeNull();
  });
  it('dưới ngưỡng gửi kho → thẻ khoá với "cần thêm N điểm"; MAX_OPEN khoá mọi thẻ', async () => {
    state.preview = (b) =>
      preview({ blocks: (b as WastePreviewRequest).method === 'MAIL_IN' ? [{ code: 'BELOW_MIN', missingPoints: 6000 }, { code: 'MAX_OPEN', openCount: 3 }] : [{ code: 'MAX_OPEN', openCount: 3 }] });
    atStep2();
    const c = await mount();
    expect(c.textContent).toContain('Cần thêm 6.000 điểm');
    expect(Array.from(c.querySelectorAll('[role="radio"]')).filter((r) => r.getAttribute('data-method') !== 'HOME_PICKUP').every((r) => r.getAttribute('aria-disabled') === 'true')).toBe(true);
    expect(c.textContent).toContain('Bạn đang có 3 yêu cầu chưa xong');
  });
  it('ITEM_DROPOFF_ONLY: thẻ Gửi về kho và Thu kèm đơn khoá kèm lý do, thẻ Mang tới điểm nhận vẫn chọn được', async () => {
    state.preview = (b) => {
      const m = (b as WastePreviewRequest).method;
      return preview(m === 'PICKUP' || m === 'MAIL_IN' ? { blocks: [{ code: 'ITEM_DROPOFF_ONLY', itemId: 'item-carton' }] } : {});
    };
    atStep2();
    const c = await mount();
    for (const m of ['PICKUP', 'MAIL_IN'] as const) {
      expect(method(c, m).textContent).toContain('không gửi qua đường vận chuyển, chỉ mang tới điểm nhận được');
      expect(method(c, m).getAttribute('aria-disabled')).toBe('true');
    }
    expect(method(c, 'DROP_OFF').getAttribute('aria-disabled')).not.toBe('true');
  });
  it('MONTH_CAP_FOR_MIN: thẻ Thu kèm đơn nói gói thu kèm đơn, thẻ Gửi về kho nói gói gửi kho', async () => {
    state.preview = (b) => {
      const m = (b as WastePreviewRequest).method;
      return preview(m === 'PICKUP' || m === 'MAIL_IN' ? { blocks: [{ code: 'MONTH_CAP_FOR_MIN', pointsRemaining: 5_000 }] } : {});
    };
    atStep2();
    const c = await mount();
    expect(method(c, 'PICKUP').textContent).toContain('Tháng này bạn không còn đủ trần cho một gói thu kèm đơn');
    expect(method(c, 'MAIL_IN').textContent).toContain('Tháng này bạn không còn đủ trần cho một gói gửi kho');
    expect(method(c, 'PICKUP').textContent).not.toContain('gói gửi kho');
  });
  it('NEED_PROVINCE → ô chọn tỉnh trên thẻ Gửi về kho; chọn → preview lại với provinceCode', async () => {
    state.preview = (b) => {
      const req = b as WastePreviewRequest;
      return preview(req.method === 'MAIL_IN' && !req.provinceCode ? { blocks: [{ code: 'NEED_PROVINCE' }] } : {});
    };
    atStep2();
    const c = await mount();
    click(method(c, 'MAIL_IN'));
    await flush(4);
    const select = c.querySelector<HTMLSelectElement>('select[aria-label="Chọn tỉnh để ước tính phí ship"]')!;
    expect(select).not.toBeNull();
    selectValue(select, '01|Hà Nội');
    await flush(10);
    expect(previewCalls()).toContainEqual(expect.objectContaining({ method: 'MAIL_IN', provinceCode: '01' }));
    expect(loadDraft()?.provinceCode).toBe('01');
  });
  it('đổi tỉnh ở thẻ Gửi về kho: thẻ khoá giữ chỗ trong lúc xem trước mới chưa về', async () => {
    state.preview = (b) => {
      const req = b as WastePreviewRequest;
      if (req.method === 'DROP_OFF') return preview({ blocks: [{ code: 'MAX_OPEN' }] });
      if (req.method === 'MAIL_IN' && !req.provinceCode) return preview({ blocks: [{ code: 'NEED_PROVINCE' }] });
      if (req.method === 'MAIL_IN') return new Promise(() => {});
      return preview();
    };
    state.points = [makeWastePoint({ provinceCode: '01' })];
    atStep2();
    const c = await mount();
    expect(methods(c)).toEqual(['PICKUP', 'MAIL_IN', 'DROP_OFF', 'HOME_PICKUP']);
    click(method(c, 'MAIL_IN'));
    await flush(4);
    selectValue(c.querySelector<HTMLSelectElement>('select[aria-label="Chọn tỉnh để ước tính phí ship"]')!, '01|Hà Nội');
    await flush(10);
    expect(previewCalls()).toContainEqual(expect.objectContaining({ method: 'MAIL_IN', provinceCode: '01' }));
    expect(methods(c)).toEqual(['PICKUP', 'MAIL_IN', 'DROP_OFF', 'HOME_PICKUP']);
  });
  describe('tỉnh cũ chung mã sau sáp nhập (dữ liệu Pancake thật)', () => {
    const MERGED = [
      { code: '84_VN129', name: 'Bà Rịa-Vũng Tàu' },
      { code: '84_VN129', name: 'Bình Dương' },
      { code: '84_VN129', name: 'Hồ Chí Minh' },
    ];
    it('chọn Hồ Chí Minh: ô chọn giữ Hồ Chí Minh, dòng phí ghi "từ Hồ Chí Minh" dù máy chủ trả tên khác cùng mã, nháp lưu cả tên', async () => {
      state.provinces = MERGED;
      state.preview = (b) => {
        const req = b as WastePreviewRequest;
        if (req.method !== 'MAIL_IN') return preview();
        return preview(req.provinceCode ? { feeEstimate: { ...FEE, provinceCode: '84_VN129', provinceName: 'Bà Rịa-Vũng Tàu' } } : { blocks: [{ code: 'NEED_PROVINCE' }] });
      };
      atStep2();
      const c = await mount();
      click(method(c, 'MAIL_IN'));
      await flush(4);
      const select = c.querySelector<HTMLSelectElement>('select[aria-label="Chọn tỉnh để ước tính phí ship"]')!;
      expect(new Set(Array.from(select.options).map((o) => o.value)).size).toBe(select.options.length);
      selectValue(select, '84_VN129|Hồ Chí Minh');
      await flush(10);
      expect(previewCalls()).toContainEqual(expect.objectContaining({ method: 'MAIL_IN', provinceCode: '84_VN129' }));
      expect(c.querySelector<HTMLSelectElement>('select[aria-label="Chọn tỉnh để ước tính phí ship"]')!.selectedOptions[0]!.textContent).toBe('Hồ Chí Minh');
      expect(method(c, 'MAIL_IN').textContent).toContain('Phí ship ước tính từ Hồ Chí Minh:');
      expect(loadDraft()).toMatchObject({ provinceCode: '84_VN129', provinceName: 'Hồ Chí Minh' });
    });
    it('nháp cũ chỉ có mã tỉnh chung (chưa có tên): dòng phí không ghi tên tỉnh đoán, ô chọn để khách chọn lại', async () => {
      state.provinces = MERGED;
      state.preview = (b) => preview((b as WastePreviewRequest).method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '84_VN129', provinceName: 'Bà Rịa-Vũng Tàu' } } : {});
      atStep2({ ...DRAFT, method: 'MAIL_IN', provinceCode: '84_VN129' });
      const c = await mount();
      expect(method(c, 'MAIL_IN').textContent).toContain('Phí ship ước tính: ');
      expect(method(c, 'MAIL_IN').textContent).not.toContain('Bà Rịa-Vũng Tàu');
      expect(c.querySelector<HTMLSelectElement>('select[aria-label="Chọn tỉnh để ước tính phí ship"]')!.value).toBe('');
    });
    it('chưa chọn tỉnh, máy chủ lấy tỉnh từ địa chỉ mặc định Hồ Chí Minh: dòng phí ghi "từ Hồ Chí Minh", không phải dòng đầu cùng mã', async () => {
      state.provinces = MERGED;
      state.preview = (b) => preview((b as WastePreviewRequest).method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '84_VN129', provinceName: 'Hồ Chí Minh' } } : {});
      atStep2();
      const c = await mount();
      expect(method(c, 'MAIL_IN').textContent).toContain('Phí ship ước tính từ Hồ Chí Minh:');
      expect(method(c, 'MAIL_IN').textContent).not.toContain('Bà Rịa-Vũng Tàu');
    });
  });

  it('phí ship ước tính ghi tên tỉnh từ danh sách, không ghi mã tỉnh', async () => {
    state.provinces = [{ code: '48', name: 'Đà Nẵng' }];
    state.preview = (b) => preview((b as WastePreviewRequest).method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '48', provinceName: '48' } } : {});
    atStep2();
    const c = await mount();
    expect(method(c, 'MAIL_IN').textContent).toContain('Phí ship ước tính từ Đà Nẵng:');
    expect(method(c, 'MAIL_IN').textContent).not.toContain('từ 48:');
  });
  it('danh sách tỉnh không tải được: phí ship ước tính bỏ cụm tên tỉnh thay vì in mã tỉnh', async () => {
    state.failProvinces = true;
    state.preview = (b) => preview((b as WastePreviewRequest).method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '48', provinceName: '48', low: 30000, high: 45000 } } : {});
    atStep2();
    const c = await mount();
    expect(method(c, 'MAIL_IN').textContent).toContain('Phí ship ước tính: 30.000đ – 45.000đ, ước tính theo bảng giá niêm yết');
    expect(method(c, 'MAIL_IN').textContent).not.toContain('từ 48');
  });
  it('chưa chọn Gửi về kho: không có ô chọn tỉnh và không có lời nhắc chọn tỉnh; chọn xong thì lời nhắc không dùng màu lỗi', async () => {
    state.preview = (b) => {
      const req = b as WastePreviewRequest;
      return preview(req.method === 'MAIL_IN' && !req.provinceCode ? { blocks: [{ code: 'NEED_PROVINCE' }] } : {});
    };
    atStep2();
    const c = await mount();
    expect(c.querySelector('select[aria-label="Chọn tỉnh để ước tính phí ship"]')).toBeNull();
    expect(method(c, 'MAIL_IN').textContent).not.toContain('Chọn tỉnh để ước tính phí ship');
    click(method(c, 'MAIL_IN'));
    await flush(4);
    const prompt = Array.from(method(c, 'MAIL_IN').querySelectorAll('span')).find((e) => e.textContent === 'Chọn tỉnh để ước tính phí ship')!;
    expect(prompt.className).toContain('text-stone-600');
    expect(prompt.className).not.toContain('text-danger-fg');
  });
  it('thẻ khoá: chỉ phần tên, mô tả và ước tính bị làm mờ; lý do giữ nguyên độ đậm và dùng tông cảnh báo', async () => {
    state.preview = (b) => preview({ blocks: (b as WastePreviewRequest).method === 'MAIL_IN' ? [{ code: 'BELOW_MIN', missingPoints: 6000 }] : [] });
    atStep2();
    const c = await mount();
    const card = method(c, 'MAIL_IN');
    const reason = Array.from(card.querySelectorAll('span')).find((e) => e.textContent === 'Cần thêm 6.000 điểm')!;
    expect(reason.closest('[class*="opacity-"]')).toBeNull();
    expect(reason.className).toContain('text-warning-fg');
    expect(card.className).not.toContain('opacity-');
    expect(card.querySelector('[class*="opacity-60"]')?.textContent).toContain('Gửi về kho Tubu HCM');
  });
  it('khoá đường kho → ẩn Gửi về kho và Thu kèm, hiện câu ghim', async () => {
    state.me = makeWasteMe({ shipLockedAt: '2026-10-01T00:00:00.000Z', laneFlags: { dropoff: true, mailin: true, pickup: true } });
    atStep2();
    const c = await mount();
    expect(c.textContent).toContain('Đường gửi kho và thu kèm đơn đang tạm dừng với tài khoản của bạn, liên hệ CSKH.');
    expect(methods(c)).toEqual(['DROP_OFF']);
  });
  it('web không xin vị trí: không có "Nhanh nhất" và không gọi /waste/points/nearby', async () => {
    atStep2();
    const c = await mount();
    expect(c.textContent).not.toContain('Nhanh nhất');
    expect(state.calls.some((x) => x.path.includes('nearby'))).toBe(false);
  });
  it('Mang tới điểm nhận: "Chọn điểm nhận" lưu nháp và điều hướng sang /doi-rac/diem-nhan kèm returnTo', async () => {
    atStep2();
    const c = await mount();
    click(method(c, 'DROP_OFF'));
    click(byText(c, 'button', 'Chọn điểm nhận'));
    expect(state.replace).toHaveBeenLastCalledWith('/doi-rac/diem-nhan');
    expect(loadPointsNav()).toEqual({
      returnTo: '/doi-rac/tao?step=method',
      draft: { ...DRAFT, method: 'DROP_OFF' },
      selectedItemIds: ['item-carton', 'item-milk'],
    });
  });
  it('quay lại từ trang chọn điểm: nháp mang điểm đã chọn, nút đổi thành "Đổi điểm nhận", không áp lần hai', async () => {
    atStep2();
    saveReturn(PICKED);
    const c = await mount();
    expect(method(c, 'DROP_OFF').getAttribute('aria-checked')).toBe('true');
    expect(c.textContent).toContain('Đại lý Cô Ba');
    expect(c.textContent).toContain('12 Lê Lợi, Phường Bến Thành, TP.HCM');
    expect(byText(c, 'button', 'Đổi điểm nhận')).not.toBeNull();
    expect(loadDraft()).toEqual(PICKED);
  });
});

describe('tạo yêu cầu (§15.2, §16.1 idempotency)', () => {
  it('đồng ý bắt buộc; tạo xong gửi đúng body và Idempotency-Key rồi thay mục bằng /doi-rac/yeu-cau/:id và xoá nháp', async () => {
    atStep2(PICKED);
    const c = await mount();
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(true);
    click(check(c, CONSENT));
    await flush(3);
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(false);
    click(barButton(c, 'Tạo yêu cầu'));
    await flush(10);
    expect(createCalls()).toEqual([
      {
        path: '/waste/requests',
        body: { method: 'DROP_OFF', lines: [{ itemId: 'item-carton', declaredQty: 5 }, { itemId: 'item-milk', declaredQty: 5 }], pointId: 'pt-1', consent: true },
        headers: { 'Idempotency-Key': expect.stringMatching(/^key-\d+$/) },
      },
    ]);
    expect(state.replace).toHaveBeenLastCalledWith('/doi-rac/yeu-cau/req-9');
    expect(loadDraft()).toBeNull();
    expect(takeSubmitted()).toBe(true);
  });
  it('Mang tới điểm nhận chưa chọn điểm thì chưa tạo được', async () => {
    atStep2({ ...DRAFT, method: 'DROP_OFF' });
    const c = await mount();
    click(check(c, CONSENT));
    await flush(3);
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(true);
  });
  it('lỗi máy chủ → hiện câu của máy chủ, bấm lại dùng CÙNG khoá', async () => {
    let n = 0;
    state.create = () => {
      if (++n === 1) throw new Error('Điểm nhận đang tạm ngừng, hãy chọn điểm khác');
      return makeRequestDetail();
    };
    atStep2(PICKED);
    const c = await mount();
    click(check(c, CONSENT));
    await flush(3);
    click(barButton(c, 'Tạo yêu cầu'));
    await flush(10);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Điểm nhận đang tạm ngừng, hãy chọn điểm khác');
    click(barButton(c, 'Tạo yêu cầu'));
    await flush(10);
    const keys = createCalls().map((x) => x.headers?.['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^key-\d+$/);
    expect(keys[1]).toBe(keys[0]);
    expect(loadDraft()).toBeNull();
  });
  it('thể lệ có số phiên bản: gửi kèm consentVersion khách đã đọc', async () => {
    state.rules = { text: 'Thể lệ', version: '2026-11-05.2' };
    atStep2(PICKED);
    const c = await mount();
    click(check(c, CONSENT));
    await flush(3);
    click(barButton(c, 'Tạo yêu cầu'));
    await flush(10);
    expect(createCalls()[0]?.body).toMatchObject({ consent: true, consentVersion: '2026-11-05.2' });
  });
  it('tick khi thể lệ chưa tải xong rồi thể lệ về: bỏ tick, không nói thể lệ vừa cập nhật, nút tạo bị khoá', async () => {
    let release: () => void = () => {};
    state.rulesGate = new Promise<void>((r) => { release = r; });
    state.rules = { text: 'Thể lệ', version: '2026-11-05.2' };
    atStep2(PICKED);
    const c = await mount();
    click(check(c, CONSENT));
    await flush(3);
    expect(check(c, CONSENT).checked).toBe(true);
    release();
    await flush(10);
    expect(check(c, CONSENT).checked).toBe(false);
    expect(c.textContent).not.toContain('Thể lệ vừa được cập nhật');
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(true);
    expect(createCalls()).toHaveLength(0);
  });
  it('máy chủ từ chối vì thể lệ đã đổi: hiện lời từ chối, tải lại phiên bản, ô đồng ý bỏ tick', async () => {
    const msg = 'Thể lệ đã được cập nhật. Bạn hãy đọc lại Thể lệ rồi đồng ý lại để tạo yêu cầu';
    state.rules = { text: 'Thể lệ', version: '2026-10-17.1' };
    state.create = () => {
      state.rules = { text: 'Thể lệ', version: '2026-11-05.2' };
      throw new ApiError(msg, 400);
    };
    atStep2(PICKED);
    const c = await mount();
    click(check(c, CONSENT));
    await flush(3);
    click(barButton(c, 'Tạo yêu cầu'));
    await flush(10);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe(msg);
    expect(check(c, CONSENT).checked).toBe(false);
    expect(c.textContent).toContain('Thể lệ vừa được cập nhật. Bạn đọc lại Thể lệ rồi chọn đồng ý lại nhé.');
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(true);
  });
  it('lỗi 403 kèm câu nghiệp vụ → hiện nguyên văn câu của máy chủ', async () => {
    const msg = 'Đường gửi kho và thu kèm đơn đang tạm dừng với tài khoản của bạn, liên hệ CSKH.';
    state.create = () => {
      throw new ApiError(msg, 403);
    };
    atStep2(PICKED);
    const c = await mount();
    click(check(c, CONSENT));
    await flush(3);
    click(barButton(c, 'Tạo yêu cầu'));
    await flush(10);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe(msg);
  });
  it('Gửi về kho cần thêm hai cam kết và gửi packagingConsent + postagePaidConsent', async () => {
    atStep2({ ...DRAFT, method: 'MAIL_IN', lines: { 'item-carton': 20 } });
    const c = await mount();
    expect(c.textContent).toContain('Mỗi kiện là một yêu cầu riêng: có nhiều kiện thì tạo nhiều yêu cầu, mỗi kiện một mã TR-.');
    click(check(c, CONSENT));
    await flush(3);
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(true);
    click(check(c, 'Tôi đóng gói không lẫn pin, hoá chất, vật nhọn, đồ ướt hoặc bẩn'));
    click(check(c, 'Tôi đã trả đủ cước gửi, kho từ chối kiện còn cước phải trả khi nhận'));
    await flush(3);
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(false);
    click(barButton(c, 'Tạo yêu cầu'));
    await flush(10);
    expect(createCalls()[0]?.body).toEqual({
      method: 'MAIL_IN',
      lines: [{ itemId: 'item-carton', declaredQty: 20 }],
      consent: true,
      packagingConsent: true,
      postagePaidConsent: true,
    });
  });
  it('bước 2: một h1, mọi điều khiển có tên, hộp kiểm đủ vùng chạm', async () => {
    atStep2(PICKED);
    const c = await mount();
    click(check(c, CONSENT));
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(c.querySelector('a[aria-label="Chọn món"]')?.getAttribute('href')).toBe('/doi-rac/tao');
  });
});

describe('Thể lệ từ bước 2: quay lại không mất ô đồng ý', () => {
  it('bấm Xem Thể lệ lưu nháp + cờ tiếp tục + ô đồng ý; mở lại bước 2 thì khôi phục rồi xoá', async () => {
    atStep2(PICKED);
    let c = await mount();
    click(check(c, CONSENT));
    expect(check(c, CONSENT).checked).toBe(true);
    const rules = byText(c, 'a', 'Xem Thể lệ') as HTMLAnchorElement;
    rules.addEventListener('click', (e) => e.preventDefault());
    click(rules);
    expect(JSON.parse(window.sessionStorage.getItem('tubu.waste.consents')!)).toEqual({ consent: true, packaging: false, postage: false, version: null });
    mounted.pop()!.unmount();
    c = await mount();
    expect(check(c, CONSENT).checked).toBe(true);
    expect(window.sessionStorage.getItem('tubu.waste.consents')).toBeNull();
    expect(method(c, 'DROP_OFF').getAttribute('aria-checked')).toBe('true');
  });
  it('ô đồng ý giữ từ phiên bản cũ: bỏ tick và nhắc đọc lại khi admin đã đổi số phiên bản', async () => {
    state.rules = { text: 'Thể lệ', version: '2026-11-05.2' };
    atStep2(PICKED);
    window.sessionStorage.setItem('tubu.waste.consents', JSON.stringify({ consent: true, packaging: false, postage: false, version: '2026-10-17.1' }));
    const c = await mount();
    expect(check(c, CONSENT).checked).toBe(false);
    expect(c.textContent).toContain('Thể lệ vừa được cập nhật. Bạn đọc lại Thể lệ rồi chọn đồng ý lại nhé.');
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(true);
    click(check(c, CONSENT));
    await flush(3);
    expect(barButton(c, 'Tạo yêu cầu').disabled).toBe(false);
    expect(c.textContent).not.toContain('Thể lệ vừa được cập nhật');
  });
  it('mũi tên trong nhóm Cách giao chỉ chuyển focus, không chọn lại nên không xoá ô đồng ý; Space chọn', async () => {
    atStep2(PICKED);
    const c = await mount();
    click(check(c, CONSENT));
    await flush(3);
    const radios = Array.from(c.querySelectorAll<HTMLElement>('[role="radiogroup"][aria-label="Cách giao"] [role="radio"]'));
    expect(radios.length).toBeGreaterThanOrEqual(2);
    const sel = radios.findIndex((r) => r.getAttribute('aria-checked') === 'true');
    radios[sel]!.focus();
    const press = (k: string) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
    press('ArrowDown');
    expect(document.activeElement).not.toBe(radios[sel]);
    press('ArrowUp');
    await flush(3);
    expect(document.activeElement).toBe(radios[sel]);
    expect(radios[sel]!.getAttribute('aria-checked')).toBe('true');
    expect(check(c, CONSENT).checked).toBe(true);
  });
});

// Khoá "Tạo yêu cầu": hai cú chạm trong CÙNG một act chỉ ra một yêu cầu; nút đang tạo không `disabled` thật (giữ focus);
// tạo xong trang còn nằm tới lúc chuyển hướng xong (khoá Idempotency-Key đã xoay) nên khoá GIỮ, chỉ nhả khi lỗi.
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
const readyToCreate = async () => {
  atStep2(PICKED);
  const c = await mount();
  click(check(c, CONSENT));
  await flush(3);
  return c;
};

describe('khoá Tạo yêu cầu (cùng một act)', () => {
  it('chạm đúp trong cùng một act chỉ một yêu cầu; nút đang tạo không disabled, aria-busy + aria-disabled, focus không rời nút', async () => {
    const gate = deferred();
    state.create = () => gate.promise;
    const c = await readyToCreate();
    const btn = barButton(c, 'Tạo yêu cầu');
    btn.focus();
    await twice(btn);
    await flush(4);
    expect(createCalls()).toHaveLength(1);
    expect(barButton(c, 'Đang tạo…')).toBe(btn);
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(btn);
    gate.resolve(makeRequestDetail({ id: 'req-9' }));
    await flush(10);
    expect(createCalls()).toHaveLength(1);
  });

  it('tạo xong mà trang chưa bị thay: khoá giữ, bấm thêm không tạo yêu cầu thứ hai bằng khoá mới', async () => {
    const c = await readyToCreate();
    const btn = barButton(c, 'Tạo yêu cầu');
    click(btn);
    await flush(10);
    expect(state.replace).toHaveBeenLastCalledWith('/doi-rac/yeu-cau/req-9');
    expect(createCalls()).toHaveLength(1);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.textContent).toBe('Đang tạo…');
    click(btn);
    await flush(6);
    expect(createCalls()).toHaveLength(1);
  });

  it('lỗi: nhả khoá và gỡ aria-busy/aria-disabled; bấm lại dùng CÙNG khoá Idempotency-Key', async () => {
    const gate = deferred();
    let n = 0;
    state.create = () => (++n === 1 ? gate.promise : makeRequestDetail({ id: 'req-9' }));
    const c = await readyToCreate();
    const btn = barButton(c, 'Tạo yêu cầu');
    click(btn);
    await flush(4);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    gate.reject(new Error('Điểm nhận đang tạm ngừng, hãy chọn điểm khác'));
    await flush(10);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Điểm nhận đang tạm ngừng, hãy chọn điểm khác');
    expect(btn.hasAttribute('aria-busy')).toBe(false);
    expect(btn.hasAttribute('aria-disabled')).toBe(false);
    click(btn);
    await flush(10);
    const keys = createCalls().map((x) => x.headers?.['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('số đều: khung chính của wizard dùng tabular-nums', async () => {
    const c = await readyToCreate();
    expect(c.querySelector('main')?.className).toContain('tabular-nums');
  });
});

describe('chọn sơ sơ (TB-67, cờ waste.simple_pick_enabled)', () => {
  const simpleOn = () => {
    state.config = { ...state.config, wasteSimplePickEnabled: true };
  };
  const thresholds = { mailinMinPoints: 15_000, pickupMinPoints: 3_000, maxOpenRequests: 2 };

  it('bước 1: cờ bật có ô "Chọn nhanh" và dòng tối thiểu theo me.thresholds; cờ tắt thì không có cả hai', async () => {
    state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true }, thresholds });
    const off = await mount();
    expect(off.querySelector('input[type="checkbox"]')).toBeNull();
    expect(off.querySelector('[data-testid="simple-pick-min"]')).toBeNull();
    mounted.pop()!.unmount();
    simpleOn();
    const on = await mount();
    expect(on.querySelectorAll('[data-item] input[type="checkbox"]').length).toBeGreaterThan(0);
    const min = on.querySelector('[data-testid="simple-pick-min"]')!;
    expect(Array.from(min.querySelectorAll('li')).map((li) => li.textContent)).toEqual([
      `${METHOD_LABELS.MAIL_IN}: tối thiểu 15.000 điểm`,
      `${METHOD_LABELS.PICKUP} hoặc ${METHOD_LABELS.HOME_PICKUP}: tối thiểu 3.000 điểm`,
      'Mang tới điểm nhận: không có mức tối thiểu',
    ]);
  });
  it('dòng tối thiểu chỉ nêu cách giao đang dùng được (khoá gửi kho và thu kèm đơn: chỉ còn Mang tới điểm nhận)', async () => {
    simpleOn();
    state.config = { ...state.config, waste: { enabled: true, dropoff: true, mailin: false, pickup: false } };
    state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: false, pickup: false }, thresholds });
    const c = await mount();
    expect(Array.from(c.querySelectorAll('[data-testid="simple-pick-min"] li')).map((li) => li.textContent)).toEqual(['Mang tới điểm nhận: không có mức tối thiểu']);
  });
  it('tick khai sẵn một nhóm; preview gửi đúng body như khi tự bấm bộ đếm', async () => {
    simpleOn();
    const c = await mount();
    click(card(c, 'Vỏ hộp sữa').querySelector<HTMLInputElement>('input[type="checkbox"]'));
    await flush(10);
    expect(qtyOf(c, 'Vỏ hộp sữa')).toBe('5');
    expect(previewCalls().at(-1)).toEqual({ lines: [{ itemId: 'item-milk', declaredQty: 5 }] });
  });
  it('body tạo yêu cầu GIỐNG HỆT khi cờ tắt và khi cờ bật (cùng món, cùng cách giao)', async () => {
    const run = async (flag: boolean) => {
      state.calls = [];
      window.sessionStorage.clear();
      state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true }, ...(flag ? { wasteSimplePickEnabled: true } : {}) };
      atStep2(PICKED);
      const c = await mount();
      click(check(c, CONSENT));
      await flush(3);
      click(barButton(c, 'Tạo yêu cầu'));
      await flush(10);
      mounted.pop()!.unmount();
      return { create: createCalls().map((x) => x.body), preview: previewCalls() };
    };
    const off = await run(false);
    const on = await run(true);
    expect(on.create).toHaveLength(1);
    expect(on.create).toEqual(off.create);
    expect(on.preview).toEqual(off.preview);
  });
  describe('cách giao chọn sẵn (chỉ miễn phí, chỉ khi là cách duy nhất)', () => {
    const only = (lanes: { dropoff: boolean; mailin: boolean; pickup: boolean }) => {
      state.config = { ...state.config, waste: { enabled: true, ...lanes } };
      state.me = makeWasteMe({ laneFlags: lanes });
      state.points = [];
      atStep2(DRAFT);
    };
    const checkedMethods = (c: HTMLElement) => Array.from(c.querySelectorAll('[role="radio"][aria-checked="true"]')).map((r) => r.getAttribute('data-method'));
    it('cờ bật + chỉ còn Mang tới điểm nhận: chọn sẵn; cờ tắt: không', async () => {
      only({ dropoff: true, mailin: false, pickup: false });
      expect(checkedMethods(await mount())).toEqual([]);
      mounted.pop()!.unmount();
      simpleOn();
      atStep2(DRAFT);
      expect(checkedMethods(await mount())).toEqual(['DROP_OFF']);
    });
    it('cờ bật + chỉ còn Gửi kho (có phí): KHÔNG chọn sẵn', async () => {
      simpleOn();
      only({ dropoff: false, mailin: true, pickup: false });
      const c = await mount();
      expect(methods(c)).toEqual(['MAIL_IN']);
      expect(checkedMethods(c)).toEqual([]);
    });
    it('cờ bật + còn nhiều cách: không chọn thay khách, không bao giờ Gửi kho hay Thu tận nhà', async () => {
      simpleOn();
      only({ dropoff: true, mailin: true, pickup: true });
      const c = await mount();
      expect(checkedMethods(c)).toEqual([]);
    });
  });
});

describe('/doi-rac/tao: không có món nào', () => {
  it('có lối về Đổi rác, không còn thanh "Tiếp tục" bị khoá', async () => {
    state.me = makeWasteMe({ items: [] });
    const c = await mount();
    expect(c.querySelector('a[href="/doi-rac"][class*="bg-forest-600"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="sticky-bar"]')).toBeNull();
    expect(byText(c, 'button', 'Tiếp tục')).toBeNull();
  });
});

