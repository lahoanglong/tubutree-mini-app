import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { recordWeeklyRun } from '@tubutree/app-core/game-weekly-eco';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  scanOn: true,
  cfgLoaded: true,
  claims: { data: [], meta: { page: 1, limit: 10, total: 0 }, searching: [] } as unknown,
  arcade: { games: { dew_catcher: { bestScore: 0, plays: 0, used: 0, cap: 3 }, refill_rush: { bestScore: 0, plays: 0, used: 0, cap: 3 } } } as unknown,
  claimCalls: 0,
}));
vi.mock('../../hooks/use-real-user', () => ({ useRealUser: () => true }));
vi.mock('../../hooks/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: mocks.cfgLoaded, isPending: !mocks.cfgLoaded, loyalty: { marketplaceClaimEnabled: mocks.scanOn } }) }));
vi.mock('../../services/core-http', () => ({ coreHttp: {} }));
vi.mock('../../services/arcade-api', () => ({
  arcadeStatusQuery: { queryKey: ['game', 'arcade'], queryFn: async () => ({ ...(mocks.arcade as object) }) },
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
vi.mock('../../store/auth', () => {
  const state = { user: { id: 'u1' }, status: 'authenticated' };
  return { useAuthStore: Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state }) };
});

import { WeeklyEcoMissions, type WeeklyEcoMissionsProps } from './weekly-eco-missions';

// Thứ 4, 25/11/2026, 10:00 giờ VN. Tuần: Thứ 2 = 23/11 … Chủ nhật = 29/11.
const WED = new Date('2026-11-25T03:00:00Z');
// Thứ 6, 27/11/2026, 10:00 giờ VN.
const FRI = new Date('2026-11-27T03:00:00Z');

let client: QueryClient;
function mountStrip(props: Partial<WeeklyEcoMissionsProps> = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onGo = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <WeeklyEcoMissions streakDays={undefined} lastCheckInAt={null} activeToday={false} onGo={onGo} {...props} />
    </QueryClientProvider>,
  );
  return { ...view, onGo };
}
/** Vẽ khối và đợi tới khi đủ dữ liệu (cấu hình và lịch sử quét về) để thấy ô. */
async function renderStrip(props: Partial<WeeklyEcoMissionsProps> = {}) {
  const view = mountStrip(props);
  await screen.findByTestId('weekly-eco');
  return view;
}
const pill = (id: string) => screen.getByTestId(`weekly-eco-${id}`);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(WED);
  window.localStorage.clear();
  mocks.scanOn = true;
  mocks.cfgLoaded = true;
  mocks.claimCalls = 0;
  mocks.claims = { data: [], meta: { page: 1, limit: 10, total: 0 }, searching: [] };
  mocks.arcade = { games: { dew_catcher: { bestScore: 0, plays: 0, used: 0, cap: 3 }, refill_rush: { bestScore: 0, plays: 0, used: 0, cap: 3 } } };
});
afterEach(() => {
  vi.useRealTimers();
});

