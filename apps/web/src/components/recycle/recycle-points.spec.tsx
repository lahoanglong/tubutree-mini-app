// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { headingProblems, unnamedControls } from '@/test-utils/a11y';
import { EMPTY_DRAFT, savePointsNav, takeReturn, type WasteWizardDraft } from '@/lib/recycle-wizard';
import { ITEM_CARTON, ITEM_MILK, makeWasteMe, makeWastePoint } from './recycle-fixtures';

// Chép ý recycle-points.spec.tsx (Mini App, §4.4): tab theo tỉnh, tìm không phân biệt dấu, chọn điểm và trả nháp về trang
// gọi, khoá điểm hết hạn mức hoặc không nhận đủ món, khối "Chưa có điểm gần bạn?". Khác Mini App: không có "Gần tôi" và
// không xin vị trí (web giữ Permissions-Policy geolocation=()), nháp trả về qua sessionStorage.

const state = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  replace: vi.fn(),
  me: null as unknown,
  points: [] as unknown[],
  pointsGate: null as Promise<unknown> | null,
  calls: [] as string[],
  config: { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } } as Record<string, unknown>,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: state.replace }),
  usePathname: () => '/doi-rac/diem-nhan',
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => state.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ retrySession: vi.fn() }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => state.config }));
vi.mock('@/lib/platform-bridge', () => ({ platformBridge: { callPhone: vi.fn(), openExternal: vi.fn() } }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string) => {
      state.calls.push(path);
      if (path === '/waste/me') return state.me;
      if (path.startsWith('/waste/points')) {
        await state.pointsGate;
        return state.points;
      }
      throw new Error(`chưa mock ${path}`);
    },
    post: async () => {
      throw new Error('trang này không ghi dữ liệu');
    },
  },
}));

import { RecyclePoints, filterPointsByText } from './recycle-points';

const DRAFT: WasteWizardDraft = { ...EMPTY_DRAFT, lines: { 'item-carton': 5, 'item-milk': 5 }, method: 'DROP_OFF' };
const SELECTED = ['item-carton', 'item-milk'];
const HCM = makeWastePoint({ id: 'pt-hcm', name: 'Đại lý Cô Ba' });
const HCM2 = makeWastePoint({ id: 'pt-hcm2', name: 'Đại lý Tân Định', addressLine: '5 Hai Bà Trưng', communeName: 'Phường Tân Định' });
const HN = makeWastePoint({ id: 'pt-hn', name: 'Đại lý Hồ Gươm', provinceCode: '01', provinceName: 'Hà Nội', communeName: 'Phường Hoàn Kiếm' });

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<RecyclePoints />);
  mounted.push(r);
  await flush(10);
  return r.container;
};
const seedNav = (returnTo = '/doi-rac/tao?step=method') => savePointsNav({ returnTo, draft: DRAFT, selectedItemIds: SELECTED });
const radios = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[role="radio"]'));
const tabs = (c: HTMLElement) => Array.from(c.querySelectorAll('[role="tab"]')).map((t) => t.textContent);
const radio = (c: HTMLElement, name: string) => byText(c, '[role="radio"]', name)!;
const choose = (c: HTMLElement) => byText(c.querySelector('[data-testid="sticky-bar"]')!, 'button', 'Chọn điểm này') as HTMLButtonElement;
const section = (c: HTMLElement) => byText(c, 'h2', 'Chưa có điểm gần bạn?')!.closest('section')!;

