// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { recordWeeklyRun } from '@tubutree/app-core/game-weekly-eco';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  scanOn: true,
  cfgLoaded: true,
  claims: { data: [], meta: { page: 1, limit: 10, total: 0 }, searching: [] } as unknown,
  arcade: { games: { dew_catcher: { bestScore: 0, plays: 0, used: 0, cap: 3 }, refill_rush: { bestScore: 0, plays: 0, used: 0, cap: 3 } } } as unknown,
  claimCalls: 0,
  me: null as unknown,
  meFails: false,
  zaloLinkPublic: undefined as boolean | undefined,
}));
const PHONE_ME = { id: 'u1', phone: '0912345678', zaloId: null, email: null };
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('@/lib/core-http', () => ({ coreHttp: {} }));
vi.mock('@/lib/use-public-config', () => ({
  usePublicConfig: () => ({ isLoaded: mocks.cfgLoaded, isPending: !mocks.cfgLoaded, loyalty: { marketplaceClaimEnabled: mocks.scanOn }, zaloLinkPublic: mocks.zaloLinkPublic }),
}));
vi.mock('@tubutree/app-core/queries/game', () => ({
  gameArcadeStatusQuery: () => ({ queryKey: ['game', 'arcade'], queryFn: async () => ({ ...(mocks.arcade as object) }) }),
}));
vi.mock('@tubutree/app-core/queries/account', () => ({
  meQuery: () => ({
    queryKey: ['me'],
    queryFn: async () => {
      if (mocks.meFails) throw new Error('network');
      return mocks.me;
    },
  }),
}));
vi.mock('@tubutree/app-core/queries/external-points', () => ({
  externalClaimsQuery: () => ({
    queryKey: ['external-claims', 1],
    queryFn: async () => {
      mocks.claimCalls += 1;
      return mocks.claims;
    },
  }),
}));

import { WeeklyEcoMissions, type WeeklyEcoMissionsProps } from './weekly-eco-missions';

// Thứ 4, 25/11/2026, 10:00 giờ VN. Tuần: Thứ 2 = 23/11 … Chủ nhật = 29/11.
const WED = new Date('2026-11-25T03:00:00Z');
// Thứ 6, 27/11/2026, 10:00 giờ VN.
const FRI = new Date('2026-11-27T03:00:00Z');

let mounted: Rendered[] = [];
let client: QueryClient;
function renderStrip(props: Partial<WeeklyEcoMissionsProps> = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onGo = vi.fn();
  const r = render(<WeeklyEcoMissions streakDays={undefined} lastCheckInAt={null} activeToday={false} onGo={onGo} {...props} />, client);
  mounted.push(r);
  return { r, onGo };
}
const pill = (r: Rendered, id: string) => r.container.querySelector(`[data-testid="weekly-eco-${id}"]`) as HTMLElement | null;
const head = (r: Rendered) => r.container.querySelector('[data-testid="weekly-eco"] > div')!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(WED);
  window.localStorage.clear();
  mocks.scanOn = true;
  mocks.cfgLoaded = true;
  mocks.claimCalls = 0;
  mocks.me = PHONE_ME;
  mocks.meFails = false;
  mocks.zaloLinkPublic = undefined;
  mocks.claims = { data: [], meta: { page: 1, limit: 10, total: 0 }, searching: [] };
  mocks.arcade = { games: { dew_catcher: { bestScore: 0, plays: 0, used: 0, cap: 3 }, refill_rush: { bestScore: 0, plays: 0, used: 0, cap: 3 } } };
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
});

