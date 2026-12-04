// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cfg = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@tubutree/app-core/api/config', async (orig) => ({ ...(await orig<typeof import('@tubutree/app-core/api/config')>()), getPublicConfig: cfg.get }));
import { CLIENT_ERROR_MAX_PER_SESSION, clientErrorPayload, errorKindOf, hashMessage, normalizeMessage, reportClientError, resetClientErrorLedger, routeTemplate } from './client-error-report';
import { WEB_DYNAMIC_ROUTES, routeTemplate as screenRouteTemplate } from './analytics';

// Luật props của máy chủ cho client_error (apps/api/src/modules/analytics/event-props.ts): kind TOKEN, messageHash ID, route ROUTE.
const TOKEN = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const ROUTE = /^\/[A-Za-z0-9/:._~%-]{0,199}$/;

// Message chỉ khác nhau ở CHỮ (số bị chuẩn hoá nên không dùng số để tạo lỗi khác nhau).
const LETTER = 'abcdefghijklmnop';
const PHONE = '0912345678';
const EMAIL = 'khach.hang@example.com';

beforeEach(() => {
  sessionStorage.clear();
  resetClientErrorLedger();
  cfg.get.mockReset();
});

describe('hashMessage', () => {
  it('cùng thuật toán với Mini App (ổn định, base36), không lộ message', () => {
    expect(hashMessage('')).toBe('0');
    expect(hashMessage('abc')).toBe((((97 * 31 + 98) * 31 + 99) | 0).toString(36));
    expect(hashMessage('Loading chunk 6710 failed.')).toBe(hashMessage('Loading chunk 6710 failed.'));
    expect(hashMessage('a')).not.toBe(hashMessage('b'));
    expect(hashMessage(`x${PHONE}${EMAIL}`)).not.toContain(PHONE);
  });
  it('chuẩn hoá trước khi băm: số thành "#", email thành "@"; câu lỗi chỉ khác ở SĐT/mã khách ra CÙNG mã băm (không còn gì để dò ngược)', () => {
    expect(normalizeMessage(`Không tìm thấy khách ${PHONE} (${EMAIL})`)).toBe('Không tìm thấy khách # (@)');
    expect(hashMessage(`Không tìm thấy khách ${PHONE}`)).toBe(hashMessage('Không tìm thấy khách 0987654321'));
    // Không dò ngược được: mọi số cho cùng một mã.
    const codes = new Set(Array.from({ length: 200 }, (_, i) => hashMessage(`khách 09${String(i).padStart(8, '0')}`)));
    expect(codes.size).toBe(1);
  });
  it('cắt message trước khi hash: chuỗi dài vô hạn cùng 500 ký tự đầu ra cùng mã', () => {
    expect(hashMessage('a'.repeat(500) + 'XYZ')).toBe(hashMessage('a'.repeat(500)));
  });
});