describe('WeeklyEcoMissions', () => {
  it('đầu tuần chưa làm gì: nhóm có tên đọc được, ba ô 0/1, 0/3, 0/5, đều là nút, đếm 0/3, không huy hiệu', async () => {
    const { container } = await renderStrip();
    expect(screen.getByRole('group', { name: 'Nhiệm vụ tuần này, đã xong 0 trên 3' })).toBeInTheDocument();
    expect(screen.getByText('Nhiệm vụ tuần')).toBeInTheDocument();
    // "0/3" cũng là tiến độ của ô Chơi game xanh: đọc đúng dòng tiêu đề.
    expect(container.querySelector('.tubu-weco-head')).toHaveTextContent('Nhiệm vụ tuần0/3');
    expect(pill('scan')).toHaveTextContent('Quét đơn sàn');
    expect(pill('scan')).toHaveTextContent('0/1');
    expect(pill('play')).toHaveTextContent('Chơi game xanh');
    expect(pill('play')).toHaveTextContent('0/3');
    expect(pill('care')).toHaveTextContent('Chăm cây');
    expect(pill('care')).toHaveTextContent('0/5');
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(screen.queryByTestId('weekly-eco-badge')).toBeNull();
  });

  it('chạm ô chưa xong gọi onGo đúng nhiệm vụ', async () => {
    const { onGo } = await renderStrip();
    fireEvent.click(pill('scan'));
    fireEvent.click(pill('play'));
    fireEvent.click(pill('care'));
    expect(onGo.mock.calls.map((c) => c[0])).toEqual(['scan', 'play', 'care']);
  });

  it('tiến độ: lượt quét hợp lệ trong tuần làm ô quét xong (không còn là nút), ván trên máy và chuỗi chăm cây hiện đúng số', async () => {
    mocks.claims = { data: [{ id: 'c1', kind: 'SCAN', createdAt: '2026-11-24T02:00:00Z', state: 'CREDITED' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] };
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T05:00:00Z'));
    recordWeeklyRun(window.localStorage, new Date('2026-11-24T06:00:00Z'));
    await renderStrip({ streakDays: 2, lastCheckInAt: '2026-11-24T08:00:00+07:00' });
    await waitFor(() => expect(pill('scan').getAttribute('data-done')).toBe('true'));
    expect(pill('scan').tagName).not.toBe('BUTTON');
    expect(pill('scan')).toHaveAccessibleName('Quét đơn sàn: đã xong 1/1');
    expect(pill('play')).toHaveTextContent('2/3');
    expect(pill('care')).toHaveTextContent('2/5');
    expect(screen.getByText('1/3')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2);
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
    await renderStrip();
    await waitFor(() => expect(mocks.claimCalls).toBe(1));
    expect(pill('scan').getAttribute('data-done')).toBe('false');
    expect(pill('scan')).toHaveTextContent('0/1');
  });

  it('ván vừa gửi: ghi vào bộ đếm rồi trạng thái mini game tải lại thì ô Chơi game xanh đổi số, không cần tải lại trang', async () => {
    await renderStrip();
    expect(pill('play')).toHaveTextContent('0/3');
    await waitFor(() => expect(client.getQueryState(['game', 'arcade'])?.status).toBe('success'));
    act(() => {
      recordWeeklyRun(window.localStorage);
      recordWeeklyRun(window.localStorage);
    });
    // Đồng hồ giả đứng yên: để lần tải lại có mốc `dataUpdatedAt` mới như ngoài đời (hai lần tải không bao giờ cùng một mili giây).
    vi.setSystemTime(new Date(WED.getTime() + 5_000));
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['game'] });
    });
    await waitFor(() => expect(pill('play')).toHaveTextContent('2/3'));
  });

  it('ván chơi trên web (máy chủ đếm, `weekRuns`): Mini App hiện đúng tiến độ và tô ngày đó ở Chăm cây; gộp max từng ngày với máy', async () => {
    // Thứ 2 (23/11) chơi 2 ván trên web; hôm nay (Thứ 4) máy này đã ghi 1 ván, máy chủ cũng đếm 1: không cộng đôi.
    mocks.arcade = { ...(mocks.arcade as object), weekRuns: { '2026-11-23': 2, '2026-11-25': 1, '2026-11-16': 5 } };
    recordWeeklyRun(window.localStorage);
    await renderStrip();
    await waitFor(() => expect(pill('play')).toHaveTextContent('3/3'));
    // Thứ 2 và hôm nay có ván, Thứ 3 trống: chuỗi chăm vườn dài nhất là 1.
    expect(pill('care')).toHaveTextContent('1/5');
  });

  it('cờ quét đơn sàn tắt: chỉ còn hai ô, không gọi lịch sử quét', async () => {
    mocks.scanOn = false;
    const { container } = await renderStrip();
    expect(screen.queryByTestId('weekly-eco-scan')).toBeNull();
    expect(screen.getByRole('group', { name: 'Nhiệm vụ tuần này, đã xong 0 trên 2' })).toBeInTheDocument();
    expect(container.querySelector('[data-count="2"]')).not.toBeNull();
    await waitFor(() => expect(client.getQueryState(['game', 'arcade'])?.status).toBe('success'));
    expect(mocks.claimCalls).toBe(0);
  });

  it('xong cả ba: khối co về một dòng với huy hiệu SVG Xanh Tuần, không còn danh sách ô, đếm 3/3', async () => {
    vi.setSystemTime(FRI);
    mocks.claims = { data: [{ id: 'c1', kind: 'SCAN', createdAt: '2026-11-24T02:00:00Z', state: 'PENDING' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] };
    for (const day of ['2026-11-24', '2026-11-25', '2026-11-26']) recordWeeklyRun(window.localStorage, new Date(`${day}T05:00:00Z`));
    await renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: true });
    await waitFor(() => expect(screen.getByTestId('weekly-eco-badge')).toBeInTheDocument());
    expect(screen.getByTestId('weekly-eco').getAttribute('data-all-done')).toBe('true');
    expect(screen.getByText('Huy hiệu Xanh Tuần')).toBeInTheDocument();
    expect(screen.getByText('3/3')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByTestId('weekly-eco-scan')).toBeNull();
    expect(screen.getByTestId('weekly-eco-badge').tagName.toLowerCase()).toBe('svg');
  });

  it('chưa tải xong cấu hình: không vẽ gì, tải xong mới hiện', async () => {
    mocks.cfgLoaded = false;
    const view = mountStrip();
    await waitFor(() => expect(client.getQueryState(['game', 'arcade'])?.status).toBe('success'));
    expect(screen.queryByTestId('weekly-eco')).toBeNull();
    mocks.cfgLoaded = true;
    view.rerender(
      <QueryClientProvider client={client}>
        <WeeklyEcoMissions streakDays={undefined} lastCheckInAt={null} activeToday={false} onGo={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId('weekly-eco')).toBeInTheDocument();
  });

  it('còn chờ lịch sử quét: chưa vẽ để không nháy huy hiệu hay ô quét sai, về rồi mới hiện', async () => {
    mountStrip();
    expect(screen.queryByTestId('weekly-eco')).toBeNull();
    expect(await screen.findByTestId('weekly-eco')).toBeInTheDocument();
  });

  it('bỏ một ngày: Chăm cây đã xong trong tuần vẫn xong khi các ô cũ hiện lại "chưa làm"', async () => {
    vi.setSystemTime(FRI);
    const friday = await renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: true });
    expect(pill('care')).toHaveTextContent('5/5');
    expect(pill('care').getAttribute('data-done')).toBe('true');
    friday.unmount();
    // Chủ nhật 29/11, không điểm danh Thứ 7: chuỗi máy chủ không còn phủ Thứ 2 tới Thứ 5, các ô chỉ còn Thứ 6.
    vi.setSystemTime(new Date('2026-11-29T03:00:00Z'));
    await renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: false });
    expect(pill('care')).toHaveTextContent('5/5');
    expect(pill('care').getAttribute('data-done')).toBe('true');
  });

  it('chưa từng xong thì bỏ ngày vẫn chỉ tính chuỗi liên tiếp trong các ô', async () => {
    vi.setSystemTime(new Date('2026-11-29T03:00:00Z'));
    await renderStrip({ streakDays: 5, lastCheckInAt: '2026-11-27T08:00:00+07:00', activeToday: false });
    expect(pill('care')).toHaveTextContent('0/5');
  });
});