beforeEach(() => {
  window.sessionStorage.clear();
  state.phase = 'authenticated';
  state.replace = vi.fn();
  state.calls = [];
  state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
  state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true } });
  state.points = [HCM, HCM2, HN];
  state.pointsGate = null;
  seedNav();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/doi-rac/diem-nhan (§4.4)', () => {
  it('không có nav (mở thẳng) → về /doi-rac/tao', async () => {
    window.sessionStorage.clear();
    await mount();
    expect(state.replace).toHaveBeenCalledWith('/doi-rac/tao');
  });
  it('khách chưa đăng nhập về trang Đổi rác như Mini App, không gọi API', async () => {
    state.phase = 'guest';
    const c = await mount();
    expect(state.replace).toHaveBeenCalledWith('/doi-rac');
    expect(state.replace).not.toHaveBeenCalledWith('/doi-rac/tao');
    expect(c.querySelector('a[href^="/dang-nhap"]')).toBeNull();
    expect(state.calls).toEqual([]);
  });
  it('khách chưa đăng nhập mở thẳng (không có nav) cũng về trang Đổi rác', async () => {
    state.phase = 'guest';
    window.sessionStorage.clear();
    await mount();
    expect(state.replace).toHaveBeenCalledWith('/doi-rac');
    expect(state.replace).not.toHaveBeenCalledWith('/doi-rac/tao');
  });
  it('đang khôi phục phiên: chưa chuyển đi, chưa gọi API', async () => {
    state.phase = 'loading';
    await mount();
    expect(state.replace).not.toHaveBeenCalled();
    expect(state.calls).toEqual([]);
  });
  it('chưa đủ điều kiện (thiếu SĐT): hiện thẻ xác nhận SĐT native trên Web, không còn đẩy sang Zalo', async () => {
    state.me = makeWasteMe({ eligibility: 'NEED_PHONE', balance: null, monthUsage: null });
    const c = await mount();
    expect(c.querySelector('[data-testid="web-recycle-phone-card"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
    expect(radios(c)).toHaveLength(0);
  });
  it('tab theo tỉnh có điểm; đổi tab lọc danh sách', async () => {
    const c = await mount();
    expect(tabs(c)).toEqual(['TP.HCM', 'Hà Nội']);
    expect(radios(c)).toHaveLength(2);
    click(byText(c, '[role="tab"]', 'Hà Nội'));
    expect(radios(c)).toHaveLength(1);
    expect(radios(c)[0]?.textContent).toContain('Đại lý Hồ Gươm');
  });
  it('tỉnh cũ chung mã: mỗi tỉnh một tab theo tên, tab chỉ chứa điểm của tỉnh đó', async () => {
    state.points = [
      makeWastePoint({ id: 'pt-bd', name: 'Đại lý Thủ Dầu Một', provinceCode: '84_VN129', provinceName: 'Bình Dương' }),
      makeWastePoint({ id: 'pt-q1', name: 'Đại lý Quận Một', provinceCode: '84_VN129', provinceName: 'Hồ Chí Minh' }),
    ];
    const c = await mount();
    expect(tabs(c)).toEqual(['Bình Dương', 'Hồ Chí Minh']);
    expect(radios(c).map((r) => r.textContent)).toEqual([expect.stringContaining('Đại lý Thủ Dầu Một')]);
    click(byText(c, '[role="tab"]', 'Hồ Chí Minh'));
    expect(radios(c).map((r) => r.textContent)).toEqual([expect.stringContaining('Đại lý Quận Một')]);
  });
  it('tìm theo tên, phường/xã hoặc tên đường, không phân biệt dấu', async () => {
    const c = await mount();
    typeInto(c.querySelector('input[type="search"]'), 'tan dinh');
    expect(radios(c).map((r) => r.textContent)).toEqual([expect.stringContaining('Đại lý Tân Định')]);
    expect(filterPointsByText([HCM, HCM2], 'hai bà').map((p) => p.id)).toEqual(['pt-hcm2']);
    expect(filterPointsByText([HCM, HCM2, HN], 'hoan kiem').map((p) => p.id)).toEqual(['pt-hn']);
    expect(filterPointsByText([HCM], '  ').map((p) => p.id)).toEqual(['pt-hcm']);
  });
  it('không khớp điểm nào → câu rỗng', async () => {
    const c = await mount();
    typeInto(c.querySelector('input[type="search"]'), 'zzz');
    expect(c.textContent).toContain('Không tìm thấy điểm nhận nào');
  });
  it('nút "📍 Tìm điểm thu gom gần tôi" gọi navigator.geolocation trình duyệt, mở tab Gần tôi và xếp gần trước', async () => {
    state.points = [
      { ...HCM, lat: 10.7769, lng: 106.7009 },
      { ...HN, lat: 21.0285, lng: 105.8542 },
    ];
    Object.defineProperty(globalThis.navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: (pos: { coords: { latitude: number; longitude: number } }) => void) =>
          ok({ coords: { latitude: 21.029, longitude: 105.854 } }),
      },
    });
    const c = await mount();
    expect(tabs(c)).not.toContain('Gần tôi');
    expect(c.textContent).not.toContain('mở Tubu Tree trên Zalo');
    const geoBtn = byText(c, 'button', 'Tìm điểm thu gom gần tôi')!;
    click(geoBtn);
    await flush(4);
    expect(tabs(c)[0]).toBe('Gần tôi');
    expect(radios(c)[0]?.textContent).toContain('Đại lý Hồ Gươm');
    expect(radios(c)[0]?.textContent).toContain('Gần nhất');
  });
  it('"Chọn điểm này" khoá tới khi chọn; chọn → trả nháp về trang gọi bằng replace', async () => {
    const c = await mount();
    expect(choose(c).disabled).toBe(true);
    click(radio(c, 'Đại lý Cô Ba'));
    expect(choose(c).disabled).toBe(false);
    click(choose(c));
    expect(state.replace).toHaveBeenLastCalledWith('/doi-rac/tao?step=method');
    expect(takeReturn()).toEqual({ ...DRAFT, method: 'DROP_OFF', pointId: 'pt-hcm', pickedPoint: HCM });
  });
  it('điểm hết hạn mức không chọn được nên "Chọn điểm này" vẫn khoá', async () => {
    state.points = [{ ...HCM, quotaFull: true }];
    const c = await mount();
    click(radio(c, 'Đại lý Cô Ba'));
    expect(choose(c).disabled).toBe(true);
  });
  it('điểm không nhận đủ món đã chọn nên "Chọn điểm này" vẫn khoá và nói rõ món thiếu', async () => {
    state.points = [{ ...HCM, acceptedItemIds: [] }];
    const c = await mount();
    click(radio(c, 'Đại lý Cô Ba'));
    expect(choose(c).disabled).toBe(true);
    expect(c.textContent).toContain('Điểm này không nhận: Thùng carton, Vỏ hộp sữa');
  });
  it('khối "Chưa có điểm gần bạn?" nói thật về phí và dẫn tới cách còn lại đang bật', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Gửi gói nhỏ qua hãng vận chuyển thường tốn hơn giá trị điểm.');
    click(byText(section(c), 'button', 'Gửi về kho Tubu HCM'));
    expect(state.replace).toHaveBeenLastCalledWith('/doi-rac/tao?step=method');
    expect(takeReturn()).toEqual({ ...DRAFT, method: 'MAIL_IN' });
    expect(byText(section(c), 'button', 'Thu kèm đơn mua')).not.toBeNull();
  });
  it('khoá đường kho, cờ tắt hoặc lần sửa món → khối không có nút nào', async () => {
    state.me = makeWasteMe({ shipLockedAt: '2026-10-01T00:00:00.000Z' });
    let c = await mount();
    expect(section(c).querySelectorAll('button')).toHaveLength(0);
    state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: false } });
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: false, pickup: true } };
    c = await mount();
    expect(section(c).querySelectorAll('button')).toHaveLength(0);
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
    state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true } });
    seedNav('/doi-rac/yeu-cau/req-1/sua');
    c = await mount();
    expect(section(c).querySelectorAll('button')).toHaveLength(0);
  });
  it('một h1, mọi điều khiển có tên, nút quay lại trỏ về trang gọi', async () => {
    const c = await mount();
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(c.querySelector('a[aria-label="Quay lại"]')?.getAttribute('href')).toBe('/doi-rac/tao?step=method');
  });
});

