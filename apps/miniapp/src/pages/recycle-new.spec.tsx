import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { WastePointDTO, WastePreviewDTO, WastePreviewRequest } from '@tubutree/shared-types';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  openSnackbar: vi.fn(),
  keySeq: 0,
  params: {} as Record<string, string>,
  location: { pathname: '/recycle/new', search: '', state: null as unknown },
  auth: { status: 'authenticated' as 'idle' | 'loading' | 'authenticated' | 'error' },
  login: vi.fn(),
  ensurePhone: vi.fn(),
  publicConfig: { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } } as {
    isLoaded: boolean;
    waste: { enabled: boolean; dropoff: boolean; mailin: boolean; pickup: boolean };
    returnPackagingNudgeEnabled?: boolean;
  },
  getWasteMe: vi.fn(),
  getReturnPackaging: vi.fn(),
  getWasteRules: vi.fn(),
  getWastePoints: vi.fn(),
  getNearbyWastePoints: vi.fn(),
  previewWaste: vi.fn(),
  createWasteRequest: vi.fn(),
  invalidate: vi.fn(),
  getLoyaltyRewards: vi.fn(),
  getProvinces: vi.fn(),
  requestZaloLocation: vi.fn(),
  getZaloAccessToken: vi.fn(),
}));

vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  Sheet: ({ visible, children }: { visible: boolean; children: ReactNode }) => (visible ? <div data-testid="zaui-sheet">{children}</div> : null),
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
  useParams: () => mocks.params,
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/api', async (orig) => ({
  ...(await orig<object>()),
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'lỗi'),
  getLoadErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'lỗi'),
  isNotFoundError: (e: unknown) => (e as { status?: number } | null)?.status === 404,
}));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel?: (s: unknown) => unknown) => {
    const state = { status: mocks.auth.status, login: mocks.login, ensurePhone: mocks.ensurePhone };
    return sel ? sel(state) : state;
  },
}));
vi.mock('../utils/idempotency', () => ({ newIdempotencyKey: () => `key-${++mocks.keySeq}` }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => mocks.publicConfig }));
vi.mock('../services/waste-api', async (orig) => ({
  ...(await orig<object>()),
  getWasteMe: mocks.getWasteMe,
  getReturnPackaging: mocks.getReturnPackaging,
  getWasteRules: mocks.getWasteRules,
  getWastePoints: mocks.getWastePoints,
  getNearbyWastePoints: mocks.getNearbyWastePoints,
  previewWaste: mocks.previewWaste,
  createWasteRequest: mocks.createWasteRequest,
  invalidateAfterWasteWrite: mocks.invalidate,
}));
vi.mock('../utils/waste-labels', async (o) => ({ ...(await o<object>()), PREVIEW_DEBOUNCE_MS: 0 }));
vi.mock('../services/account-api', () => ({ getLoyaltyRewards: mocks.getLoyaltyRewards }));
vi.mock('../services/geo-api', () => ({ getProvinces: mocks.getProvinces }));
vi.mock('../services/zmp-bridge', () => ({ requestZaloLocation: mocks.requestZaloLocation, getZaloAccessToken: mocks.getZaloAccessToken }));

import RecycleNewPage, { toLineInputs, type WasteWizardDraft } from './recycle-new';
import { ITEM_BATTERY, ITEM_CARTON, ITEM_MILK, makeWasteMe, makeWastePoint, makeRewardCatalog, makeRequestDetail } from '../services/waste-test-fixtures';
import { describeNested, findNestedInteractive } from '../components/ui/nested-interactive';
import { HttpError } from '../services/http';
import { LOCK_REFRESH_WAIT_MS } from '../utils/settle-within';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={qc}>
      <RecycleNewPage />
    </QueryClientProvider>,
  );
  return { ...utils, qc, invalidate };
}

const preview = (over: Partial<WastePreviewDTO> = {}): WastePreviewDTO => ({ estimatedPoints: 6000, estimatedDrops: 0, estimatedGrams: null, pointsValueVnd: 6000, blocks: [], feeEstimate: null, itemCaps: [], pointsMonthRemaining: 190_000, ...over });
const DRAFT: WasteWizardDraft = { lines: { 'item-carton': 5, 'item-milk': 5 }, method: null, pointId: null, pickedPoint: null, provinceCode: null, nearby: null };
const atStep2 = (draft: WasteWizardDraft = DRAFT) => { mocks.location.search = '?step=method'; mocks.location.state = { draft }; };
const FEE = { zoneName: 'Miền Bắc', provinceCode: '01', provinceName: 'Hà Nội', low: 30000, high: 45000 };

/** Điều kiện nhận từng món (chỉ kho nhận, chuẩn bị, trần tháng/ngày) nằm trong sheet "ⓘ Thể lệ" của bước chọn món (w62-01). */
async function itemRules(name: string): Promise<HTMLElement> {
  if (!screen.queryByTestId('waste-rules-items')) fireEvent.click(await screen.findByRole('button', { name: 'Thể lệ' }));
  const list = await screen.findByTestId('waste-rules-items');
  return within(list).getByText(name).closest('li') as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.keySeq = 0;
  mocks.location.search = ''; mocks.location.state = null;
  mocks.publicConfig.waste = { enabled: true, dropoff: true, mailin: true, pickup: true };
  delete mocks.publicConfig.returnPackagingNudgeEnabled;
  mocks.getWasteMe.mockResolvedValue(makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true } }));
  mocks.getWasteRules.mockResolvedValue({ text: 'Thể lệ' });
  mocks.getWastePoints.mockResolvedValue([makeWastePoint()]);
  mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '79', provinceName: 'TP.HCM', low: 20000, high: 25000 }, estimatedPoints: 30_000, pointsValueVnd: 30000 } : {}));
  mocks.getLoyaltyRewards.mockResolvedValue(makeRewardCatalog({ redeemablePoints: 14_000 }));
  mocks.requestZaloLocation.mockResolvedValue(null);
  mocks.getProvinces.mockResolvedValue([{ code: '01', name: 'Hà Nội' }, { code: '79', name: 'TP.HCM' }]);
});

