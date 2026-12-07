// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

type Call = { method: string; path: string; body?: unknown };
const m = vi.hoisted(() => ({
  calls: [] as Call[],
  data: {} as Record<string, unknown>,
  fail: {} as Record<string, unknown>,
  pos: { mode: 'ok' as 'ok' | 'denied' },
}));

vi.mock('@/lib/core-http', () => {
  const run = async (method: string, path: string, body?: unknown) => {
    m.calls.push({ method, path, body });
    const key = `${method} ${path}`;
    if (key in m.fail) throw m.fail[key];
    if (!(key in m.data)) throw new Error(`chưa mock ${key}`);
    const v = m.data[key];
    return typeof v === 'function' ? (v as () => unknown)() : v;
  };
  return { coreHttp: { get: (p: string) => run('GET', p), post: (p: string, b?: unknown) => run('POST', p, b), patch: vi.fn(), put: vi.fn(), delete: vi.fn() } };
});
vi.mock('@/components/mini-app-only-notice', () => ({ MiniAppOnlyNotice: () => <div data-testid="miniapp-only">Mở trên Zalo</div> }));
vi.mock('@/lib/browser-location', async (orig) => {
  const real = await orig<typeof import('@/lib/browser-location')>();
  return {
    ...real,
    getBrowserPosition: async () => {
      if (m.pos.mode === 'denied') throw new real.BrowserLocationError('Bạn cần cho phép trình duyệt dùng vị trí để chấm công.');
      return { lat: 10.7769, lng: 106.7009 };
    },
  };
});

import { ApiError } from '@/lib/client-api';
import { TodayCard, WEB_HEARTBEAT_MAX_FAILS, WEB_HEARTBEAT_MS, openableShifts } from './today-card';

let mounted: Rendered[] = [];
const iso = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const SHIFT = { id: 'sh1', staffId: 'u1', workDate: iso(0), startAt: iso(-1), endAt: iso(3), approvedStart: null, approvedEnd: null, status: 'APPROVED' };
const OPEN = { id: 'se1', shiftId: 'sh1', staffId: 'u1', checkinAt: iso(-1), checkoutAt: null, isLate: false, lastHeartbeatAt: iso(0) };
const CONSENT_OFF = { required: false, accepted: false, acceptedAt: null, textVersion: 'v1', text: 'Chữ đồng ý' };

