// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoodwillCreditList, GoodwillCreditResult } from '@tubutree/shared-types';
import { answerConfirm, byText, click, confirmDialog, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { currentVnYearMonth } from '@/lib/week';

const mocks = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock('@/lib/export-csv', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  downloadCsvFile: mocks.download,
}));

import { GoodwillCreditSection } from './goodwill-credit-section';
import { ClaimCampaignPanel } from './claim-campaign-panel';
import { PayrollAdminTab } from './payroll-admin-tab';
import { ReportsRevenueSection } from './reports-revenue-section';
import { PosCreditsTab } from './pos-credits-tab';

// Lấp lỗ hổng test cho các bảng/nút TIỀN của giao diện quản trị web (P-T-273), ba nhánh:
//  A. "Tặng thiện chí" (tiền vào Ví Tubu / Điểm Xanh): khoá bấm đúp, giữ khoá tới khi danh sách về, số tiền đúng định dạng VND.
//  B. Tạo lô thẻ / mã chung (voucher): khoá bấm lặp khi đang tạo, nhả khoá khi lỗi.
//  C. Số tiền hiển thị theo máy chủ: hộp "Chốt bảng lương", báo cáo doanh thu, sổ tích điểm tại quầy.

const gate = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const never = () => new Promise<Response>(() => {});

let mounted: Rendered[] = [];
const mountUi = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
beforeEach(() => mocks.download.mockClear());
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const statusText = (root: ParentNode) => root.querySelector('[role=status]')?.textContent ?? '';
const alertText = (root: ParentNode) => root.querySelector('[role=alert]')?.textContent ?? '';

// ───────────────────────────── A. GoodwillCreditSection ─────────────────────────────

const GW_LIST: GoodwillCreditList = {
  perGrantMax: 200_000,
  dailyCap: 1_000_000,
  dailyUsed: 150_000,
  items: [
    { id: 'l1', kind: 'WALLET', amount: 30_000, reason: 'Giao trễ ba ngày', orderCode: 'TB9', actorId: 'a2', actorName: 'Hà Admin', createdAt: '2026-11-28T03:00:00.000Z' },
    { id: 'l2', kind: 'POINTS', amount: 5_000, reason: 'Khách chờ hàng lâu', orderCode: 'TB8', actorId: 'a2', actorName: 'Hà Admin', createdAt: '2026-11-27T03:00:00.000Z' },
  ],
};
const gwResult = (over: Partial<GoodwillCreditResult> = {}): GoodwillCreditResult => ({
  id: 'log1',
  kind: 'WALLET',
  amount: 20_000,
  orderCode: null,
  entryId: 'w1',
  replayed: false,
  dailyUsed: 170_000,
  dailyCap: 1_000_000,
  createdAt: '2026-11-28T04:00:00.000Z',
  ...over,
});

function stubGoodwill(opts: { post: () => Promise<Response> | Response; get?: (n: number) => Promise<Response> | Response }) {
  const calls: { method: string; body: unknown }[] = [];
  let gets = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (method === 'POST') return opts.post();
      gets += 1;
      return opts.get ? opts.get(gets) : json(GW_LIST);
    }),
  );
  return { posts: () => calls.filter((c) => c.method === 'POST'), gets: () => gets };
}

async function mountGoodwill() {
  const r = mountUi(<GoodwillCreditSection userId="u1" customerName="Lan" orderCodes={['TB1']} />);
  await flush();
  return r.container;
}
function fillGoodwill(root: HTMLElement, v: { kind: 'POINTS' | 'WALLET'; amount: string; reason?: string }) {
  click(byText(root, 'button', 'Tặng thiện chí'));
  click(root.querySelector(`input[name="goodwill-kind"][value="${v.kind}"]`));
  typeInto(root.querySelector('input[name="goodwill-amount"]'), v.amount);
  typeInto(root.querySelector('textarea[name="goodwill-reason"]'), v.reason ?? 'Giao nhầm màu nắp');
}
const submitBtn = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('button[type=submit]')!;
async function sendGoodwill(root: HTMLElement) {
  click(submitBtn(root));
  await flush();
  answerConfirm(true);
  await flush();
}
const busyState = (el: HTMLElement) => ({ label: el.textContent, busy: el.getAttribute('aria-busy'), ariaDisabled: el.getAttribute('aria-disabled'), disabled: (el as HTMLButtonElement).disabled });
const BUSY_NOW = { label: 'Đang tặng…', busy: 'true', ariaDisabled: 'true', disabled: false };
const IDLE = { label: 'Tặng…', busy: null, ariaDisabled: null, disabled: false };