describe('routeTemplate', () => {
  it('bỏ query và #, giữ đường dẫn tĩnh', () => {
    expect(routeTemplate('/gio-hang?utm=zalo&sdt=0912345678#k=abc')).toBe('/gio-hang');
    expect(routeTemplate('/')).toBe('/');
    expect(routeTemplate('')).toBe('/');
    expect(routeTemplate(null)).toBe('/');
    expect(routeTemplate('/tai-khoan/thong-bao')).toBe('/tai-khoan/thong-bao');
  });
  it('dùng đúng bảng route động của screen_viewed (không tự viết lại): cùng mẫu cho cùng trang, nên chia được tỉ lệ lỗi theo trang', () => {
    for (const p of ['/cam-nang/chu-de/abc', '/cam-nang/video/x', '/cam-nang/bai-viet-1', '/chinh-sach/doi-tra', '/mua-chung/x', '/san-pham/serum-1', '/don/TB7K4M', '/gio-hang', '/doi-rac']) {
      expect(routeTemplate(p), p).toBe(screenRouteTemplate(p));
    }
    expect(routeTemplate('/chinh-sach/doi-tra')).toBe('/chinh-sach/:loai');
    expect(routeTemplate('/cam-nang/chu-de/abc')).toBe('/cam-nang/chu-de/:slug');
  });
  it('mọi route động đã khai: mỗi ô tham số điền một mẫu (slug, cuid, uuid) đều ra ĐÚNG mẫu route của screen_viewed (lớp thứ hai không làm hai sự kiện lệch nhau)', () => {
    const samples = ['serum-bo-ket', 'clx8k2m9a0001abcdxyz12345', '3f2a9c1e-4b5d-4e6f-8a7b-1c2d3e4f5a6b', 'TB7K4M'];
    for (const template of WEB_DYNAMIC_ROUTES) {
      for (const v of samples) {
        const path = template.replace(/:[A-Za-z]+/g, v);
        expect(routeTemplate(path), path).toBe(screenRouteTemplate(path));
        expect(routeTemplate(path), path).toBe(template);
      }
    }
  });
  it('id yêu cầu đổi rác, bài cộng đồng, khoá học, sản phẩm bản cũ không lọt vào route (cuid, uuid, slug)', () => {
    expect(routeTemplate('/doi-rac/yeu-cau/clx8k2m9a0001abcdxyz12345')).toBe('/doi-rac/yeu-cau/:id');
    expect(routeTemplate('/doi-rac/yeu-cau/clx8k2m9a0001abcdxyz12345/sua')).toBe('/doi-rac/yeu-cau/:id/sua');
    expect(routeTemplate('/doi-rac/xong/3f2a9c1e-4b5d-4e6f-8a7b-1c2d3e4f5a6b')).toBe('/doi-rac/xong/:id');
    expect(routeTemplate('/cong-dong/abc123')).toBe('/cong-dong/:id');
    expect(routeTemplate('/hoc-vien/khoa-1')).toBe('/hoc-vien/:courseId');
    expect(routeTemplate('/product/nuoc-rua-chen')).toBe('/product/:slug');
  });
  it('phần động thành mẫu: slug, mã đơn, mã mời không đi vào analytics', () => {
    expect(routeTemplate('/san-pham/serum-bo-ket-1abc')).toBe('/san-pham/:slug');
    expect(routeTemplate('/don/TB7K4M')).toBe('/don/:code');
    expect(routeTemplate('/tai-khoan/don-hang/TB7K4M')).toBe('/tai-khoan/don-hang/:code');
    expect(routeTemplate('/thanh-toan/chuyen-khoan/TB7K4M')).toBe('/thanh-toan/chuyen-khoan/:code');
    expect(routeTemplate('/moi/ABC123')).toBe('/moi/:code');
    expect(routeTemplate('/khoi-phuc/hintabc')).toBe('/khoi-phuc/:hint');
    expect(routeTemplate('/san-pham')).toBe('/san-pham');
  });
  it('đoạn trông như SĐT, email hay quá dài bị thay; ký tự lạ thành "_"; luôn hợp lệ với luật route của máy chủ và ≤ 200 ký tự', () => {
    const odd = [`/lien-he/${PHONE}`, `/x/${EMAIL}`, `/x/${'a'.repeat(80)}`, '/x/y z<script>', `/${'seg/'.repeat(80)}`, '/khong-dau-%C4%91'];
    for (const p of odd) {
      const r = routeTemplate(p);
      expect(r, p).toMatch(ROUTE);
      expect(r.length).toBeLessThanOrEqual(200);
      expect(r).not.toContain(PHONE);
      expect(r).not.toContain('@');
    }
    expect(routeTemplate(`/lien-he/${PHONE}`)).toBe('/lien-he/:x');
  });
});

describe('clientErrorPayload', () => {
  it('chỉ ba khoá kind, messageHash, route; message gốc (có SĐT, email) không có trong payload; hợp lệ với luật máy chủ', () => {
    const err = new Error(`Lỗi đơn của ${EMAIL} gọi ${PHONE} tại /don/TB7K4M?k=secret`);
    const p = clientErrorPayload(err, '/don/TB7K4M?k=secret#k=zzz');
    expect(Object.keys(p).sort()).toEqual(['kind', 'messageHash', 'route']);
    expect(p).toEqual({ kind: 'render', messageHash: hashMessage(err.message), route: '/don/:code' });
    const json = JSON.stringify(p);
    for (const leak of [PHONE, EMAIL, 'secret', 'TB7K4M', 'Lỗi đơn', '?']) expect(json).not.toContain(leak);
    expect(p.kind).toMatch(TOKEN);
    expect(p.messageHash).toMatch(ID);
    expect(p.route).toMatch(ROUTE);
  });
  it('lỗi không phải Error (chuỗi, undefined, đối tượng lạ, ném khi ép chuỗi) vẫn ra payload hợp lệ, không ném', () => {
    const hostile = { toString() { throw new Error('boom'); } };
    for (const e of ['chuỗi lỗi', undefined, null, 42, {}, hostile]) {
      const p = clientErrorPayload(e, '/gio-hang');
      expect(p.messageHash).toMatch(ID);
      expect(p.kind).toMatch(TOKEN);
    }
  });
  it('lỗi tải chunk là kind "chunk", còn lại "render"', () => {
    expect(errorKindOf(Object.assign(new Error('x'), { name: 'ChunkLoadError' }))).toBe('chunk');
    expect(errorKindOf(new Error('Loading chunk 12 failed.'))).toBe('chunk');
    expect(errorKindOf(new Error('Cannot read properties of undefined'))).toBe('render');
  });
});