describe('/doi-rac/diem-nhan — món chỉ kho nhận', () => {
  const warehouse = makeWastePoint({ id: 'wh-1', kind: 'WAREHOUSE', name: 'Kho Tubu TP.HCM' });
  beforeEach(() => {
    state.me = makeWasteMe({ items: [ITEM_CARTON, { ...ITEM_MILK, warehouseOnly: true }] });
  });
  it('kho đang nhận: bảo khách chọn kho hoặc bỏ món', async () => {
    state.points = [HCM, warehouse];
    const c = await mount();
    expect(c.textContent).toMatch(/Vỏ hộp sữa chỉ kho TP\.HCM nhận nên điểm đại lý đang khoá.*chọn kho Tubu/);
  });
  it('kho không có trong danh sách (không ACTIVE): không bảo chọn kho, nói chưa có điểm nhận món này', async () => {
    state.points = [HCM];
    const c = await mount();
    expect(c.textContent).toContain('Vỏ hộp sữa chỉ kho TP.HCM nhận, mà kho chưa nhận được lúc này. Hiện chưa có điểm nào nhận món này');
    expect(c.textContent).not.toContain('chọn kho Tubu');
  });
});

describe('số đều của khung chính', () => {
  it('<main> dùng tabular-nums để điểm, số lượng và ngày không rung khi đổi', async () => {
    const c = await mount();
    expect(c.querySelector('main')?.className).toContain('tabular-nums');
  });
});