describe('bước 1: chọn món (§4.2)', () => {
  it('món chỉ mang tới (pin): trần ngày đã bớt thì thẻ có một dòng "Hôm nay còn…"; câu trần nằm trong sheet ⓘ Thể lệ', async () => {
    const pin = { ...ITEM_BATTERY, status: 'ACTIVE' as const, hazardous: true, dailyCapQty: 20, monthlyCapQty: 50, monthRemainingQty: 50, dayRemainingQty: 12 };
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true }, items: [ITEM_CARTON, pin] }));
    renderPage();
    const card = (await screen.findByText('Pin đã dùng')).closest('[data-item]') as HTMLElement;
    expect(within(card).getByText('Hôm nay còn nhận được 12 viên (tối đa 20 viên mỗi ngày)')).toBeInTheDocument();
    expect(within(card).queryByText(/Mỗi ngày mang tới/)).toBeNull();
    expect(within(await itemRules('Pin đã dùng')).getByText(/Mỗi ngày mang tới điểm nhận tối đa 20 viên/)).toBeInTheDocument();
    expect(within(await itemRules('Thùng carton')).getByText(/Mỗi ngày mang tới điểm nhận tối đa 10 thùng/)).toBeInTheDocument();
  });
  it('thẻ món chỉ còn hình, tên, tỉ lệ và bộ đếm; câu trần nằm trong sheet ⓘ Thể lệ; món sắp nhận không có bộ đếm', async () => {
    renderPage();
    const carton = (await screen.findByText('Thùng carton')).closest('[data-item]') as HTMLElement;
    expect(within(carton).getByText('1 thùng = 1.000 điểm')).toBeInTheDocument();
    expect(within(carton).queryByText(/Tối đa 20 thùng mỗi tháng/)).toBeNull();
    expect(carton.querySelector('[data-item-media] img, [data-item-media] svg')).not.toBeNull();
    const battery = screen.getByText('Pin đã dùng').closest('[data-item]') as HTMLElement;
    expect(within(battery).queryByRole('button', { name: 'Tăng số lượng' })).toBeNull();
    expect(within(battery).getByText('Sắp nhận')).toBeInTheDocument();
    expect(within(battery).queryByText('Đợt này Tubu chưa nhận pin')).toBeNull();
    expect(battery.style.opacity).toBe('');
    expect(battery).toHaveAttribute('aria-disabled', 'true');
    expect(carton.style.opacity).toBe('');
    expect(carton).not.toHaveAttribute('aria-disabled');
    expect(within(await itemRules('Thùng carton')).getByText('Tối đa 20 thùng mỗi tháng. Mỗi ngày mang tới điểm nhận tối đa 10 thùng')).toBeInTheDocument();
    expect(within(await itemRules('Pin đã dùng')).getByText('Đợt này Tubu chưa nhận pin')).toBeInTheDocument();
  });
  it('toLineInputs bỏ số lượng 0 và xếp theo itemId', () => {
    expect(toLineInputs({ 'item-milk': 2, 'item-carton': 0, 'item-battery': 1 })).toEqual([{ itemId: 'item-battery', declaredQty: 1 }, { itemId: 'item-milk', declaredQty: 2 }]);
  });
  it('bộ đếm kẹp theo phần trần tháng còn lại; món nhóm có "thêm N vỏ nữa được +1.000 điểm"', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ items: [{ ...ITEM_CARTON, monthRemainingQty: 1 }, ITEM_MILK] }));
    renderPage();
    const carton = (await screen.findByText('Thùng carton')).closest('[data-item]') as HTMLElement;
    fireEvent.click(within(carton).getByRole('button', { name: 'Tăng số lượng' }));
    expect(within(carton).getByRole('button', { name: 'Tăng số lượng' })).toHaveAttribute('aria-disabled', 'true');
    const milk = screen.getByText('Vỏ hộp sữa').closest('[data-item]') as HTMLElement;
    fireEvent.click(within(milk).getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(within(milk).getByRole('button', { name: 'Tăng số lượng' }));
    expect(within(milk).getByText('thêm 3 vỏ nữa được +1.000 điểm')).toBeInTheDocument();
    expect(within(milk).getByTestId('progress-fill')).toHaveStyle({ width: '40%' });
  });
  it('trần tháng đã bớt hoặc hết: thẻ món nói lý do dưới câu trần', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ items: [{ ...ITEM_CARTON, monthRemainingQty: 3 }, { ...ITEM_MILK, monthRemainingQty: 0 }] }));
    renderPage();
    const carton = (await screen.findByText('Thùng carton')).closest('[data-item]') as HTMLElement;
    expect(within(carton).getByText('Tháng này còn 3 thùng')).toBeInTheDocument();
    const milk = screen.getByText('Vỏ hộp sữa').closest('[data-item]') as HTMLElement;
    expect(within(milk).getByText('Tháng này bạn đã đủ trần cho món này')).toBeInTheDocument();
  });
  it('trần tháng còn nguyên: không có dòng "Tháng này còn"', async () => {
    renderPage();
    await screen.findByText('Thùng carton');
    expect(screen.queryByText(/Tháng này còn/)).toBeNull();
  });
  it('thanh dính đáy: điểm ước tính từ /waste/preview, quy ra tiền, câu so với quà kế tiếp; một lần gọi cho nhiều lần bấm nhanh', async () => {
    renderPage();
    const carton = (await screen.findByText('Thùng carton')).closest('[data-item]') as HTMLElement;
    const plus = within(carton).getByRole('button', { name: 'Tăng số lượng' });
    fireEvent.click(plus); fireEvent.click(plus); fireEvent.click(plus);
    await waitFor(() => expect(mocks.previewWaste).toHaveBeenCalledTimes(1));
    expect(mocks.previewWaste).toHaveBeenCalledWith({ lines: [{ itemId: 'item-carton', declaredQty: 3 }] });
    expect(await screen.findByText('Điểm tạm tính 6.000 điểm')).toBeInTheDocument();
    expect(screen.getByText('Chỉ cộng khi kho Tubu xác nhận')).toBeInTheDocument();
    expect(screen.getByText(/6\.000đ/)).toBeInTheDocument();
    // redeemablePoints 14.000 + 6.000 ước tính = 20.000 → Miễn phí vận chuyển (20.000) đã đủ, quà kế tiếp là Gói hạt giống Tubu (25.000)
    expect(screen.getByText('Còn 5.000 điểm tới Gói hạt giống Tubu')).toBeInTheDocument();
  });
  it('trần tháng chạm ở bước 1 → thanh dính đáy hiện lời khoá thay cho ước tính, "Tiếp tục" khoá; trong trần thì ước tính và mở khoá', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.lines[0]?.declaredQty === 3
      ? { estimatedPoints: 70_000, pointsValueVnd: 70_000, blocks: [{ code: 'POINTS_MONTH_CAP', pointsRemaining: 60_000 }] }
      : b.lines[0]?.declaredQty === 2
        ? { blocks: [{ code: 'ITEM_MONTH_CAP', itemId: 'item-carton' }], itemCaps: [{ itemId: 'item-carton', monthRemainingQty: 1, dayRemainingQty: null }] }
        : {}));
    renderPage();
    const carton = (await screen.findByText('Thùng carton')).closest('[data-item]') as HTMLElement;
    const plus = within(carton).getByRole('button', { name: 'Tăng số lượng' });
    fireEvent.click(plus);
    expect(await screen.findByText('Điểm tạm tính 6.000 điểm')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).not.toBeDisabled();
    fireEvent.click(plus);
    expect(await screen.findByText('Tháng này Thùng carton còn 1 thùng')).toBeInTheDocument();
    expect(screen.queryByText(/Điểm tạm tính/)).toBeNull();
    expect(screen.queryByText(/Còn .* tới/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
    fireEvent.click(plus);
    expect(await screen.findByText('Tháng này bạn còn 60.000 điểm trong trần tháng')).toBeInTheDocument();
    expect(screen.queryByText(/Điểm tạm tính/)).toBeNull();
    expect(screen.queryByText(/Dùng như/)).toBeNull();
    expect(screen.queryByText(/Còn .* tới/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
  });
  it('"Tiếp tục" khoá cả lúc ước tính cũ chưa kịp thay (chờ debounce, đang tải), mở lại khi ước tính mới không khoá', async () => {
    let release: (v: WastePreviewDTO) => void = () => undefined;
    mocks.previewWaste.mockImplementation((b: WastePreviewRequest) => (b.lines[0]?.declaredQty === 2
      ? new Promise<WastePreviewDTO>((res) => { release = res; })
      : Promise.resolve(preview())));
    renderPage();
    const carton = (await screen.findByText('Thùng carton')).closest('[data-item]') as HTMLElement;
    const plus = within(carton).getByRole('button', { name: 'Tăng số lượng' });
    fireEvent.click(plus);
    expect(await screen.findByText('Điểm tạm tính 6.000 điểm')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).not.toBeDisabled();
    fireEvent.click(plus);
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
    await waitFor(() => expect(mocks.previewWaste).toHaveBeenCalledWith({ lines: [{ itemId: 'item-carton', declaredQty: 2 }] }));
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
    release(preview({ blocks: [{ code: 'ITEM_MONTH_CAP', itemId: 'item-carton' }], itemCaps: [{ itemId: 'item-carton', monthRemainingQty: 1, dayRemainingQty: null }] }));
    expect(await screen.findByText('Tháng này Thùng carton còn 1 thùng')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
    fireEvent.click(within(carton).getByRole('button', { name: 'Giảm số lượng' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tiếp tục' })).not.toBeDisabled());
  });
  it('ước tính lỗi thì "Tiếp tục" vẫn mở (không đang tải, khoá khớp)', async () => {
    mocks.previewWaste.mockRejectedValue(new Error('Mất kết nối'));
    renderPage();
    const carton = (await screen.findByText('Thùng carton')).closest('[data-item]') as HTMLElement;
    fireEvent.click(within(carton).getByRole('button', { name: 'Tăng số lượng' }));
    await waitFor(() => expect(mocks.previewWaste).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tiếp tục' })).not.toBeDisabled());
  });
  it('"Tiếp tục" khoá khi chưa chọn món; bấm → lưu nháp vào mục hiện tại rồi đẩy ?step=method', async () => {
    renderPage();
    const next = await screen.findByRole('button', { name: 'Tiếp tục' });
    expect(next).toBeDisabled();
    const carton = screen.getByText('Thùng carton').closest('[data-item]') as HTMLElement;
    fireEvent.click(within(carton).getByRole('button', { name: 'Tăng số lượng' }));
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    const draft = { ...DRAFT, lines: { 'item-carton': 1 } };
    const stamped = { draft: expect.objectContaining({ ...draft, sid: expect.any(String) }) };
    expect(mocks.navigate.mock.calls).toEqual([
      ['/recycle/new', { replace: true, state: stamped }],
      ['/recycle/new?step=method', { state: stamped }],
    ]);
    const sids = mocks.navigate.mock.calls.map((c) => (c[1] as { state: { draft: WasteWizardDraft } }).state.draft.sid);
    expect(sids[0]).toBe(sids[1]);
  });
  it('W180: mở với ?method=PICKUP (thẻ ở chi tiết đơn đã giao) → nháp mang sẵn PICKUP sang bước 2, không tự chọn điểm nhận', async () => {
    mocks.location.search = '?method=PICKUP';
    renderPage();
    const next = await screen.findByRole('button', { name: 'Tiếp tục' });
    const carton = screen.getByText('Thùng carton').closest('[data-item]') as HTMLElement;
    fireEvent.click(within(carton).getByRole('button', { name: 'Tăng số lượng' }));
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/new?step=method', { state: { draft: expect.objectContaining({ method: 'PICKUP', lines: { 'item-carton': 1 } }) } });
  });
  it('?from=<mã đơn> (thẻ bao bì ở chi tiết đơn): điền sẵn số lượng bao bì của đơn, kẹp theo trần còn lại, rồi mang sang bước 2', async () => {
    mocks.publicConfig.returnPackagingNudgeEnabled = true;
    mocks.location.search = '?method=PICKUP&from=TT100';
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true }, items: [{ ...ITEM_CARTON, monthRemainingQty: 3 }, ITEM_MILK] }));
    mocks.getReturnPackaging.mockResolvedValue({
      suggestion: {
        orderCodes: ['TT100'],
        lines: [
          { itemId: 'item-carton', code: 'CARTON', name: 'Thùng carton', unitLabel: 'thùng', qty: 5, unitsPerPoint: 1, pointsPerGroup: 1000 },
          { itemId: 'item-gone', code: 'TUBU_BOTTLE', name: 'Vỏ chai', unitLabel: 'vỏ', qty: 2, unitsPerPoint: 1, pointsPerGroup: 1000 },
        ],
        estimatedPoints: 7000,
        minPoints: 3000,
      },
    });
    renderPage();
    const next = await screen.findByRole('button', { name: 'Tiếp tục' });
    await waitFor(() => expect(next).toBeEnabled());
    expect(mocks.getReturnPackaging).toHaveBeenCalledWith('TT100');
    fireEvent.click(next);
    expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/new?step=method', { state: { draft: expect.objectContaining({ method: 'PICKUP', lines: { 'item-carton': 3 } }) } });
  });
  it('?from= khi cờ tắt hoặc mã đơn sai dạng: không gọi API bao bì, nháp trống như cũ', async () => {
    mocks.location.search = '?method=PICKUP&from=TT100';
    renderPage();
    await screen.findByRole('button', { name: 'Tiếp tục' });
    mocks.publicConfig.returnPackagingNudgeEnabled = true;
    mocks.location.search = '?method=PICKUP&from=../x';
    renderPage();
    await new Promise((r) => setTimeout(r, 30));
    expect(mocks.getReturnPackaging).not.toHaveBeenCalled();
  });
  it('W180: ?method= khác PICKUP (kể cả cách giao hợp lệ khác) bị bỏ, nháp vẫn chưa chọn cách giao', async () => {
    mocks.location.search = '?method=MAIL_IN';
    renderPage();
    const next = await screen.findByRole('button', { name: 'Tiếp tục' });
    const carton = screen.getByText('Thùng carton').closest('[data-item]') as HTMLElement;
    fireEvent.click(within(carton).getByRole('button', { name: 'Tăng số lượng' }));
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/new?step=method', { state: { draft: expect.objectContaining({ method: null }) } });
  });
  it('chương trình tắt, chưa đủ điều kiện hoặc bị khoá → về /recycle', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ blocked: true }));
    renderPage();
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/recycle', { replace: true }));
  });
  it('W179-B: đã có đủ 2 yêu cầu mở → chặn sớm bằng 1 thông báo và 1 nút "Xem yêu cầu đang mở" dẫn tới /recycle/requests', async () => {
    mocks.getWasteMe.mockResolvedValue(
      makeWasteMe({
        thresholds: { mailinMinPoints: 15_000, pickupMinPoints: 10_000, maxOpenRequests: 2 },
        openRequests: [
          { id: 'r1', code: 'TR-1', method: 'DROP_OFF', status: 'OPEN', pointName: 'Kho', estimatedPoints: 3000, pointsAwarded: null, orderCode: null, closeReason: null, expiresAt: null, createdAt: '2026-10-20T00:00:00Z', lines: [] },
          { id: 'r2', code: 'TR-2', method: 'MAIL_IN', status: 'IN_TRANSIT', pointName: 'Kho', estimatedPoints: 4000, pointsAwarded: null, orderCode: null, closeReason: null, expiresAt: null, createdAt: '2026-10-21T00:00:00Z', lines: [] },
        ],
      }),
    );
    renderPage();
    expect(await screen.findByTestId('waste-max-open-notice')).toHaveTextContent(
      'Bạn đang có 2 yêu cầu đổi rác chưa xong. Xong hoặc huỷ bớt rồi tạo mới nhé.',
    );
    const cta = screen.getByRole('button', { name: 'Xem yêu cầu đang mở' });
    fireEvent.click(cta);
    expect(mocks.navigate).toHaveBeenCalledWith('/recycle/requests');
  });
});