describe('reportClientError (cờ, giới hạn tần suất, trùng)', () => {
  const make = (flag: boolean | 'throw' = true, path = '/gio-hang?x=1') => {
    const track = vi.fn();
    const readFlag = vi.fn(async () => {
      if (flag === 'throw') throw new Error('mạng');
      return flag;
    });
    return { track, readFlag, deps: { track, readFlag, disabled: () => false, pathname: () => path } };
  };

  it('cờ TẮT: không gửi gì, không ghi vào sổ giới hạn (bật cờ sau vẫn gửi được)', async () => {
    const off = make(false);
    expect(await reportClientError(new Error('a'), off.deps)).toBe('flag_off');
    expect(off.track).not.toHaveBeenCalled();
    const on = make(true);
    expect(await reportClientError(new Error('a'), on.deps)).toBe('sent');
  });

  it('đọc cờ lỗi (mất mạng) thì coi như tắt, không ném', async () => {
    const m = make('throw');
    expect(await reportClientError(new Error('a'), m.deps)).toBe('flag_off');
    expect(m.track).not.toHaveBeenCalled();
  });

  it('cờ BẬT: gửi đúng một sự kiện client_error với payload đã làm sạch (route không query)', async () => {
    const m = make(true, '/san-pham/serum-1?ref=0912345678');
    expect(await reportClientError(new Error(`lỗi ${PHONE}`), m.deps)).toBe('sent');
    expect(m.track).toHaveBeenCalledTimes(1);
    expect(m.track).toHaveBeenCalledWith('client_error', { kind: 'render', messageHash: hashMessage(`lỗi ${PHONE}`), route: '/san-pham/:slug' });
    expect(JSON.stringify(m.track.mock.calls)).not.toContain(PHONE);
  });

  it('cùng (kind, mã băm, route) chỉ gửi một lần mỗi phiên, không đọc cờ lần hai; cùng câu lỗi ở TRANG KHÁC vẫn được gửi (Next thay mọi lỗi server component bằng cùng một câu)', async () => {
    const m = make(true);
    expect(await reportClientError(new Error('lặp'), m.deps)).toBe('sent');
    expect(await reportClientError(new Error('lặp'), m.deps)).toBe('duplicate');
    expect(m.track).toHaveBeenCalledTimes(1);
    expect(m.readFlag).toHaveBeenCalledTimes(1);
  });

  it('cùng câu lỗi nhưng ở trang khác: gửi cả hai (đếm lỗi theo trang không bị mất trang thứ hai)', async () => {
    const track = vi.fn();
    const base = { track, readFlag: async () => true, disabled: () => false };
    const same = 'An error occurred in the Server Components render.';
    expect(await reportClientError(new Error(same), { ...base, pathname: () => '/san-pham/serum-1' })).toBe('sent');
    expect(await reportClientError(new Error(same), { ...base, pathname: () => '/thanh-toan' })).toBe('sent');
    expect(await reportClientError(new Error(same), { ...base, pathname: () => '/thanh-toan' })).toBe('duplicate');
    expect(track.mock.calls.map((c) => c[1].route)).toEqual(['/san-pham/:slug', '/thanh-toan']);
  });

  it(`tối đa ${CLIENT_ERROR_MAX_PER_SESSION} lần mỗi phiên: lỗi thứ ${CLIENT_ERROR_MAX_PER_SESSION + 1} bị chặn, không tốn lời gọi cấu hình`, async () => {
    const m = make(true);
    for (let i = 0; i < CLIENT_ERROR_MAX_PER_SESSION; i++) expect(await reportClientError(new Error(`lỗi ${LETTER[i]}`), m.deps)).toBe('sent');
    const calls = m.readFlag.mock.calls.length;
    expect(await reportClientError(new Error('lỗi mới'), m.deps)).toBe('limited');
    expect(m.track).toHaveBeenCalledTimes(CLIENT_ERROR_MAX_PER_SESSION);
    expect(m.readFlag.mock.calls.length).toBe(calls);
  });

  it('phiên mới (xoá sessionStorage) thì được gửi lại; sổ nằm trong sessionStorage chứ không phải localStorage', async () => {
    const m = make(true);
    await reportClientError(new Error('a'), m.deps);
    expect(sessionStorage.getItem('tubu_client_error_reports')).toContain('"count":1');
    expect(localStorage.getItem('tubu_client_error_reports')).toBeNull();
    sessionStorage.clear();
    resetClientErrorLedger();
    expect(await reportClientError(new Error('a'), m.deps)).toBe('sent');
  });

  it('hai lỗi khác nhau tới cùng lúc khi đang chờ đọc cờ: giới hạn vẫn đúng (đọc lại sổ sau khi chờ)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const track = vi.fn();
    const deps = { track, readFlag: async () => (await gate, true), disabled: () => false, pathname: () => '/' };
    const all = Array.from({ length: CLIENT_ERROR_MAX_PER_SESSION + 3 }, (_, i) => reportClientError(new Error(`đồng thời ${LETTER[i]}`), deps));
    release();
    const outcomes = await Promise.all(all);
    expect(outcomes.filter((o) => o === 'sent')).toHaveLength(CLIENT_ERROR_MAX_PER_SESSION);
    expect(track).toHaveBeenCalledTimes(CLIENT_ERROR_MAX_PER_SESSION);
  });

  it('sessionStorage bị chặn: vẫn giới hạn bằng sổ trong bộ nhớ, không ném', async () => {
    const m = make(true);
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    for (let i = 0; i < CLIENT_ERROR_MAX_PER_SESSION; i++) await reportClientError(new Error(`b ${LETTER[i]}`), { ...m.deps, storage: () => blocked });
    expect(await reportClientError(new Error('b-extra'), { ...m.deps, storage: () => blocked })).toBe('limited');
  });

  it('track ném thì trả "failed", không ném ra ngoài', async () => {
    const deps = { track: () => { throw new Error('x'); }, readFlag: async () => true, disabled: () => false, pathname: () => '/' };
    expect(await reportClientError(new Error('a'), deps)).toBe('failed');
  });
});