describe('GoodwillCreditSection: khoá bấm lặp khi tặng tiền vào Ví Tubu', () => {
  it('hai cú chạm cùng một khung hình vào "Tặng…": chỉ một hộp xác nhận và CHƯA gửi gì trước khi admin xác nhận; xác nhận một lần = đúng một lệnh', async () => {
    const api = stubGoodwill({ post: () => json(gwResult()) });
    const root = await mountGoodwill();
    fillGoodwill(root, { kind: 'WALLET', amount: '20000' });
    const btn = submitBtn(root);
    act(() => {
      btn.click();
      btn.click();
    });
    await flush();
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
    expect(api.posts()).toHaveLength(0);
    answerConfirm(true);
    await flush();
    expect(api.posts()).toHaveLength(1);
  });

  it('đang gửi: nút "Đang tặng…" báo bận bằng aria-busy + aria-disabled (không disabled), Huỷ bị khoá; chạm lại không mở hộp xác nhận và không gửi lệnh thứ hai', async () => {
    const hold = gate<Response>();
    const api = stubGoodwill({ post: () => hold.promise });
    const root = await mountGoodwill();
    fillGoodwill(root, { kind: 'WALLET', amount: '20000' });
    await sendGoodwill(root);
    expect(api.posts()).toHaveLength(1);
    expect(busyState(submitBtn(root))).toEqual(BUSY_NOW);
    expect((byText(root, 'button', 'Huỷ') as HTMLButtonElement).disabled).toBe(true);
    click(submitBtn(root));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(api.posts()).toHaveLength(1);
    hold.resolve(json(gwResult()));
    await flush();
    expect(api.posts()).toHaveLength(1);
  });

  it('máy chủ 5xx (chưa rõ đã ghi chưa) mà danh sách tải lại còn treo: nút còn bận, chạm không mở hộp; danh sách về rồi mới nhả và hỏi lại được', async () => {
    const listHold = gate<Response>();
    const api = stubGoodwill({ post: () => json({ message: 'Máy chủ bận' }, 503), get: (n) => (n >= 2 ? listHold.promise : json(GW_LIST)) });
    const root = await mountGoodwill();
    fillGoodwill(root, { kind: 'WALLET', amount: '20000' });
    await sendGoodwill(root);
    expect(api.posts()).toHaveLength(1);
    expect(alertText(root)).toContain('Chưa rõ lần tặng đã ghi hay chưa');
    expect(busyState(submitBtn(root))).toEqual(BUSY_NOW);
    click(submitBtn(root));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(api.posts()).toHaveLength(1);
    listHold.resolve(json(GW_LIST));
    await flush();
    expect(busyState(submitBtn(root))).toEqual(IDLE);
    click(submitBtn(root));
    await flush();
    expect(confirmDialog()).not.toBeNull();
    answerConfirm(false);
    await flush();
    expect(api.posts()).toHaveLength(1);
  });

  it('máy chủ từ chối 400 (không ghi gì): hiện nguyên lời máy chủ và nhả khoá ngay, không chờ tải lại danh sách; sửa rồi gửi lại được', async () => {
    const api = stubGoodwill({
      post: () => json({ statusCode: 400, message: 'Vượt trần tặng trong ngày của bạn.' }, 400),
      get: (n) => (n >= 2 ? never() : json(GW_LIST)),
    });
    const root = await mountGoodwill();
    fillGoodwill(root, { kind: 'WALLET', amount: '20000' });
    await sendGoodwill(root);
    expect(alertText(root)).toContain('Vượt trần tặng trong ngày của bạn.');
    expect(busyState(submitBtn(root))).toEqual(IDLE);
    expect(api.gets()).toBe(1);
    click(submitBtn(root));
    await flush();
    expect(confirmDialog()).not.toBeNull();
    answerConfirm(true);
    await flush();
    expect(api.posts()).toHaveLength(2);
  });
});