describe('/doi-rac/diem-nhan: tỉnh và ô tìm là bộ lọc cục bộ, không có phản hồi nào của tỉnh cũ để ghi đè', () => {
  it('đổi tỉnh và gõ tìm không gọi lại API; danh sách làm mới về chậm khi đang ở Hà Nội thì vẫn ở Hà Nội, ô tìm còn nguyên', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const r = render(<RecyclePoints />, qc);
    mounted.push(r);
    await flush(10);
    const c = r.container;
    const listCalls = () => state.calls.filter((p) => p.startsWith('/waste/points')).length;
    expect(listCalls()).toBe(1);
    click(byText(c, '[role="tab"]', 'Hà Nội'));
    typeInto(c.querySelector('input[type="search"]'), 'gươm');
    await flush(2);
    expect(listCalls()).toBe(1);
    expect(radios(c).map((x) => x.textContent)).toEqual([expect.stringContaining('Đại lý Hồ Gươm')]);

    let release!: () => void;
    state.pointsGate = new Promise<void>((res) => {
      release = res;
    });
    const HN2 = makeWastePoint({ id: 'pt-hn2', name: 'Đại lý Gươm Vàng', provinceCode: '01', provinceName: 'Hà Nội', communeName: 'Phường Hàng Bạc' });
    state.points = [HCM, HCM2, HN, HN2];
    await act(async () => {
      void qc.invalidateQueries();
    });
    await flush(2);
    expect(listCalls()).toBe(2);
    expect(radios(c)).toHaveLength(1);
    await act(async () => release());
    await flush(6);
    expect(byText(c, '[role="tab"]', 'Hà Nội')?.getAttribute('aria-selected')).toBe('true');
    expect((c.querySelector('input[type="search"]') as HTMLInputElement).value).toBe('gươm');
    expect(radios(c).map((x) => x.textContent)).toEqual([expect.stringContaining('Đại lý Hồ Gươm'), expect.stringContaining('Đại lý Gươm Vàng')]);
    expect(listCalls()).toBe(2);
  });

  it('chưa có điểm nào: một câu, lối về Đổi rác, không còn thanh "Chọn điểm này"', async () => {
    state.points = [];
    const c = await mount();
    expect(c.textContent).toContain('Chưa có điểm nhận nào');
    expect(c.querySelector('a[href="/doi-rac"][class*="bg-forest-600"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="sticky-bar"]')).toBeNull();
  });
});