describe('reportClientError: Do Not Track và số lời gọi cấu hình (W346 sau rà Opus)', () => {
  it('khách bật Do Not Track: bỏ ngay, không đọc cờ, không gửi, không trừ lượt', async () => {
    const track = vi.fn();
    const readFlag = vi.fn(async () => true);
    expect(await reportClientError(new Error('a'), { track, readFlag, disabled: () => true, pathname: () => '/' })).toBe('disabled');
    expect(readFlag).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('tubu_client_error_reports')).toBeNull();
  });

  it('đường mặc định: cờ đọc ĐÚNG MỘT LẦN mỗi lần tải trang dù màn lỗi hiện nhiều lần, cờ tắt (mặc định) không sinh thêm lời gọi', async () => {
    cfg.get.mockResolvedValue({ webClientErrorReportEnabled: false });
    const track = vi.fn();
    const deps = { track, disabled: () => false, pathname: () => '/gio-hang' };
    for (let i = 0; i < 6; i++) expect(await reportClientError(new Error(`lỗi ${String.fromCharCode(97 + i)}`), deps)).toBe('flag_off');
    expect(cfg.get).toHaveBeenCalledTimes(1);
    expect(track).not.toHaveBeenCalled();
  });

  it('đường mặc định, cờ bật: đọc một lần rồi gửi; đọc cờ LỖI (API sập đúng lúc màn lỗi hiện) KHÔNG bị nhớ là tắt: lần sau API lại thì đọc lại và gửi được', async () => {
    cfg.get.mockResolvedValueOnce({ webClientErrorReportEnabled: true });
    const track = vi.fn();
    const deps = { track, disabled: () => false, pathname: () => '/gio-hang' };
    expect(await reportClientError(new Error('x lỗi'), deps)).toBe('sent');
    expect(track).toHaveBeenCalledTimes(1);
    resetClientErrorLedger();
    cfg.get.mockReset();
    cfg.get.mockRejectedValueOnce(new Error('API sập'));
    expect(await reportClientError(new Error('lỗi một'), deps)).toBe('flag_off');
    cfg.get.mockResolvedValue({ webClientErrorReportEnabled: true });
    expect(await reportClientError(new Error('lỗi hai'), deps)).toBe('sent');
    expect(cfg.get).toHaveBeenCalledTimes(2);
    // Đọc thành công thì được nhớ: các lần sau không đọc thêm.
    expect(await reportClientError(new Error('lỗi ba'), deps)).toBe('sent');
    expect(cfg.get).toHaveBeenCalledTimes(2);
  });
});