describe('GoodwillCreditSection: số tiền hiển thị theo VND và theo số máy chủ trả', () => {
  it('Ví Tubu: hộp xác nhận ghi "20.000đ" và nói vào Ví Tubu (không nhắc Điểm Xanh); thành công ghi đúng số máy chủ đã ghi', async () => {
    stubGoodwill({ post: () => json(gwResult({ kind: 'WALLET', amount: 20_000 })) });
    const root = await mountGoodwill();
    fillGoodwill(root, { kind: 'WALLET', amount: '20000' });
    click(submitBtn(root));
    await flush();
    const dialog = confirmDialog()!.textContent!;
    expect(dialog).toContain('Tặng 20.000đ?');
    expect(dialog).toContain('Ví Tubu');
    expect(dialog).not.toContain('Điểm Xanh');
    answerConfirm(true);
    await flush();
    expect(statusText(root)).toContain('Đã tặng 20.000đ.');
    expect(statusText(root)).not.toContain('NaN');
  });

  it('khoá chống trùng bị ghim rồi sửa số: máy chủ phát lại lần tặng cũ (10.000đ), giao diện báo số của MÁY CHỦ chứ không phải số vừa gõ (20.000đ)', async () => {
    stubGoodwill({ post: () => json(gwResult({ kind: 'WALLET', amount: 10_000, replayed: true })) });
    const root = await mountGoodwill();
    fillGoodwill(root, { kind: 'WALLET', amount: '20000' });
    await sendGoodwill(root);
    const text = statusText(root);
    expect(text).toContain('Lần tặng 10.000đ này đã ghi trước đó, không cộng thêm.');
    expect(text).not.toContain('20.000');
  });

  it('danh sách lần tặng gần nhất: Ví hiện "+30.000đ" (có đơn vị đ), Điểm hiện "+5.000 Điểm Xanh" (không đ); không NaN', async () => {
    stubGoodwill({ post: () => json(gwResult()) });
    const root = await mountGoodwill();
    const recent = root.querySelector('[data-goodwill-recent]')!.textContent!;
    expect(recent).toContain('+30.000đ');
    expect(recent).toContain('+5.000 Điểm Xanh');
    expect(recent).not.toContain('5.000đ');
    expect(recent).not.toContain('NaN');
  });
});

// ───────────────────────────── B. ClaimCampaignPanel ─────────────────────────────

const CLAIM_BASE = 'https://zalo.me/s/123456';
const CLAIM_CREATED = {
  batch: 'HOA',
  created: 2,
  claimUrlBase: CLAIM_BASE,
  codes: [
    { code: 'HOA-AAAA2222', url: `${CLAIM_BASE}/?claim=HOA-AAAA2222`, claimed: false, used: false, isActive: true },
    { code: 'HOA-BBBB3333', url: `${CLAIM_BASE}/?claim=HOA-BBBB3333`, claimed: false, used: false, isActive: true },
  ],
};

function stubClaim(post: (n: number) => Promise<Response> | Response) {
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
  let n = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (method === 'POST') return post(++n);
      if (url.includes('/claim-url-base')) return json({ claimUrlBase: CLAIM_BASE });
      return json([]);
    }),
  );
  return { posts: () => calls.filter((c) => c.method === 'POST') };
}
const claimInput = (root: HTMLElement, label: string) => root.querySelector(`[aria-label="${label}"]`);
function fillBatch(root: HTMLElement) {
  typeInto(claimInput(root, 'Tiền tố lô'), 'hoa');
  typeInto(claimInput(root, 'Số thẻ'), '2');
  typeInto(claimInput(root, 'Mức giảm'), '30000');
}
function fillShared(root: HTMLElement) {
  click(byText(root, 'button', 'Một mã chung cho cả đợt'));
  typeInto(claimInput(root, 'Mã chung'), 'shopeethang11');
  typeInto(claimInput(root, 'Tổng lượt nhận'), '100');
  typeInto(claimInput(root, 'Mức giảm'), '30000');
}
async function mountClaim() {
  const r = mountUi(<ClaimCampaignPanel />);
  await flush();
  return r.container;
}