describe('bước 2: chọn cách giao (§4.3)', () => {
  it('?step=method mà không có nháp → về bước 1', async () => {
    mocks.location.search = '?step=method';
    renderPage();
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/recycle/new', { replace: true }));
  });
  it('không còn cách giao nào đang mở → câu giải thích thay cho nhóm chọn, "Tạo yêu cầu" khoá', async () => {
    mocks.publicConfig.waste = { enabled: true, dropoff: false, mailin: false, pickup: false };
    atStep2();
    renderPage();
    expect(await screen.findByText('Hiện chưa có cách giao nào đang mở, bạn quay lại sau nhé.')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('button', { name: 'Tạo yêu cầu' })).toBeDisabled();
  });
  it('một preview cho mỗi cách có xem trước, đúng thứ tự Mang tới, Thu kèm, Gửi về kho; Shipper lấy tận nhà nằm cuối và không có preview', async () => {
    atStep2();
    renderPage();
    const cards = await screen.findAllByRole('radio');
    expect(cards.map((c) => c.getAttribute('data-method'))).toEqual(['DROP_OFF', 'PICKUP', 'MAIL_IN', 'HOME_PICKUP']);
    await waitFor(() => expect(mocks.previewWaste).toHaveBeenCalledWith(expect.objectContaining({ method: 'MAIL_IN' })));
  });
  it('tỉnh của khách không có điểm nhận → Gửi về kho và Thu kèm lên đầu', async () => {
    mocks.getWastePoints.mockResolvedValue([makeWastePoint({ provinceCode: '01' })]);
    atStep2();
    renderPage();
    await waitFor(async () => expect((await screen.findAllByRole('radio')).map((c) => c.getAttribute('data-method'))).toEqual(['MAIL_IN', 'PICKUP', 'DROP_OFF', 'HOME_PICKUP']));
  });
  it('Gửi về kho: phí là khoảng giá theo bảng niêm yết, gói tối thiểu, dòng giới hạn kiện', async () => {
    atStep2();
    renderPage();
    const mail = await screen.findByRole('radio', { name: /Gửi về kho Tubu HCM/ });
    expect(await within(mail).findByText('Phí ship ước tính từ TP.HCM: 20.000đ – 25.000đ, ước tính theo bảng giá niêm yết')).toBeInTheDocument();
    expect(within(mail).getByText('Gói tối thiểu 15.000 điểm')).toBeInTheDocument();
    expect(within(mail.parentElement as HTMLElement).getByText('Mỗi kiện tối đa 10 kg, cạnh dài tối đa 60 cm. Hàng gửi về kho không hoàn lại. Kiện còn cước phải trả khi nhận bị kho từ chối ngay ở cửa.')).toBeInTheDocument();
    expect(screen.getByText('Mỗi kiện tối đa 10 kg, cạnh dài tối đa 60 cm.')).toBeInTheDocument();
    expect(screen.getAllByText(/Kiện còn cước phải trả khi nhận/)).toHaveLength(1);
  });
  it('giá trị điểm có thể thấp hơn phí (so với mức cao) → cảnh báo + lối thay thế đang bật', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'MAIL_IN' ? { feeEstimate: FEE, estimatedPoints: 40_000, pointsValueVnd: 40000 } : {}));
    atStep2();
    renderPage();
    expect(await screen.findByText('Phí ship có thể cao hơn giá trị điểm bạn nhận được')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chọn Mang tới điểm nhận' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chọn Thu kèm đơn mua' })).toBeInTheDocument();
  });
  it('dưới ngưỡng gửi kho → thẻ khoá với "Cần thêm N điểm"; MAX_OPEN khoá mọi thẻ', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview({ blocks: b.method === 'MAIL_IN' ? [{ code: 'BELOW_MIN', missingPoints: 6000 }, { code: 'MAX_OPEN', openCount: 3 }] : [{ code: 'MAX_OPEN', openCount: 3 }] }));
    atStep2();
    renderPage();
    expect(await screen.findByText('Cần thêm 6.000 điểm')).toBeInTheDocument();
    // Thẻ Shipper lấy tận nhà không có preview: lý do chặn của nó đến từ báo phí riêng, nên không nằm trong phép kiểm khoá này.
    await waitFor(() => expect(screen.getAllByRole('radio').filter((r) => r.getAttribute('data-method') !== 'HOME_PICKUP').every((r) => r.getAttribute('aria-disabled') === 'true')).toBe(true));
    expect(screen.getAllByText('Bạn đang có 3 yêu cầu chưa xong').length).toBeGreaterThan(0);
  });
  it('ITEM_DROPOFF_ONLY: thẻ Gửi về kho và Thu kèm đơn khoá kèm lý do, thẻ Mang tới điểm nhận vẫn chọn được', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'PICKUP' || b.method === 'MAIL_IN' ? { blocks: [{ code: 'ITEM_DROPOFF_ONLY', itemId: 'item-carton' }] } : {}));
    atStep2();
    renderPage();
    const pickup = await screen.findByRole('radio', { name: /Thu kèm đơn/ });
    const mail = await screen.findByRole('radio', { name: /Gửi về kho/ });
    expect(await within(pickup).findByText(/không gửi qua đường vận chuyển, chỉ mang tới điểm nhận được/)).toBeInTheDocument();
    expect(within(mail).getByText(/không gửi qua đường vận chuyển, chỉ mang tới điểm nhận được/)).toBeInTheDocument();
    expect(pickup.getAttribute('aria-disabled')).toBe('true');
    expect(mail.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('radio', { name: /Mang tới điểm nhận/ }).getAttribute('aria-disabled')).not.toBe('true');
  });
  it('MONTH_CAP_FOR_MIN: thẻ Thu kèm đơn nói gói thu kèm đơn, thẻ Gửi về kho nói gói gửi kho', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'PICKUP' || b.method === 'MAIL_IN' ? { blocks: [{ code: 'MONTH_CAP_FOR_MIN', pointsRemaining: 5_000 }] } : {}));
    atStep2();
    renderPage();
    const pickup = await screen.findByRole('radio', { name: /Thu kèm đơn/ });
    const mail = await screen.findByRole('radio', { name: /Gửi về kho/ });
    expect(await within(pickup).findByText('Tháng này bạn không còn đủ trần cho một gói thu kèm đơn')).toBeInTheDocument();
    expect(within(mail).getByText('Tháng này bạn không còn đủ trần cho một gói gửi kho')).toBeInTheDocument();
    expect(within(pickup).queryByText(/gói gửi kho/)).toBeNull();
  });
  describe('tỉnh cũ chung mã sau sáp nhập (dữ liệu Pancake thật)', () => {
    const MERGED = [
      { code: '84_VN129', name: 'Bà Rịa-Vũng Tàu' },
      { code: '84_VN129', name: 'Bình Dương' },
      { code: '84_VN129', name: 'Hồ Chí Minh' },
    ];
    it('chọn Hồ Chí Minh: ô chọn giữ Hồ Chí Minh, dòng phí ghi "từ Hồ Chí Minh" dù máy chủ trả tên khác cùng mã', async () => {
      mocks.getProvinces.mockResolvedValue(MERGED);
      mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => {
        if (b.method !== 'MAIL_IN') return preview();
        return preview(b.provinceCode ? { feeEstimate: { ...FEE, provinceCode: '84_VN129', provinceName: 'Bà Rịa-Vũng Tàu' } } : { blocks: [{ code: 'NEED_PROVINCE' }] });
      });
      atStep2();
      renderPage();
      fireEvent.click(await screen.findByRole('radio', { name: /Gửi về kho/ }));
      const select = (await screen.findByRole('combobox', { name: 'Chọn tỉnh để ước tính phí ship' })) as HTMLSelectElement;
      expect(new Set(Array.from(select.options).map((o) => o.value)).size).toBe(select.options.length);
      fireEvent.change(select, { target: { value: '84_VN129|Hồ Chí Minh' } });
      await waitFor(() => expect(mocks.previewWaste).toHaveBeenCalledWith(expect.objectContaining({ method: 'MAIL_IN', provinceCode: '84_VN129' })));
      expect(await screen.findByText(/Phí ship ước tính từ Hồ Chí Minh:/)).toBeInTheDocument();
      expect((screen.getByRole('combobox', { name: 'Chọn tỉnh để ước tính phí ship' }) as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Hồ Chí Minh');
    });
    it('nháp cũ chỉ có mã tỉnh chung (chưa có tên): dòng phí không ghi tên tỉnh đoán, ô chọn để khách chọn lại', async () => {
      mocks.getProvinces.mockResolvedValue(MERGED);
      mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '84_VN129', provinceName: 'Bà Rịa-Vũng Tàu' } } : {}));
      atStep2({ ...DRAFT, method: 'MAIL_IN', provinceCode: '84_VN129' });
      renderPage();
      expect((await screen.findByText(/^Phí ship ước tính: /)).textContent).not.toContain('Bà Rịa-Vũng Tàu');
      expect(screen.queryByText(/Phí ship ước tính từ/)).toBeNull();
      expect((screen.getByRole('combobox', { name: 'Chọn tỉnh để ước tính phí ship' }) as HTMLSelectElement).value).toBe('');
    });
    it('chưa chọn tỉnh, máy chủ lấy tỉnh từ địa chỉ mặc định Hồ Chí Minh: dòng phí ghi "từ Hồ Chí Minh", không phải dòng đầu cùng mã', async () => {
      mocks.getProvinces.mockResolvedValue(MERGED);
      mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '84_VN129', provinceName: 'Hồ Chí Minh' } } : {}));
      atStep2();
      renderPage();
      fireEvent.click(await screen.findByRole('radio', { name: /Gửi về kho/ }));
      expect(await screen.findByText(/Phí ship ước tính từ Hồ Chí Minh:/)).toBeInTheDocument();
      expect(screen.queryByText(/Bà Rịa-Vũng Tàu/)).toBeNull();
    });
  });

  it('phí ship ước tính ghi tên tỉnh từ danh sách, không ghi mã tỉnh', async () => {
    mocks.getProvinces.mockResolvedValue([{ code: '48', name: 'Đà Nẵng' }]);
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '48', provinceName: '48' } } : {}));
    atStep2();
    renderPage();
    fireEvent.click(await screen.findByRole('radio', { name: /Gửi về kho/ }));
    expect(await screen.findByText(/Phí ship ước tính từ Đà Nẵng:/)).toBeInTheDocument();
    expect(screen.queryByText(/từ 48:/)).toBeNull();
  });
  it('danh sách tỉnh không tải được: phí ship ước tính bỏ cụm tên tỉnh thay vì in mã tỉnh', async () => {
    mocks.getProvinces.mockRejectedValue(new Error('offline'));
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'MAIL_IN' ? { feeEstimate: { ...FEE, provinceCode: '48', provinceName: '48' } } : {}));
    atStep2();
    renderPage();
    fireEvent.click(await screen.findByRole('radio', { name: /Gửi về kho/ }));
    expect(await screen.findByText('Phí ship ước tính: 30.000đ – 45.000đ, ước tính theo bảng giá niêm yết')).toBeInTheDocument();
    expect(screen.queryByText(/từ 48/)).toBeNull();
  });
  it('NEED_PROVINCE → ô chọn tỉnh trên thẻ Gửi về kho; chọn → preview lại với provinceCode', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'MAIL_IN' && !b.provinceCode ? { blocks: [{ code: 'NEED_PROVINCE' }] } : {}));
    atStep2();
    renderPage();
    fireEvent.click(await screen.findByRole('radio', { name: /Gửi về kho/ }));
    const select = await screen.findByRole('combobox', { name: 'Chọn tỉnh để ước tính phí ship' });
    fireEvent.change(select, { target: { value: '01|Hà Nội' } });
    await waitFor(() => expect(mocks.previewWaste).toHaveBeenCalledWith(expect.objectContaining({ method: 'MAIL_IN', provinceCode: '01' })));
  });
  it('đổi tỉnh ở thẻ Gửi về kho: thẻ khoá giữ chỗ trong lúc xem trước mới chưa về', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => {
      if (b.method === 'DROP_OFF') return preview({ blocks: [{ code: 'MAX_OPEN', openCount: 3 }] });
      if (b.method === 'MAIL_IN' && !b.provinceCode) return preview({ blocks: [{ code: 'NEED_PROVINCE' }] });
      if (b.method === 'MAIL_IN') return new Promise<never>(() => {});
      return preview();
    });
    mocks.getWastePoints.mockResolvedValue([makeWastePoint({ provinceCode: '01' })]);
    atStep2();
    renderPage();
    const order = async () => (await screen.findAllByRole('radio')).map((c) => c.getAttribute('data-method'));
    await waitFor(async () => expect(await order()).toEqual(['PICKUP', 'MAIL_IN', 'DROP_OFF', 'HOME_PICKUP']));
    fireEvent.click(await screen.findByRole('radio', { name: /Gửi về kho/ }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Chọn tỉnh để ước tính phí ship' }), { target: { value: '01|Hà Nội' } });
    await waitFor(() => expect(mocks.previewWaste).toHaveBeenCalledWith(expect.objectContaining({ method: 'MAIL_IN', provinceCode: '01' })));
    expect(await order()).toEqual(['PICKUP', 'MAIL_IN', 'DROP_OFF', 'HOME_PICKUP']);
  });
  it('chưa chọn Gửi về kho: không có ô chọn tỉnh và không có lời nhắc chọn tỉnh; chọn xong thì lời nhắc không dùng màu lỗi', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview(b.method === 'MAIL_IN' && !b.provinceCode ? { blocks: [{ code: 'NEED_PROVINCE' }] } : {}));
    atStep2();
    renderPage();
    const mail = await screen.findByRole('radio', { name: /Gửi về kho/ });
    await waitFor(() => expect(mocks.previewWaste).toHaveBeenCalledWith(expect.objectContaining({ method: 'MAIL_IN' })));
    expect(screen.queryByRole('combobox', { name: 'Chọn tỉnh để ước tính phí ship' })).toBeNull();
    expect(within(mail).queryByText('Chọn tỉnh để ước tính phí ship')).toBeNull();
    fireEvent.click(mail);
    const prompt = await within(await screen.findByRole('radio', { name: /Gửi về kho/ })).findByText('Chọn tỉnh để ước tính phí ship');
    expect(prompt.style.color).toBe('var(--color-text-secondary)');
  });
  it('thẻ khoá: chỉ phần tên, mô tả và ước tính bị làm mờ; lý do giữ nguyên độ đậm', async () => {
    mocks.previewWaste.mockImplementation(async (b: WastePreviewRequest) => preview({ blocks: b.method === 'MAIL_IN' ? [{ code: 'BELOW_MIN', missingPoints: 6000 }] : [] }));
    atStep2();
    renderPage();
    const reason = await screen.findByText('Cần thêm 6.000 điểm');
    expect(reason.closest('[style*="opacity"]')).toBeNull();
    const card = screen.getByRole('radio', { name: /Gửi về kho/ });
    expect((card.querySelector('[style*="opacity: 0.6"]') as HTMLElement).textContent).toContain('Gửi về kho Tubu HCM');
    expect(card.style.opacity).toBe('');
  });
  it('khoá đường kho → ẩn Gửi về kho và Thu kèm, hiện câu ghim', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ shipLockedAt: '2026-10-01T00:00:00.000Z', laneFlags: { dropoff: true, mailin: true, pickup: true } }));
    atStep2();
    renderPage();
    expect(await screen.findByText('Đường gửi kho và thu kèm đơn đang tạm dừng với tài khoản của bạn, liên hệ CSKH.')).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((c) => c.getAttribute('data-method'))).toEqual(['DROP_OFF']);
  });
  it('có vị trí và điểm gần nhất < 5 km → "Nhanh nhất" ở thẻ Mang tới điểm nhận; token chỉ trong body', async () => {
    mocks.requestZaloLocation.mockResolvedValue({ token: 'loc' });
    mocks.getZaloAccessToken.mockResolvedValue({ accessToken: 'acc', code: 'c' });
    mocks.getNearbyWastePoints.mockResolvedValue([makeWastePoint({ distanceKm: 1.2 })]);
    atStep2();
    renderPage();
    expect(await within(await screen.findByRole('radio', { name: /Mang tới điểm nhận/ })).findByText('Nhanh nhất')).toBeInTheDocument();
    expect(mocks.getNearbyWastePoints).toHaveBeenCalledWith({ locationToken: 'loc', zaloAccessToken: 'acc' });
  });
  it('xin vị trí đúng một lần, sau khi /waste/me về (Mang tới chỉ bật khi đã có me)', async () => {
    mocks.requestZaloLocation.mockResolvedValue({ token: 'loc' });
    mocks.getZaloAccessToken.mockResolvedValue({ accessToken: 'acc', code: 'c' });
    mocks.getNearbyWastePoints.mockResolvedValue([makeWastePoint({ distanceKm: 1.2 })]);
    atStep2();
    renderPage();
    expect(await screen.findByText('Nhanh nhất')).toBeInTheDocument();
    expect(mocks.requestZaloLocation).toHaveBeenCalledTimes(1);
  });
  it('máy chủ không đổi được vị trí (mọi distanceKm null) → coi như thất bại: nháp không giữ danh sách gần', async () => {
    mocks.requestZaloLocation.mockResolvedValue({ token: 'loc' });
    mocks.getZaloAccessToken.mockResolvedValue({ accessToken: 'acc', code: 'c' });
    mocks.getNearbyWastePoints.mockResolvedValue([makeWastePoint()]);
    atStep2();
    renderPage();
    await waitFor(() => expect(mocks.getNearbyWastePoints).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('radio', { name: /Mang tới điểm nhận/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Chọn điểm nhận' }));
    expect(mocks.navigate.mock.lastCall?.[1].state.draft.nearby).toBeNull();
    expect(screen.queryByText('Nhanh nhất')).toBeNull();
  });
  it('vị trí về trễ không xoá cách giao khách vừa chọn', async () => {
    let resolveNearby: (v: WastePointDTO[]) => void = () => {};
    mocks.requestZaloLocation.mockResolvedValue({ token: 'loc' });
    mocks.getZaloAccessToken.mockResolvedValue({ accessToken: 'acc', code: 'c' });
    mocks.getNearbyWastePoints.mockReturnValue(new Promise<WastePointDTO[]>((r) => { resolveNearby = r; }));
    atStep2();
    renderPage();
    await waitFor(() => expect(mocks.getNearbyWastePoints).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('radio', { name: /Mang tới điểm nhận/ }));
    await act(async () => { resolveNearby([makeWastePoint({ distanceKm: 1.2 })]); });
    expect(screen.getByRole('radio', { name: /Mang tới điểm nhận/ })).toHaveAttribute('aria-checked', 'true');
  });
  it('Mang tới điểm nhận: "Chọn điểm nhận" thay mục lịch sử bằng /recycle/points kèm nháp', async () => {
    atStep2();
    renderPage();
    fireEvent.click(await screen.findByRole('radio', { name: /Mang tới điểm nhận/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Chọn điểm nhận' }));
    expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/points', { replace: true, state: { returnTo: '/recycle/new?step=method', draft: { ...DRAFT, method: 'DROP_OFF' }, selectedItemIds: ['item-carton', 'item-milk'] } });
  });
});

describe('tạo yêu cầu (§15.2, §16.1 idempotency)', () => {
  const PICKED = { ...DRAFT, method: 'DROP_OFF' as const, pointId: 'pt-1', pickedPoint: makeWastePoint() };
  it('đồng ý bắt buộc; tạo xong → làm mới khoá, thay mục bằng /recycle/r/:id', async () => {
    mocks.createWasteRequest.mockResolvedValue(makeRequestDetail({ id: 'req-9' }));
    atStep2(PICKED);
    renderPage();
    const create = await screen.findByRole('button', { name: 'Tạo yêu cầu' });
    expect(create).toBeDisabled();
    screen.getByRole('checkbox', { name: 'Tôi đồng ý với Thể lệ Đổi rác và để Tubu Tree xử lý yêu cầu này' }).click();
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    await waitFor(() => expect(mocks.createWasteRequest).toHaveBeenCalledWith({ method: 'DROP_OFF', lines: [{ itemId: 'item-carton', declaredQty: 5 }, { itemId: 'item-milk', declaredQty: 5 }], pointId: 'pt-1', consent: true }, 'key-1'));
    await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/r/req-9', { replace: true }));
    expect(mocks.invalidate).toHaveBeenCalledTimes(1);
  });
  it('tạo xong rồi Back về mục bước 1 giữ nháp đã gửi → không hiện lại số lượng, thay mục bằng /recycle', async () => {
    mocks.createWasteRequest.mockResolvedValue(makeRequestDetail({ id: 'req-9' }));
    const lines = { 'item-carton': 3 };
    const itemsEntry = { draft: { ...DRAFT, lines, sid: 'wizard-1' } };
    atStep2({ ...PICKED, lines, sid: 'wizard-1' });
    const first = renderPage();
    (await screen.findByRole('checkbox', { name: 'Tôi đồng ý với Thể lệ Đổi rác và để Tubu Tree xử lý yêu cầu này' })).click();
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo yêu cầu' }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/r/req-9', { replace: true }));
    first.unmount();
    mocks.navigate.mockClear();

    mocks.location.search = ''; mocks.location.state = itemsEntry;
    renderPage();
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/recycle', { replace: true }));
    expect(screen.queryByText('Thùng carton')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tiếp tục' })).toBeNull();
    expect(mocks.createWasteRequest).toHaveBeenCalledTimes(1);
  });
  it('một lần mở bước 1 mới sau đó với cùng số lượng (phiên khác) không bị coi là đã gửi', async () => {
    mocks.createWasteRequest.mockResolvedValue(makeRequestDetail({ id: 'req-9' }));
    const lines = { 'item-carton': 3 };
    atStep2({ ...PICKED, lines, sid: 'wizard-1' });
    const first = renderPage();
    (await screen.findByRole('checkbox', { name: 'Tôi đồng ý với Thể lệ Đổi rác và để Tubu Tree xử lý yêu cầu này' })).click();
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo yêu cầu' }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/r/req-9', { replace: true }));
    first.unmount();
    mocks.navigate.mockClear();

    mocks.location.search = ''; mocks.location.state = { draft: { ...DRAFT, lines, sid: 'other' } };
    renderPage();
    expect(await screen.findByText('Bước 1/2: Chọn món')).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalledWith('/recycle', expect.anything());
  });
  it('mục bước 1 có nháp chưa từng gửi (về từ chọn điểm hay nạp lại) vẫn hiện nguyên số lượng', async () => {
    mocks.location.search = ''; mocks.location.state = { draft: { ...DRAFT, lines: { 'item-carton': 7 } } };
    renderPage();
    expect(await screen.findByText('Bước 1/2: Chọn món')).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it('lỗi mạng → snackbar câu của máy chủ, bấm lại dùng CÙNG khoá', async () => {
    mocks.createWasteRequest.mockRejectedValueOnce(new Error('Điểm nhận đang tạm ngừng, hãy chọn điểm khác')).mockResolvedValue(makeRequestDetail());
    atStep2(PICKED);
    renderPage();
    (await screen.findByRole('checkbox', { name: 'Tôi đồng ý với Thể lệ Đổi rác và để Tubu Tree xử lý yêu cầu này' })).click();
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo yêu cầu' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Điểm nhận đang tạm ngừng, hãy chọn điểm khác', type: 'error' })));
    fireEvent.click(screen.getByRole('button', { name: 'Tạo yêu cầu' }));
    await waitFor(() => expect(mocks.createWasteRequest).toHaveBeenCalledTimes(2));
    expect(mocks.createWasteRequest.mock.calls.map((c) => c[1])).toEqual(['key-1', 'key-1']);
  });
  it('Gửi về kho cần thêm hai cam kết, và gửi packagingConsent + postagePaidConsent', async () => {
    mocks.createWasteRequest.mockResolvedValue(makeRequestDetail({ method: 'MAIL_IN' }));
    atStep2({ ...DRAFT, method: 'MAIL_IN', lines: { 'item-carton': 20 } });
    renderPage();
    expect(await screen.findByText('Mỗi kiện là một yêu cầu riêng: có nhiều kiện thì tạo nhiều yêu cầu, mỗi kiện một mã TR-.')).toBeInTheDocument();
    (await screen.findByRole('checkbox', { name: 'Tôi đồng ý với Thể lệ Đổi rác và để Tubu Tree xử lý yêu cầu này' })).click();
    const create = screen.getByRole('button', { name: 'Tạo yêu cầu' });
    expect(create).toBeDisabled();
    screen.getByRole('checkbox', { name: 'Tôi đóng gói không lẫn pin, hoá chất, vật nhọn, đồ ướt hoặc bẩn' }).click();
    screen.getByRole('checkbox', { name: 'Tôi đã trả đủ cước gửi, kho từ chối kiện còn cước phải trả khi nhận' }).click();
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    await waitFor(() => expect(mocks.createWasteRequest).toHaveBeenCalledWith({ method: 'MAIL_IN', lines: [{ itemId: 'item-carton', declaredQty: 20 }], consent: true, packagingConsent: true, postagePaidConsent: true }, 'key-1'));
  });
  it('một PageHeader, không lồng nút', async () => {
    atStep2();
    const { container } = renderPage();
    await screen.findAllByRole('radio');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(findNestedInteractive(container).map(describeNested)).toEqual([]);
  });
});