async function mount() {
  const r = render(<TodayCard />);
  mounted.push(r);
  await flush();
  return r;
}
const btn = (r: Rendered, text: string) => [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;
const press = async (r: Rendered, text: string) => {
  const b = btn(r, text);
  expect(b, text).toBeDefined();
  await act(async () => click(b!));
  await flush(10);
};

beforeEach(() => {
  window.sessionStorage.clear();
  m.calls.length = 0;
  m.fail = {};
  m.pos.mode = 'ok';
  m.data = {
    'GET /staff/attendance/status': { shifts: [SHIFT], openSession: null, webCheckin: true },
    'GET /staff/consent/location': CONSENT_OFF,
    'POST /staff/attendance/checkin': { sessionId: 'se1', isLate: false },
    'POST /staff/attendance/checkout': { checkedOut: true },
    'POST /staff/attendance/heartbeat': { open: true },
  };
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
  vi.useRealTimers();
});

describe('TodayCard (TB-87)', () => {
  it('cờ tắt (webCheckin thiếu/false): giữ chữ cũ, KHÔNG có nút Vào ca/Ra ca, hiện chỉ dẫn Mini App, không gọi consent', async () => {
    for (const status of [{ shifts: [SHIFT], openSession: null }, { shifts: [SHIFT], openSession: null, webCheckin: false }]) {
      m.data['GET /staff/attendance/status'] = status;
      m.calls.length = 0;
      const r = await mount();
      expect(r.container.textContent).toContain('Cần ở đúng mạng WiFi công ty & trong vùng để chấm công.');
      expect(r.container.querySelector('[data-testid="web-checkin"]')).toBeNull();
      expect(btn(r, 'Vào ca')).toBeUndefined();
      expect(r.container.querySelector('[data-testid="miniapp-only"]')).not.toBeNull();
      expect(m.calls.some((c) => c.path.includes('consent'))).toBe(false);
      r.unmount();
      mounted = [];
    }
  });

  it('cờ bật: Vào ca gửi toạ độ trình duyệt cho đúng ca, không hiện chỉ dẫn Mini App', async () => {
    const r = await mount();
    expect(r.container.querySelector('[data-testid="miniapp-only"]')).toBeNull();
    await press(r, 'Vào ca');
    const call = m.calls.find((c) => c.path === '/staff/attendance/checkin')!;
    expect(call.body).toEqual({ shiftId: 'sh1', lat: 10.7769, lng: 106.7009 });
    expect(r.container.textContent).toContain('Đã vào ca.');
  });

  it('đang trong ca: nút Ra ca gọi checkout', async () => {
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT], openSession: OPEN, webCheckin: true };
    const r = await mount();
    expect(btn(r, 'Vào ca')).toBeUndefined();
    await press(r, 'Ra ca');
    expect(m.calls.some((c) => c.path === '/staff/attendance/checkout')).toBe(true);
  });

  it('ngoài Wi-Fi kho (máy chủ từ chối): hiện đúng lời máy chủ, đúng MỘT lần gọi, không tự thử lại', async () => {
    m.fail['POST /staff/attendance/checkin'] = new ApiError('Bạn cần kết nối WiFi công ty để chấm công.', 400, 'BAD_REQUEST');
    const r = await mount();
    await press(r, 'Vào ca');
    expect(r.container.querySelector('[role="alert"]')?.textContent).toContain('WiFi công ty');
    await act(async () => new Promise((res) => setTimeout(res, 50)));
    expect(m.calls.filter((c) => c.path === '/staff/attendance/checkin')).toHaveLength(1);
  });

  it('không có quyền vị trí của trình duyệt: báo lỗi, KHÔNG gọi checkin', async () => {
    m.pos.mode = 'denied';
    const r = await mount();
    await press(r, 'Vào ca');
    expect(r.container.querySelector('[role="alert"]')?.textContent).toContain('cho phép trình duyệt');
    expect(m.calls.some((c) => c.path === '/staff/attendance/checkin')).toBe(false);
  });

  it('cờ đồng ý định vị bật mà chưa đồng ý: hiện chữ đồng ý, khoá Vào ca; đồng ý xong mở khoá (nguồn web)', async () => {
    let accepted = false;
    m.data['GET /staff/consent/location'] = () => ({ ...CONSENT_OFF, required: true, accepted });
    m.data['POST /staff/consent/location'] = () => {
      accepted = true;
      return { ...CONSENT_OFF, required: true, accepted: true };
    };
    const r = await mount();
    expect(r.container.querySelector('[data-testid="web-checkin-consent"]')?.textContent).toContain('Chữ đồng ý');
    expect(btn(r, 'Vào ca')!.disabled).toBe(true);
    await press(r, 'Tôi đồng ý');
    expect(m.calls.find((c) => c.method === 'POST' && c.path === '/staff/consent/location')!.body).toEqual({ textVersion: 'v1', source: 'web' });
    expect(r.container.querySelector('[data-testid="web-checkin-consent"]')).toBeNull();
    expect(btn(r, 'Vào ca')!.disabled).toBe(false);
  });

  it('chạm đúp Vào ca trong cùng tick: chỉ một lần checkin', async () => {
    const r = await mount();
    const b = btn(r, 'Vào ca')!;
    await act(async () => {
      click(b);
      click(b);
    });
    await flush(10);
    expect(m.calls.filter((c) => c.path === '/staff/attendance/checkin')).toHaveLength(1);
  });

  it('heartbeat mỗi 3 phút; 3 nhịp lỗi liên tiếp thì DỪNG và báo, không gọi thêm', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.sessionStorage.setItem('tt-web-checkin-session', 'se1');
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT], openSession: OPEN, webCheckin: true };
    const r = await mount();
    await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS));
    expect(m.calls.filter((c) => c.path === '/staff/attendance/heartbeat')).toHaveLength(1);
    expect(m.calls.find((c) => c.path === '/staff/attendance/heartbeat')!.body).toEqual({ lat: 10.7769, lng: 106.7009 });
    m.fail['POST /staff/attendance/heartbeat'] = new ApiError('Bạn đang ngoài vùng.', 400, 'BAD_REQUEST');
    for (let i = 0; i < WEB_HEARTBEAT_MAX_FAILS + 3; i++) await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS));
    expect(m.calls.filter((c) => c.path === '/staff/attendance/heartbeat')).toHaveLength(1 + WEB_HEARTBEAT_MAX_FAILS);
    expect(r.container.textContent).toContain('Không gửi được vị trí');
  });

  it('heartbeat báo closed (máy chủ tự ra ca): báo và tải lại trạng thái, dừng nhịp', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.sessionStorage.setItem('tt-web-checkin-session', 'se1');
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT], openSession: OPEN, webCheckin: true };
    m.data['POST /staff/attendance/heartbeat'] = { open: false, closed: true, reason: 'OUT_OF_RANGE' };
    const r = await mount();
    await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS));
    expect(r.container.textContent).toContain('Đã tự ra ca');
    await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS * 2));
    expect(m.calls.filter((c) => c.path === '/staff/attendance/heartbeat')).toHaveLength(1);
  });

  it('cờ tắt: không có heartbeat dù đang trong ca', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT], openSession: OPEN };
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS * 2));
    expect(m.calls.some((c) => c.path === '/staff/attendance/heartbeat')).toBe(false);
  });
});