describe('ClaimCampaignPanel: tạo lô thẻ / mã chung (voucher) không tạo hai lần', () => {
  it('đang tạo lô: nút "Đang tạo lô..." bị khoá, chạm thêm không gửi lệnh thứ hai; xong thì tải CSV đúng một lần', async () => {
    const hold = gate<Response>();
    const api = stubClaim(() => hold.promise);
    const root = await mountClaim();
    fillBatch(root);
    const btn = byText(root, 'button', 'Tạo lô và tải CSV') as HTMLButtonElement;
    click(btn);
    await flush();
    expect(api.posts()).toHaveLength(1);
    expect(api.posts()[0]!.body).toMatchObject({ prefix: 'HOA', quantity: 2, type: 'AMOUNT', value: 30000 });
    expect(btn.textContent).toBe('Đang tạo lô...');
    expect(btn.disabled).toBe(true);
    click(btn);
    await flush();
    expect(api.posts()).toHaveLength(1);
    hold.resolve(json(CLAIM_CREATED));
    await flush();
    expect(api.posts()).toHaveLength(1);
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(mocks.download.mock.calls[0]![1]).toBe('the-hop-hang-HOA.csv');
    expect(statusText(root)).toContain('Đã tạo 2 mã lô HOA');
  });

  it('tạo lô lỗi 500: báo lỗi (không báo "Đã tạo", không tải CSV), nhả khoá ngay; bấm lại tạo được và chỉ tải CSV của lần thành công', async () => {
    const api = stubClaim((n) => (n === 1 ? json({ message: 'Máy chủ bận' }, 500) : json(CLAIM_CREATED)));
    const root = await mountClaim();
    fillBatch(root);
    const btn = byText(root, 'button', 'Tạo lô và tải CSV') as HTMLButtonElement;
    click(btn);
    await flush();
    expect(api.posts()).toHaveLength(1);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(statusText(root)).not.toContain('Đã tạo');
    expect(statusText(root).length).toBeGreaterThan(0);
    expect(btn.textContent).toBe('Tạo lô và tải CSV');
    expect(btn.disabled).toBe(false);
    click(btn);
    await flush();
    expect(api.posts()).toHaveLength(2);
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(statusText(root)).toContain('Đã tạo 2 mã lô HOA');
  });

  it('đang tạo mã chung: nút "Đang tạo mã..." bị khoá, chạm thêm không gửi lệnh thứ hai; xong thì báo đúng mã và link in QR', async () => {
    const hold = gate<Response>();
    const api = stubClaim(() => hold.promise);
    const root = await mountClaim();
    fillShared(root);
    const btn = byText(root, 'button', 'Tạo mã chung') as HTMLButtonElement;
    click(btn);
    await flush();
    expect(api.posts()).toHaveLength(1);
    expect(api.posts()[0]!.url).toContain('/admin/coupons');
    expect(api.posts()[0]!.body).toMatchObject({ code: 'SHOPEETHANG11', type: 'AMOUNT', value: 30000, usageLimit: 100, perUserLimit: 1, scope: 'CLAIM' });
    expect(btn.textContent).toBe('Đang tạo mã...');
    expect(btn.disabled).toBe(true);
    click(btn);
    await flush();
    expect(api.posts()).toHaveLength(1);
    hold.resolve(json({ id: 'c1' }));
    await flush();
    expect(api.posts()).toHaveLength(1);
    expect(statusText(root)).toContain('Đã tạo mã SHOPEETHANG11');
    expect(statusText(root)).toContain(`${CLAIM_BASE}/`);
    expect(statusText(root)).toContain('claim=SHOPEETHANG11');
  });

  it('tạo mã chung lỗi 500: báo lỗi, nhả khoá ngay để thử lại', async () => {
    const api = stubClaim((n) => (n === 1 ? json({ message: 'Máy chủ bận' }, 500) : json({ id: 'c1' })));
    const root = await mountClaim();
    fillShared(root);
    const btn = byText(root, 'button', 'Tạo mã chung') as HTMLButtonElement;
    click(btn);
    await flush();
    expect(statusText(root)).not.toContain('Đã tạo mã');
    expect(statusText(root).length).toBeGreaterThan(0);
    expect(btn.textContent).toBe('Tạo mã chung');
    expect(btn.disabled).toBe(false);
    click(btn);
    await flush();
    expect(api.posts()).toHaveLength(2);
    expect(statusText(root)).toContain('Đã tạo mã SHOPEETHANG11');
  });

  // LỖI THẬT: `disabled={isPending}` chỉ đúng sau lần vẽ kế, nên hai cú chạm cùng một khung hình đều thấy nút đang bật và gọi
  // createBatch hai lần (đo bằng thử tạm: 2 lệnh POST /admin/coupon-batches). Mỗi lệnh sinh một lô mã giảm giá riêng (lên tới BATCH_MAX thẻ).
  it.todo('tạo lô: hai cú chạm cùng một khung hình vào "Tạo lô và tải CSV" chỉ gửi MỘT lệnh tạo lô (hiện gửi hai: mỗi lệnh sinh một lô mã giảm giá riêng; cần khoá ref như useLockedMutation)');
  it.todo('tạo mã chung: hai cú chạm cùng một khung hình vào "Tạo mã chung" chỉ gửi MỘT lệnh (hiện gửi hai; máy chủ có thể chặn mã trùng nhưng lệnh thứ hai vẫn ra lỗi giả cho admin)');
  // LỖI THẬT (page.tsx, DealerRewardsSection): nút "Thêm" chương trình thưởng doanh số đại lý KHÔNG khoá khi đang gửi (chỉ disabled khi
  // tiêu đề trống, không xét create.isPending) nên bấm đúp, kể cả cách nhau một lần vẽ, tạo hai chương trình trùng mốc doanh số.
  it.todo('chương trình đại lý (tab Nhãn hàng): "Thêm" khoá khi đang gửi, bấm đúp chỉ tạo MỘT chương trình thưởng doanh số (hiện tạo hai)');
});