describe('khai món nhanh và báo trước (B-35/B-36/B-82)', () => {
  beforeEach(() => localStorage.clear());
  it('chưa chọn món: dòng lý do dưới nút Tiếp tục', async () => {
    renderPage();
    expect(await screen.findByText('Chọn ít nhất 1 món để tiếp tục')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
  });
  it('+5 cộng nhanh, gõ số trực tiếp, và không vượt trần tháng còn lại', async () => {
    renderPage();
    const carton = (await screen.findByText('Thùng carton')).closest('[data-item]') as HTMLElement;
    fireEvent.click(within(carton).getByRole('button', { name: 'Thêm 5' }));
    const box = within(carton).getByRole('textbox', { name: 'Số lượng' });
    expect(box).toHaveValue('5');
    fireEvent.change(box, { target: { value: '12' } });
    expect(box).toHaveValue('12');
    fireEvent.click(within(carton).getByRole('button', { name: 'Thêm 10' }));
    expect(box).toHaveValue('20');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeEnabled());
  });
  it('món chỉ kho nhận: sheet ⓘ Thể lệ ghi "Chỉ kho TP.HCM nhận" và trần ngày tính theo kho, không theo điểm nhận', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ items: [ITEM_CARTON, { ...ITEM_MILK, warehouseOnly: true, dailyCapQty: 50 }] }));
    renderPage();
    const milk = (await screen.findByText('Vỏ hộp sữa')).closest('[data-item]') as HTMLElement;
    expect(within(milk).queryByText(/mỗi ngày/i)).toBeNull();
    const rules = await itemRules('Vỏ hộp sữa');
    expect(within(rules).getByText('Chỉ kho TP.HCM nhận')).toBeInTheDocument();
    expect(within(rules).queryByText(/điểm nhận/)).toBeNull();
    expect(within(await itemRules('Thùng carton')).queryByText('Chỉ kho TP.HCM nhận')).toBeNull();
  });
  it('bước 2 nói lý do nút Tạo yêu cầu còn khoá theo từng việc còn thiếu', async () => {
    mocks.getWastePoints.mockResolvedValue([makeWastePoint()]);
    atStep2();
    renderPage();
    expect(await screen.findByText('Chọn cách giao để tạo yêu cầu')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('radio', { name: /Mang tới điểm nhận/ }));
    expect(await screen.findByText('Chọn điểm nhận để tạo yêu cầu')).toBeInTheDocument();
  });
  it('có điểm lần trước thì chọn sẵn Mang tới điểm nhận kèm điểm đó, chỉ còn tick đồng ý', async () => {
    const store = new Map<string, string>([['tubu.waste.lastPointId', 'pt-2']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    mocks.getWastePoints.mockResolvedValue([makeWastePoint(), makeWastePoint({ id: 'pt-2', name: 'Đại lý Hai' })]);
    atStep2();
    renderPage();
    expect(await screen.findByText('Đại lý Hai')).toBeInTheDocument();
    expect(screen.getByText('Tick các ô đồng ý ở trên để tạo yêu cầu')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Mang tới điểm nhận/ })).toHaveAttribute('aria-checked', 'true');
    vi.unstubAllGlobals();
  });
  it('không có điểm lần trước và chưa có vị trí thì không chọn sẵn gì', async () => {
    atStep2();
    renderPage();
    await screen.findByRole('radio', { name: /Mang tới điểm nhận/ });
    expect(screen.getByRole('radio', { name: /Mang tới điểm nhận/ })).toHaveAttribute('aria-checked', 'false');
    expect(mocks.requestZaloLocation).toHaveBeenCalledTimes(1);
  });
  it('thể lệ có số phiên bản: gửi kèm consentVersion khách đã đọc, và lưu số đó cùng ô đồng ý khi sang màn Thể lệ', async () => {
    const PICKED = { ...DRAFT, method: 'DROP_OFF' as const, pointId: 'pt-1', pickedPoint: makeWastePoint() };
    mocks.getWasteRules.mockResolvedValue({ text: 'Thể lệ', version: '2026-11-05.2' });
    mocks.createWasteRequest.mockResolvedValue(makeRequestDetail({ id: 'req-9' }));
    atStep2(PICKED);
    renderPage();
    const create = await screen.findByRole('button', { name: 'Tạo yêu cầu' });
    await waitFor(() => expect(mocks.getWasteRules).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đồng ý với Thể lệ/ }));
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    await waitFor(() =>
      expect(mocks.createWasteRequest).toHaveBeenCalledWith(expect.objectContaining({ consent: true, consentVersion: '2026-11-05.2' }), 'key-1'),
    );
  });
  it('ô đồng ý giữ từ phiên bản cũ: bỏ tick, nhắc đọc lại Thể lệ, khoá nút tạo; tick lại thì tạo được', async () => {
    const PICKED = { ...DRAFT, method: 'DROP_OFF' as const, pointId: 'pt-1', pickedPoint: makeWastePoint() };
    mocks.getWasteRules.mockResolvedValue({ text: 'Thể lệ', version: '2026-11-05.2' });
    mocks.location.search = '?step=method';
    mocks.location.state = { draft: PICKED, consents: { consent: true, packaging: false, postage: false, version: '2026-10-17.1' } };
    renderPage();
    const box = await screen.findByRole('checkbox', { name: /Tôi đồng ý với Thể lệ/ });
    await waitFor(() => expect(box).not.toBeChecked());
    expect(screen.getByText('Thể lệ vừa được cập nhật. Bạn đọc lại Thể lệ rồi chọn đồng ý lại nhé.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tạo yêu cầu' })).toBeDisabled();
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo yêu cầu' })).toBeEnabled());
    expect(screen.queryByText(/Thể lệ vừa được cập nhật/)).toBeNull();
  });
  it('tick khi thể lệ chưa tải xong rồi thể lệ về: bỏ tick, không nói thể lệ vừa cập nhật, không gửi được bằng ô tick cũ', async () => {
    const PICKED = { ...DRAFT, method: 'DROP_OFF' as const, pointId: 'pt-1', pickedPoint: makeWastePoint() };
    let release: (v: { text: string; version: string }) => void = () => {};
    mocks.getWasteRules.mockReturnValue(new Promise((r) => { release = r; }));
    atStep2(PICKED);
    renderPage();
    const box = await screen.findByRole('checkbox', { name: /Tôi đồng ý với Thể lệ/ });
    fireEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
    release({ text: 'Thể lệ', version: '2026-11-05.2' });
    await waitFor(() => expect(box).not.toBeChecked());
    expect(screen.queryByText(/Thể lệ vừa được cập nhật/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Tạo yêu cầu' })).toBeDisabled();
    expect(mocks.createWasteRequest).not.toHaveBeenCalled();
  });
  it('máy chủ từ chối vì thể lệ đã đổi: hiện lời từ chối và tải lại phiên bản', async () => {
    const PICKED = { ...DRAFT, method: 'DROP_OFF' as const, pointId: 'pt-1', pickedPoint: makeWastePoint() };
    mocks.getWasteRules.mockResolvedValueOnce({ text: 'Thể lệ', version: '2026-10-17.1' }).mockResolvedValue({ text: 'Thể lệ', version: '2026-11-05.2' });
    mocks.createWasteRequest.mockRejectedValueOnce(new Error('Thể lệ đã được cập nhật. Bạn hãy đọc lại Thể lệ rồi đồng ý lại để tạo yêu cầu'));
    atStep2(PICKED);
    renderPage();
    const create = await screen.findByRole('button', { name: 'Tạo yêu cầu' });
    await waitFor(() => expect(mocks.getWasteRules).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đồng ý với Thể lệ/ }));
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: expect.stringContaining('Thể lệ đã được cập nhật'), type: 'error' }));
    await waitFor(() => expect(mocks.getWasteRules).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Tôi đồng ý với Thể lệ/ })).not.toBeChecked());
    expect(screen.getByRole('button', { name: 'Tạo yêu cầu' })).toBeDisabled();
  });
  it('link Thể lệ cạnh ô đồng ý: lưu nháp đầy đủ và các ô đồng ý vào mục lịch sử rồi mới sang Thể lệ', async () => {
    const draft = { ...DRAFT, method: 'DROP_OFF' as const, pointId: 'pt-1', pickedPoint: makeWastePoint() };
    atStep2(draft);
    renderPage();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Tôi đồng ý với Thể lệ/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Xem Thể lệ' }));
    expect(mocks.navigate.mock.calls.slice(-2)).toEqual([
      ['/recycle/new?step=method', { replace: true, state: { draft, consents: { consent: true, packaging: false, postage: false, version: null } } }],
      ['/recycle/rules'],
    ]);
  });
  it('quay về từ Thể lệ: giữ Gửi về kho và các ô đồng ý dù máy có điểm lần trước', async () => {
    const store = new Map<string, string>([['tubu.waste.lastPointId', 'pt-1']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    mocks.location.search = '?step=method';
    mocks.location.state = { draft: { ...DRAFT, method: 'MAIL_IN', provinceCode: '79' }, consents: { consent: true, packaging: true, postage: false } };
    renderPage();
    const mail = await screen.findByRole('radio', { name: /Gửi về kho/ });
    await waitFor(() => expect(mail).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByRole('radio', { name: /Mang tới điểm nhận/ })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('checkbox', { name: /Tôi đồng ý với Thể lệ/ })).toBeChecked();
    vi.unstubAllGlobals();
  });
  it('không có điểm lần trước, vị trí về sau khi danh sách điểm đã có: chọn sẵn điểm gần nhất', async () => {
    mocks.requestZaloLocation.mockResolvedValue({ token: 'loc' });
    mocks.getZaloAccessToken.mockResolvedValue({ accessToken: 'acc', code: 'c' });
    mocks.getWastePoints.mockResolvedValue([makeWastePoint(), makeWastePoint({ id: 'pt-2', name: 'Đại lý Hai' })]);
    mocks.getNearbyWastePoints.mockResolvedValue([makeWastePoint({ distanceKm: 3 }), makeWastePoint({ id: 'pt-2', name: 'Đại lý Hai', distanceKm: 0.5 })]);
    atStep2();
    renderPage();
    expect(await screen.findByText('Đại lý Hai')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Mang tới điểm nhận/ })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('/recycle/new: Tạo yêu cầu khoá chạm đúp (W73A)', () => {
  const PICKED = { ...DRAFT, method: 'DROP_OFF' as const, pointId: 'pt-1', pickedPoint: makeWastePoint() };
  const deferred = () => {
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const consent = async () => {
    (await screen.findByRole('checkbox', { name: 'Tôi đồng ý với Thể lệ Đổi rác và để Tubu Tree xử lý yêu cầu này' })).click();
    const create = screen.getByRole('button', { name: 'Tạo yêu cầu' });
    await waitFor(() => expect(create).toBeEnabled());
    return create;
  };

  it('chạm đúp "Tạo yêu cầu" trong cùng một khung hình chỉ gửi một yêu cầu', async () => {
    const d = deferred();
    mocks.createWasteRequest.mockReturnValueOnce(d.promise);
    atStep2(PICKED);
    renderPage();
    const create = await consent();
    await act(async () => {
      fireEvent.click(create);
      fireEvent.click(create);
    });
    expect(mocks.createWasteRequest).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve(makeRequestDetail({ id: 'req-9' })));
    await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/r/req-9', { replace: true }));
    expect(mocks.createWasteRequest).toHaveBeenCalledTimes(1);
  });

  it('đang gửi: nút aria-busy; lỗi thì nhả khoá, bấm lại gửi lần hai cùng khoá', async () => {
    const d = deferred();
    mocks.createWasteRequest.mockReturnValueOnce(d.promise).mockResolvedValue(makeRequestDetail());
    atStep2(PICKED);
    renderPage();
    fireEvent.click(await consent());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo yêu cầu' })).toHaveAttribute('aria-busy', 'true'));
    expect(screen.getByRole('button', { name: 'Tạo yêu cầu' })).not.toBeDisabled();
    await act(async () => d.reject(new Error('Máy chủ bận')));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Máy chủ bận', type: 'error' })));
    fireEvent.click(screen.getByRole('button', { name: 'Tạo yêu cầu' }));
    await waitFor(() => expect(mocks.createWasteRequest).toHaveBeenCalledTimes(2));
    expect(mocks.createWasteRequest.mock.calls[1]![1]).toBe(mocks.createWasteRequest.mock.calls[0]![1]);
  });
});

describe('/recycle/new: Tạo yêu cầu bị máy chủ từ chối thì tải lại rồi mới nhả khoá (W110A)', () => {
  const PICKED = { ...DRAFT, method: 'DROP_OFF' as const, pointId: 'pt-1', pickedPoint: makeWastePoint() };
  const serverError = (message: string, status: number) => new HttpError(message, undefined, { status, data: { message } } as never);
  const deferred = () => {
    let resolve!: (v?: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };
  // TanStack báo cache qua setTimeout(0) nên phải đợi một nhịp sau khi lời hứa tải lại xong.
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  const createButton = () => screen.getByRole('button', { name: 'Tạo yêu cầu' });
  const consent = async () => {
    (await screen.findByRole('checkbox', { name: 'Tôi đồng ý với Thể lệ Đổi rác và để Tubu Tree xử lý yêu cầu này' })).click();
    await waitFor(() => expect(createButton()).toBeEnabled());
    return createButton();
  };
  const errorToasts = (text: string) => mocks.openSnackbar.mock.calls.filter((c) => c[0].text === text && c[0].type === 'error');

  /** Dựng trang kèm QueryClient để soi lệnh tải lại; `refresh` trả lời hứa cho từng khoá (không trả thì xong ngay). */
  function renderLive(refresh?: (key: readonly unknown[]) => Promise<unknown> | undefined) {
    const view = renderPage();
    const invalidated: unknown[][] = [];
    view.invalidate.mockImplementation(((filters: { queryKey: readonly unknown[] }) => {
      invalidated.push([...filters.queryKey]);
      return refresh?.(filters.queryKey) ?? Promise.resolve();
    }) as never);
    return { ...view, invalidated };
  }

  it.each([
    ['409 thử lại', 'Bạn thử lại nhé', 409],
    ['400 luật đã đổi', 'Luật đổi rác đã đổi, bạn kiểm tra lại các món nhé', 400],
    ['404 không còn nhận loại này', 'Hiện Tubu không còn nhận loại này', 404],
  ] as const)('bị từ chối %s: báo lỗi đúng một lần, tải lại thể lệ, hồ sơ, ước tính, điểm nhận; khoá giữ tới khi hồ sơ về', async (_label, message, status) => {
    mocks.createWasteRequest.mockRejectedValueOnce(serverError(message, status)).mockResolvedValue(makeRequestDetail({ id: 'req-9' }));
    const refresh = deferred();
    atStep2(PICKED);
    const { invalidated } = renderLive((key) => (key[1] === 'me' ? (refresh.promise as Promise<unknown>) : undefined));
    fireEvent.click(await consent());
    await waitFor(() => expect(errorToasts(message)).toHaveLength(1));
    await waitFor(() =>
      expect(invalidated).toEqual(expect.arrayContaining([['waste', 'rules-version'], ['waste', 'me'], ['waste', 'preview'], ['waste', 'points', null]])),
    );
    // Đã có lời báo lỗi mà hồ sơ chưa về: nút vẫn bận, chạm thêm không gửi lại trên dữ liệu cũ.
    expect(createButton()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(createButton());
    await settle();
    expect(mocks.createWasteRequest).toHaveBeenCalledTimes(1);
    expect(errorToasts(message)).toHaveLength(1);
    await act(async () => refresh.resolve());
    await settle();
    await waitFor(() => expect(createButton()).not.toHaveAttribute('aria-busy'));
    fireEvent.click(createButton());
    await waitFor(() => expect(mocks.createWasteRequest).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mocks.navigate).toHaveBeenLastCalledWith('/recycle/r/req-9', { replace: true }));
  });

  it.each([
    ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
    ['máy chủ lỗi 503', serverError('Service Unavailable', 503)],
    ['hết phiên 401', serverError('Unauthorized', 401)],
  ])('%s: không phải dữ liệu cũ nên nhả khoá ngay, vẫn chỉ tải lại phiên bản thể lệ, bấm lại dùng CÙNG khoá', async (_label, error) => {
    mocks.createWasteRequest.mockRejectedValueOnce(error).mockResolvedValue(makeRequestDetail());
    atStep2(PICKED);
    // Mọi lệnh tải lại treo mãi: nếu khoá còn đợi chúng thì nút không bao giờ sáng lại.
    const { invalidated } = renderLive(() => new Promise<unknown>(() => undefined));
    fireEvent.click(await consent());
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: error.message, type: 'error' })));
    await waitFor(() => expect(createButton()).not.toHaveAttribute('aria-busy'));
    expect(invalidated).toEqual([['waste', 'rules-version']]);
    fireEvent.click(createButton());
    await waitFor(() => expect(mocks.createWasteRequest).toHaveBeenCalledTimes(2));
    expect(mocks.createWasteRequest.mock.calls[1]![1]).toBe(mocks.createWasteRequest.mock.calls[0]![1]);
  });

  it('tải lại treo mãi: khoá nhả đúng sau LOCK_REFRESH_WAIT_MS, không giữ nút mãi', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mocks.createWasteRequest.mockRejectedValueOnce(serverError('Bạn thử lại nhé', 409)).mockResolvedValue(makeRequestDetail());
      atStep2(PICKED);
      renderLive(() => new Promise<unknown>(() => undefined));
      fireEvent.click(await consent());
      await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ text: 'Bạn thử lại nhé', type: 'error' })));
      expect(createButton()).toHaveAttribute('aria-busy', 'true');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 500);
      });
      expect(createButton()).toHaveAttribute('aria-busy', 'true');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      await waitFor(() => expect(createButton()).not.toHaveAttribute('aria-busy'));
      fireEvent.click(createButton());
      await waitFor(() => expect(mocks.createWasteRequest).toHaveBeenCalledTimes(2));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('bước 1: không có món nào', () => {
  it('trạng thái rỗng kèm nút về Đổi rác, không có thanh "Tiếp tục" mờ', async () => {
    mocks.getWasteMe.mockResolvedValue(makeWasteMe({ items: [] }));
    renderPage();
    expect(await screen.findByText('Chưa có món nào đang nhận')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tiếp tục' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Về trang Đổi rác' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/recycle', { replace: true });
  });
});