describe('TodayCard: sửa theo review Opus', () => {
  it('nhiều ca: mỗi ca một nút, bấm ca 2 gửi đúng shiftId', async () => {
    const S2 = { ...SHIFT, id: 'sh2', startAt: iso(4), endAt: iso(8) };
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT, S2], openSession: null, webCheckin: true };
    const r = await mount();
    const btns = [...r.container.querySelectorAll('button')].filter((b) => b.textContent?.includes('Vào ca'));
    expect(btns).toHaveLength(2);
    await act(async () => click(btns[1]!));
    await flush(10);
    expect((m.calls.find((c) => c.path === '/staff/attendance/checkin')!.body as { shiftId: string }).shiftId).toBe('sh2');
  });

  it('ca mở ở nơi khác (không phải tab này): KHÔNG gửi heartbeat', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT], openSession: OPEN, webCheckin: true };
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS * 2));
    expect(m.calls.some((c) => c.path === '/staff/attendance/heartbeat')).toBe(false);
  });

  it('tab ẩn: bỏ nhịp heartbeat', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.sessionStorage.setItem('tt-web-checkin-session', 'se1');
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT], openSession: OPEN, webCheckin: true };
    const spy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS * 2));
    expect(m.calls.some((c) => c.path === '/staff/attendance/heartbeat')).toBe(false);
    spy.mockRestore();
  });

  it('heartbeat trả open:false (ca đã đóng nơi khác): dừng nhịp, tải lại trạng thái', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.sessionStorage.setItem('tt-web-checkin-session', 'se1');
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT], openSession: OPEN, webCheckin: true };
    m.data['POST /staff/attendance/heartbeat'] = { open: false };
    await mount();
    const before = m.calls.filter((c) => c.path === '/staff/attendance/status').length;
    await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS));
    await act(async () => vi.advanceTimersByTimeAsync(WEB_HEARTBEAT_MS * 2));
    expect(m.calls.filter((c) => c.path === '/staff/attendance/heartbeat')).toHaveLength(1);
    expect(m.calls.filter((c) => c.path === '/staff/attendance/status').length).toBeGreaterThan(before);
  });

  it('ra ca lỗi (ca đã đóng nơi khác): báo lỗi và tải lại trạng thái', async () => {
    m.data['GET /staff/attendance/status'] = { shifts: [SHIFT], openSession: OPEN, webCheckin: true };
    m.fail['POST /staff/attendance/checkout'] = new ApiError('Không có ca đang mở.', 400, 'BAD_REQUEST');
    const r = await mount();
    const before = m.calls.filter((c) => c.path === '/staff/attendance/status').length;
    await press(r, 'Ra ca');
    expect(r.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(m.calls.filter((c) => c.path === '/staff/attendance/status').length).toBeGreaterThan(before);
  });

  it('vào ca bị từ chối vì thiếu đồng ý (cờ bật khi tab mở): tải lại trạng thái đồng ý', async () => {
    m.fail['POST /staff/attendance/checkin'] = new ApiError('Cần đồng ý.', 403, 'staff_consent_required');
    const r = await mount();
    const before = m.calls.filter((c) => c.path === '/staff/consent/location').length;
    await press(r, 'Vào ca');
    expect(m.calls.filter((c) => c.path === '/staff/consent/location').length).toBeGreaterThan(before);
  });
});

describe('openableShifts', () => {
  it('chỉ ca chưa kết thúc; hết ca thì rỗng', () => {
    const past = { ...SHIFT, id: 'a', endAt: iso(-2) } as never;
    expect(openableShifts([past, SHIFT as never]).map((x) => x.id)).toEqual(['sh1']);
    expect(openableShifts([past])).toEqual([]);
    expect(openableShifts([])).toEqual([]);
  });
});