// ───────────────────────────── C. Số tiền hiển thị theo máy chủ ─────────────────────────────

const { year: PAY_YEAR, month: PAY_MONTH } = currentVnYearMonth();
const payRowOf = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  staff: { id, fullName: name, phone: `09${id}00000` },
  month: {
    year: PAY_YEAR,
    month: PAY_MONTH,
    totalMinutes: 125,
    gross: 1_250_000,
    totalBonus: 0,
    totalFines: 70_000,
    net: 1_180_000,
    status: 'OPEN',
    paidAt: null,
    proofImageUrl: null,
    note: null,
    ...over,
  },
  profile: { hourlyRate: 40_000, bankBin: null, bankAccountNo: '123', bankAccountName: 'LAN', qrImageUrl: null, active: true },
  qrImageUrl: null,
});

function stubPayroll(rows: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST' || init?.method === 'PUT' ? json({ ok: true, finalized: true }) : json(rows))),
  );
}

describe('PayrollAdminTab: số tiền trong hộp "Chốt bảng lương" và trên dòng', () => {
  it('hộp "Chốt bảng lương" nêu đúng số THỰC NHẬN của máy chủ (1.180.000đ), không phải lương gộp 1.250.000đ hay tiền phạt, kèm tháng, tên và giờ công', async () => {
    stubPayroll([payRowOf('1', 'Lan')]);
    const { container } = mountUi(<PayrollAdminTab />);
    await flush();
    click(container.querySelector('[aria-label="Chốt · Lan"]'));
    await flush();
    const text = confirmDialog()!.textContent!;
    expect(text).toContain(`Chốt bảng lương T${PAY_MONTH}/${PAY_YEAR} của Lan: 2h05, thực nhận 1.180.000đ.`);
    expect(text).not.toContain('1.250.000');
    expect(text).not.toContain('70.000');
    expect(text).not.toContain('NaN');
    answerConfirm(false);
    await flush();
  });

  it('nhân viên không có tiền phạt: dòng không có "−" (không in "−0đ"), thực nhận và đơn giá đúng số máy chủ; có tiền phạt thì hiện "−70.000đ"', async () => {
    stubPayroll([payRowOf('1', 'Lan', { totalFines: 0, gross: 800_000, net: 800_000 })]);
    const clean = mountUi(<PayrollAdminTab />);
    await flush();
    expect(clean.container.textContent).toContain('800.000đ');
    expect(clean.container.textContent).toContain('2h05 · 40.000đ/h');
    expect(clean.container.textContent).not.toContain('−');
    expect(clean.container.textContent).not.toContain('NaN');
    clean.unmount();
    mounted = [];

    stubPayroll([payRowOf('1', 'Lan')]);
    const fined = mountUi(<PayrollAdminTab />);
    await flush();
    expect(fined.container.textContent).toContain('1.180.000đ');
    expect(fined.container.textContent).toContain('−70.000đ');
  });
});

