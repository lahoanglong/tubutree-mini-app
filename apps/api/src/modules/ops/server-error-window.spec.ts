import { ServerErrorWindow, routeLabelOf, SERVER_ERROR_WINDOW_MINUTES, SERVER_ERROR_MAX_KEYS_PER_MINUTE } from './server-error-window';

const T0 = new Date('2026-12-12T03:00:30.000Z');
const at = (min: number, sec = 0) => new Date(T0.getTime() + min * 60_000 + sec * 1000);

describe('ServerErrorWindow (W238)', () => {
  it('chưa có lỗi nào: tổng 0, không có dòng, windowMinutes = 5', () => {
    const w = new ServerErrorWindow(T0);
    expect(w.snapshot(T0)).toMatchObject({ windowMinutes: SERVER_ERROR_WINDOW_MINUTES, total: 0, byStatus: [], routes: [] });
  });

  it('đếm theo route + mã: gom nhiều mã của cùng route, xếp nhiều nhất trước, hoà thì theo tên', () => {
    const w = new ServerErrorWindow(T0);
    for (let i = 0; i < 3; i++) w.record('POST /api/orders', 500, at(0, i));
    w.record('POST /api/orders', 503, at(0, 10));
    w.record('GET /api/products/:slug', 502, at(1));
    w.record('GET /api/cart', 500, at(1));
    const s = w.snapshot(at(2));
    expect(s.total).toBe(6);
    expect(s.byStatus).toEqual([{ status: 500, count: 4 }, { status: 502, count: 1 }, { status: 503, count: 1 }]);
    expect(s.routes).toEqual([
      { route: 'POST /api/orders', count: 4, statuses: [{ status: 500, count: 3 }, { status: 503, count: 1 }] },
      { route: 'GET /api/cart', count: 1, statuses: [{ status: 500, count: 1 }] },
      { route: 'GET /api/products/:slug', count: 1, statuses: [{ status: 502, count: 1 }] },
    ]);
  });

  it('cửa sổ trượt 5 phút: lỗi cũ hơn rơi ra, lỗi trong cửa sổ còn', () => {
    const w = new ServerErrorWindow(T0);
    w.record('GET /api/a', 500, at(0)); // 03:00:30
    w.record('GET /api/b', 500, at(4)); // 03:04:30
    expect(w.snapshot(at(4, 20)).total).toBe(2); // 03:04:50: cả hai còn (bucket 03:00 nằm trong 5 phút gần nhất)
    const later = w.snapshot(at(5, 40)); // 03:06:10: bucket 03:00 đã ra khỏi cửa sổ 03:02–03:06
    expect(later.total).toBe(1);
    expect(later.routes.map((r) => r.route)).toEqual(['GET /api/b']);
    expect(w.snapshot(at(12)).total).toBe(0);
  });

  it('chỉ báo `partial` + `since` khi tiến trình mới chạy chưa đủ cửa sổ; đủ rồi thì partial = false', () => {
    const w = new ServerErrorWindow(T0);
    expect(w.snapshot(at(2))).toMatchObject({ partial: true, since: T0.toISOString() });
    expect(w.snapshot(at(5, 1)).partial).toBe(false);
  });

  it('chặn số khoá khác nhau trong một phút: vượt trần thì gom vào "(khác)", tổng vẫn đúng', () => {
    const w = new ServerErrorWindow(T0);
    for (let i = 0; i < SERVER_ERROR_MAX_KEYS_PER_MINUTE + 25; i++) w.record(`GET /api/r${i}`, 500, at(0));
    const s = w.snapshot(at(0, 5));
    expect(s.total).toBe(SERVER_ERROR_MAX_KEYS_PER_MINUTE + 25);
    expect(s.routes.some((r) => r.route === '(khác)' && r.count === 25)).toBe(true);
  });

  it('không bao giờ ném với đầu vào xấu: mã ngoài 500–599, giờ không hợp lệ, route rỗng', () => {
    const w = new ServerErrorWindow(T0);
    expect(() => w.record('GET /x', 404, T0)).not.toThrow();
    expect(() => w.record('GET /x', Number.NaN, T0)).not.toThrow();
    expect(() => w.record('GET /x', 500, new Date('x'))).not.toThrow();
    expect(() => w.record('', 500, T0)).not.toThrow();
    const s = w.snapshot(T0);
    expect(s.total).toBe(1); // chỉ lượt route rỗng (đếm là "(không rõ)"); 404, NaN, giờ xấu bị bỏ
    expect(s.routes[0]!.route).toBe('(không rõ)');
  });

  it('chỉ giữ vài phút gần nhất trong bộ nhớ (không phình theo thời gian)', () => {
    const w = new ServerErrorWindow(T0);
    for (let m = 0; m < 120; m++) w.record('GET /api/a', 500, at(m));
    expect(w.bucketCount()).toBeLessThanOrEqual(SERVER_ERROR_WINDOW_MINUTES + 2);
  });
});

describe('routeLabelOf', () => {
  it('dùng khuôn route (không có id/query), kèm phương thức', () => {
    expect(routeLabelOf({ method: 'GET', baseUrl: '', route: { path: '/api/orders/:code' } })).toBe('GET /api/orders/:code');
    expect(routeLabelOf({ method: 'post', baseUrl: '/api', route: { path: '/orders' } })).toBe('POST /api/orders');
  });
  it('không khớp route (404 sớm, lỗi trước routing) hoặc route dạng RegExp: "(không rõ)", không bao giờ lộ URL thật', () => {
    expect(routeLabelOf({ method: 'GET', baseUrl: '', route: undefined })).toBe('GET (không rõ)');
    expect(routeLabelOf({ method: 'GET', baseUrl: '', route: { path: /x/ } })).toBe('GET (không rõ)');
    expect(routeLabelOf({ method: undefined, baseUrl: undefined, route: undefined })).toBe('(không rõ)');
  });
  it('cắt route quá dài', () => {
    expect(routeLabelOf({ method: 'GET', baseUrl: '', route: { path: `/${'a'.repeat(500)}` } }).length).toBeLessThanOrEqual(130);
  });
});