describe('WeeklyEcoMissions (web)', () => {
  it('đầu tuần chưa làm gì: nhóm có tên đọc được, ba ô 0/1, 0/3, 0/5, đều là nút, đếm 0/3, không huy hiệu', async () => {
    const { r } = renderStrip();
    await flush();
    expect(r.container.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Nhiệm vụ tuần này, đã xong 0 trên 3');
    expect(head(r).textContent).toBe('Nhiệm vụ tuần0/3');
    expect(pill(r, 'scan')!.textContent).toContain('Quét đơn sàn');
    expect(pill(r, 'scan')!.textContent).toContain('0/1');
    expect(pill(r, 'play')!.textContent).toContain('Chơi game xanh');
    expect(pill(r, 'play')!.textContent).toContain('0/3');
    expect(pill(r, 'care')!.textContent).toContain('Chăm cây');
    expect(pill(r, 'care')!.textContent).toContain('0/5');
    expect(r.container.querySelectorAll('button')).toHaveLength(3);
    expect(r.container.querySelector('[data-testid="weekly-eco-badge"]')).toBeNull();
  });

  it('chạm ô chưa xong gọi onGo đúng nhiệm vụ', async () => {
    const { r, onGo } = renderStrip();
    await flush();
    click(pill(r, 'scan'));
    click(pill(r, 'play'));
    click(pill(r, 'care'));
    expect(onGo.mock.calls.map((c) => c[0])).toEqual(['scan', 'play', 'care']);
  });

  it('tiến độ: lượt quét hợp lệ trong tuần làm ô quét xong (không còn là nút), ván trên máy và chuỗi chăm cây hiện đúng số', async () => {
    mocks.claims = { data: [{ id: 'c1', kind: 'SCAN', createdAt: '2026-11-24T02:00:00Z', state: 'CREDITED' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] };
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T05:00:00Z'));
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T06:00:00Z'));
    const { r } = renderStrip({ streakDays: 2, lastCheckInAt: '2026-11-24T08:00:00+07:00' });
    await flush();
    expect(pill(r, 'scan')!.getAttribute('data-done')).toBe('true');
    expect(pill(r, 'scan')!.tagName).not.toBe('BUTTON');
    expect(pill(r, 'scan')!.getAttribute('aria-label')).toBe('Quét đơn sàn: đã xong 1/1');
    expect(pill(r, 'play')!.textContent).toContain('2/3');
    expect(pill(r, 'care')!.textContent).toContain('2/5');
    expect(head(r).textContent).toBe('Nhiệm vụ tuần1/3');
    expect(r.container.querySelectorAll('button')).toHaveLength(2);
  });

  it('lượt quét của tuần trước hay đã huỷ điểm không tính', async () => {
    mocks.claims = {
      data: [
        { id: 'c1', kind: 'SCAN', createdAt: '2026-11-20T02:00:00Z', state: 'CREDITED' },
        { id: 'c2', kind: 'SCAN', createdAt: '2026-11-24T02:00:00Z', state: 'VOIDED' },
      ],
      meta: { page: 1, limit: 10, total: 2 },
      searching: [],
    };
    const { r } = renderStrip();
    await flush();
    expect(mocks.claimCalls).toBe(1);
    expect(pill(r, 'scan')!.getAttribute('data-done')).toBe('false');
    expect(pill(r, 'scan')!.textContent).toContain('0/1');
  });

  it('ván vừa gửi: ghi vào bộ đếm rồi trạng thái mini game tải lại thì ô Chơi game xanh đổi số, không cần tải lại trang', async () => {
    const { r } = renderStrip();
    await flush();
    expect(pill(r, 'play')!.textContent).toContain('0/3');
    recordWeeklyRun(window.localStorage);
    recordWeeklyRun(window.localStorage);
    // Đồng hồ giả đứng yên: để lần tải lại có mốc `dataUpdatedAt` mới như ngoài đời (hai lần tải không bao giờ cùng một mili giây).
    vi.setSystemTime(new Date(WED.getTime() + 5_000));
    await client.invalidateQueries({ queryKey: ['game'] });
    await flush();
    expect(pill(r, 'play')!.textContent).toContain('2/3');
  });

  it('ván chơi ở Mini App (máy chủ đếm, `weekRuns`): web chưa có bộ đếm vẫn hiện đúng tiến độ và tô ngày đó ở Chăm cây; gộp max từng ngày với máy', async () => {
    // Thứ 2 (23/11) chơi 2 ván ở Mini App; hôm nay (Thứ 4) web đã ghi 1 ván, máy chủ cũng đếm 1: không cộng đôi.
    mocks.arcade = { ...(mocks.arcade as object), weekRuns: { '2026-11-23': 2, '2026-11-25': 1, '2026-11-16': 5 } };
    recordWeeklyRun(window.localStorage);
    const { r } = renderStrip();
    await flush();
    expect(pill(r, 'play')!.textContent).toContain('3/3');
    // Thứ 2 có ván (máy chủ), hôm nay có ván: hai ngày đã chăm vườn nhưng không liên tiếp nên chuỗi dài nhất là 1.
    expect(pill(r, 'care')!.textContent).toContain('1/5');
  });

  it('cờ quét đơn sàn tắt: chỉ còn hai ô, không gọi lịch sử quét', async () => {
    mocks.scanOn = false;
    const { r } = renderStrip();
    await flush();
    expect(pill(r, 'scan')).toBeNull();
    expect(r.container.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Nhiệm vụ tuần này, đã xong 0 trên 2');
    expect(r.container.querySelector('[data-count="2"]')).not.toBeNull();
    expect(mocks.claimCalls).toBe(0);
  });

  it('xong cả ba: khối co về một dòng với huy hiệu SVG Xanh Tuần, không còn danh sách ô, đếm 3/3', async () => {
    vi.setSystemTime(FRI);
    mocks.claims = { data: [{ id: 'c1', kind: 'SCAN', createdAt: '2026-11-24T02:00:00Z', state: 'PENDING' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] };
    for (const day of ['2026-11-24', '2026-11-25', '2026-11-26']) recordWeeklyRun(window.localStorage, new Date(`${day}T05:00:00Z`));
    const { r } = renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: true });
    await flush();
    const badge = r.container.querySelector('[data-testid="weekly-eco-badge"]');
    expect(badge).not.toBeNull();
    expect(badge!.tagName.toLowerCase()).toBe('svg');
    expect(r.container.querySelector('[data-testid="weekly-eco"]')!.getAttribute('data-all-done')).toBe('true');
    expect(head(r).textContent).toBe('Huy hiệu Xanh Tuần3/3');
    expect(r.container.querySelectorAll('button')).toHaveLength(0);
    expect(pill(r, 'scan')).toBeNull();
  });

  it('chưa tải xong cấu hình: không vẽ gì, tải xong mới hiện', async () => {
    mocks.cfgLoaded = false;
    const { r } = renderStrip();
    await flush();
    expect(r.container.querySelector('[data-testid="weekly-eco"]')).toBeNull();
  });

  it('còn chờ lịch sử quét: chưa vẽ để không nháy huy hiệu hay ô quét sai, về rồi mới hiện', async () => {
    const { r } = renderStrip();
    expect(r.container.querySelector('[data-testid="weekly-eco"]')).toBeNull();
    await flush();
    expect(r.container.querySelector('[data-testid="weekly-eco"]')).not.toBeNull();
  });

  it('bỏ một ngày: Chăm cây đã xong trong tuần vẫn xong khi các ô cũ hiện lại "chưa làm"', async () => {
    vi.setSystemTime(FRI);
    const friday = renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: true });
    await flush();
    expect(pill(friday.r, 'care')!.textContent).toContain('5/5');
    expect(pill(friday.r, 'care')!.getAttribute('data-done')).toBe('true');
    friday.r.unmount();
    mounted = mounted.filter((m) => m !== friday.r);
    // Chủ nhật 29/11, không điểm danh Thứ 7: chuỗi máy chủ không còn phủ Thứ 2 tới Thứ 5, các ô chỉ còn Thứ 6.
    vi.setSystemTime(new Date('2026-11-29T03:00:00Z'));
    const sunday = renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: false });
    await flush();
    expect(pill(sunday.r, 'care')!.textContent).toContain('5/5');
    expect(pill(sunday.r, 'care')!.getAttribute('data-done')).toBe('true');
  });

  it('cờ auth.zalo_link_public bật: tài khoản chỉ có Email, ô Chơi game xanh không tính ván trên máy, mời "Xác minh SĐT để nhận quà" bằng link tới ô xác minh ở hồ sơ; ô khác vẫn là nút', async () => {
    mocks.zaloLinkPublic = true;
    mocks.me = { id: 'u1', phone: null, zaloId: 'email_3f9a0c1d2e', email: 'khach@example.com' };
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T05:00:00Z'));
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T06:00:00Z'));
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T07:00:00Z'));
    const { r, onGo } = renderStrip();
    await flush();
    const play = pill(r, 'play')!;
    expect(play.tagName).toBe('A');
    expect(play.getAttribute('href')).toBe('/tai-khoan/ho-so#xac-minh-zalo');
    expect(play.getAttribute('data-needs-phone')).toBe('true');
    expect(play.getAttribute('data-done')).toBe('false');
    expect(play.textContent).toContain('Chơi game xanh');
    expect(play.textContent).toContain('Xác minh SĐT để nhận quà');
    expect(play.textContent).not.toContain('Thêm SĐT');
    expect(play.textContent).not.toContain('3/3');
    expect(play.getAttribute('aria-label')).toBe('Chơi game xanh: Xác minh SĐT để nhận quà, bấm để xác minh bằng Zalo');
    expect(head(r).textContent).toBe('Nhiệm vụ tuần0/3');
    expect(r.container.querySelectorAll('button')).toHaveLength(2);
    click(pill(r, 'care'));
    expect(onGo).toHaveBeenCalledWith('care');
  });

  it.each([
    ['Zalo thật, chưa có SĐT', { id: 'u1', phone: null, zaloId: '7812345678', email: null }, '2/3'],
    ['có SĐT', PHONE_ME, '2/3'],
    ['Zalo tạm guest_', { id: 'u1', phone: null, zaloId: 'guest_abc', email: null }, 'Xác minh SĐT để nhận quà'],
    ['API cũ chưa trả zaloId', { id: 'u1', phone: null, email: null }, '2/3'],
  ])('cờ bật, tài khoản %s: ô Chơi game xanh hiện %s', async (_label, me, expected) => {
    mocks.zaloLinkPublic = true;
    mocks.me = me;
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T05:00:00Z'));
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T06:00:00Z'));
    const { r } = renderStrip();
    await flush();
    expect(pill(r, 'play')!.textContent).toContain(expected);
  });

  describe('cờ auth.zalo_link_public tắt (mặc định: Zalo chưa duyệt đăng nhập web, -14029) — tubu-w80-01', () => {
    const EMAIL_ME = { id: 'u1', phone: null, zaloId: 'email_3f9a0c1d2e', email: 'khach@example.com' };
    const EMAIL_TYPED_PHONE_ME = { id: 'u1', phone: '0912345678', phoneVerified: false, zaloId: 'email_3f9a0c1d2e', email: 'khach@example.com' };

    it.each([
      ['chỉ có Email', EMAIL_ME],
      ['Email đã tự gõ SĐT (chưa xác minh)', EMAIL_TYPED_PHONE_ME],
      ['Zalo tạm guest_', { id: 'u1', phone: null, zaloId: 'guest_abc', email: null }],
    ])('tài khoản %s: ẩn ô Chơi game xanh, không link nào tới "Xác minh bằng Zalo"; đếm trên 2 ô còn lại', async (_label, me) => {
      for (const flag of [undefined, false]) {
        mocks.zaloLinkPublic = flag;
        mocks.me = me;
        recordWeeklyRun(window.localStorage, new Date('2026-11-24T05:00:00Z'));
        const { r, onGo } = renderStrip();
        await flush();
        expect(pill(r, 'play')).toBeNull();
        expect(r.container.querySelector('a[href*="xac-minh-zalo"]')).toBeNull();
        expect(r.container.textContent).not.toContain('Xác minh SĐT để nhận quà');
        expect(r.container.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Nhiệm vụ tuần này, đã xong 0 trên 2');
        expect(head(r).textContent).toBe('Nhiệm vụ tuần0/2');
        expect(r.container.querySelector('ul')!.className).toContain('grid-cols-2');
        click(pill(r, 'scan'));
        expect(onGo).toHaveBeenCalledWith('scan');
        r.unmount();
        mounted = mounted.filter((m) => m !== r);
        window.localStorage.clear();
      }
    });

    it('tắt cả quét đơn sàn: chỉ còn ô Chăm cây, đếm 0/1, ô vẫn chung cỡ với lưới hai ô', async () => {
      mocks.scanOn = false;
      mocks.me = EMAIL_ME;
      const { r } = renderStrip();
      await flush();
      expect(pill(r, 'play')).toBeNull();
      expect(pill(r, 'care')).not.toBeNull();
      expect(head(r).textContent).toBe('Nhiệm vụ tuần0/1');
      expect(r.container.querySelector('ul')!.className).toContain('grid-cols-2');
    });

    it('xong quét đơn sàn và chăm cây: mở huy hiệu như mọi nhiệm vụ đang hiện đã xong (huy hiệu không kèm điểm)', async () => {
      mocks.me = EMAIL_ME;
      vi.setSystemTime(FRI);
      mocks.claims = { data: [{ id: 'c1', kind: 'SCAN', createdAt: '2026-11-24T02:00:00Z', state: 'PENDING' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] };
      const { r } = renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: true });
      await flush();
      expect(r.container.querySelector('[data-testid="weekly-eco"]')!.getAttribute('data-all-done')).toBe('true');
      expect(head(r).textContent).toBe('Huy hiệu Xanh Tuần2/2');
    });

    it('tài khoản thật (có SĐT, Zalo thật) không đổi gì: vẫn ba ô, ô Chơi game xanh đếm ván như trước', async () => {
      for (const me of [PHONE_ME, { id: 'u1', phone: null, zaloId: '7812345678', email: null }]) {
        mocks.me = me;
        recordWeeklyRun(window.localStorage, new Date('2026-11-24T05:00:00Z'));
        const { r } = renderStrip();
        await flush();
        expect(pill(r, 'play')!.textContent).toContain('1/3');
        expect(head(r).textContent).toBe('Nhiệm vụ tuần0/3');
        r.unmount();
        mounted = mounted.filter((m) => m !== r);
        window.localStorage.clear();
      }
    });
  });

  it('tải hồ sơ lỗi: không đoán là chỉ Email, vẫn đếm ván trên máy như trước', async () => {
    mocks.meFails = true;
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T05:00:00Z'));
    const { r } = renderStrip();
    await flush();
    expect(pill(r, 'play')!.tagName).toBe('BUTTON');
    expect(pill(r, 'play')!.textContent).toContain('1/3');
  });

  it('chưa từng xong thì bỏ ngày vẫn chỉ tính chuỗi liên tiếp trong các ô', async () => {
    vi.setSystemTime(new Date('2026-11-29T03:00:00Z'));
    const { r } = renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: false });
    await flush();
    expect(pill(r, 'care')!.textContent).toContain('0/5');
  });
});