const REV_TOTALS = { orders: 12, cancelled: 2, paidOrders: 9, gross: 13_000_000, partialRefund: 250_000, revenue: 12_750_000, gmv: 14_100_000 };
const revRow = (day: string, channel: string, label: string, revenue: number, orders: number) => ({
  ...REV_TOTALS,
  day,
  channel,
  label,
  revenue,
  orders,
});
const REV_REPORT = {
  range: { from: '2026-11-01', to: '2026-11-07', days: 7 },
  basis: 'ngày đặt (giờ VN)',
  totals: { ...REV_TOTALS, newUsers: 5 },
  byDay: [
    revRow('2026-11-06', 'web', 'Web', 7_000_000, 5),
    revRow('2026-11-07', 'web', 'Web', 3_250_000, 4),
    revRow('2026-11-07', 'miniapp', 'Mini App', 2_500_000, 3),
  ],
  byChannel: [
    { ...REV_TOTALS, key: 'web', label: 'Web' },
    { ...REV_TOTALS, key: 'miniapp', label: 'Mini App' },
  ],
  byPlatform: [],
};

async function mountRevenue(report: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => json(report)));
  const r = mountUi(<ReportsRevenueSection range={{ from: '2026-11-01', to: '2026-11-07' }} />);
  await flush();
  return r.container;
}
const kpi = (root: HTMLElement, label: string) => root.querySelector(`[data-kpi="${label}"] dd`)?.textContent;
const cells = (row: Element | null) => [...(row?.querySelectorAll('td') ?? [])].map((td) => td.textContent);

describe('ReportsRevenueSection: báo cáo doanh thu hiển thị VND đúng số máy chủ', () => {
  it('thẻ KPI: doanh thu đã thu, giá trị đơn đặt, hoàn một phần là số có dấu chấm + đ; đếm đơn là số trần', async () => {
    const root = await mountRevenue(REV_REPORT);
    expect(kpi(root, 'Doanh thu (đã thu)')).toBe('12.750.000đ');
    expect(kpi(root, 'Tổng giá trị đơn đặt')).toBe('14.100.000đ');
    expect(kpi(root, 'Đã hoàn một phần')).toBe('250.000đ');
    expect(kpi(root, 'Đơn đặt')).toBe('12');
    expect(kpi(root, 'Đơn huỷ / trả')).toBe('2');
    expect(root.textContent).not.toContain('NaN');
  });

  it('bảng ngày × kênh: ngày mới nhất trước, ô không có doanh thu là "—" (không "0đ"), tổng hàng và dòng Cộng đúng', async () => {
    const root = await mountRevenue(REV_REPORT);
    const days = [...root.querySelectorAll('tbody tr[data-day]')].map((tr) => tr.getAttribute('data-day'));
    expect(days).toEqual(['2026-11-07', '2026-11-06']);
    expect(cells(root.querySelector('tr[data-day="2026-11-07"]'))).toEqual(['07/11/2026', '3.250.000đ', '2.500.000đ', '5.750.000đ', '7']);
    expect(cells(root.querySelector('tr[data-day="2026-11-06"]'))).toEqual(['06/11/2026', '7.000.000đ', '—', '7.000.000đ', '5']);
    expect(cells(root.querySelector('tr[data-total]'))).toEqual(['Cộng', '10.250.000đ', '2.500.000đ', '12.750.000đ', '12']);
  });

  it('thẻ "Doanh thu (đã thu)" lấy SỐ MÁY CHỦ (totals.revenue), không tự cộng lại từ các dòng của bảng', async () => {
    const root = await mountRevenue({
      ...REV_REPORT,
      totals: { ...REV_REPORT.totals, revenue: 12_999_999 },
    });
    expect(kpi(root, 'Doanh thu (đã thu)')).toBe('12.999.999đ');
    expect(cells(root.querySelector('tr[data-total]'))[3]).toBe('12.750.000đ');
  });
});

const POS_ROWS = [
  {
    id: 'c1',
    receiptId: 'HD-001',
    orderTotal: 250_000,
    points: 25,
    multiplier: 1,
    note: null,
    dayKey: '2026-10-10',
    createdAt: '2026-10-10T03:00:00.000Z',
    staff: { id: 's1', name: 'Thu Hà', phone: '0900000002' },
    member: { id: 'm1', name: 'Nguyễn An', phone: '0900000001', memberCode: 'TB-AN01' },
  },
  {
    id: 'c2',
    receiptId: 'HD-002',
    orderTotal: 1_150_000,
    points: 230,
    multiplier: 2,
    note: null,
    dayKey: '2026-10-10',
    createdAt: '2026-10-10T04:00:00.000Z',
    staff: { id: 's1', name: 'Thu Hà', phone: '0900000002' },
    member: { id: 'm2', name: 'Trần Bình', phone: '0900000003', memberCode: 'TB-BI02' },
  },
];

describe('PosCreditsTab: sổ tích điểm tại quầy hiển thị VND', () => {
  it('mỗi dòng ghi tổng tiền hoá đơn "250.000đ" / "1.150.000đ" (không lẫn với điểm); dòng tóm tắt cộng đúng số hoá đơn, điểm và doanh thu quầy', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(POS_ROWS)));
    const { container } = mountUi(<PosCreditsTab />);
    await flush();
    const rows = [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(rows[0]![4]).toBe('250.000đ');
    expect(rows[0]![5]).toBe('+25');
    expect(rows[1]![4]).toBe('1.150.000đ');
    expect(rows[1]![5]).toContain('+230');
    expect(rows[1]![5]).toContain('×2');
    const summary = container.querySelector('p.text-xs.text-stone-600')!.textContent!;
    expect(summary).toContain('2 hoá đơn');
    expect(summary).toContain('255 điểm');
    expect(summary).toContain('doanh thu quầy 1.400.000đ');
    expect(summary).not.toContain('NaN');
    expect(summary).not.toContain('chỉ hiển thị 200 dòng');
  });

  it('đủ 200 dòng: nói rõ chỉ hiển thị 200 dòng mới nhất (tổng là của các dòng đang hiện, không phải của cả ngày)', async () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ ...POS_ROWS[0]!, id: `c${i}`, receiptId: `HD-${i}`, orderTotal: 100_000, points: 10 }));
    vi.stubGlobal('fetch', vi.fn(async () => json(many)));
    const { container } = mountUi(<PosCreditsTab />);
    await flush();
    const summary = container.querySelector('p.text-xs.text-stone-600')!.textContent!;
    expect(summary).toContain('200 hoá đơn');
    expect(summary).toContain('doanh thu quầy 20.000.000đ');
    expect(summary).toContain('chỉ hiển thị 200 dòng mới nhất');
  });
});
