import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAuthorized } from './auth';
import { EchoFilter } from './echo-filter';
import { loadEnv } from './env';
import { createEventPoster } from './event-post';
import type { BridgeEnv } from './env';
import { createServer } from './server';
import type { ZaloBridgeEvent } from './types';

const SECRET = 'S'.repeat(32);

describe('isAuthorized: ca biên', () => {
  it('không có chữ Bearer, chỉ có secret: false; "Bearer" thiếu dấu cách: false', () => {
    expect(isAuthorized(SECRET, SECRET)).toBe(false);
    expect(isAuthorized(`Bearer${SECRET}`, SECRET)).toBe(false);
    expect(isAuthorized(`bearer ${SECRET}`, SECRET)).toBe(false);
  });
  it('header rỗng hoặc undefined: false', () => {
    expect(isAuthorized('', SECRET)).toBe(false);
    expect(isAuthorized(undefined, SECRET)).toBe(false);
  });
  it('secret rỗng: "Bearer x" và "Bearer " (token rỗng) đều bị từ chối (e6066ec03: cùng luật safeEqualStrings của API; loadEnv còn chặn thêm lúc khởi động)', () => {
    expect(isAuthorized('Bearer x', '')).toBe(false);
    expect(isAuthorized('Bearer ', '')).toBe(false);
  });

  it('loadEnv từ chối secret rỗng hoặc ngắn hơn 32 ký tự nên hàm trên không bao giờ thấy secret rỗng ở chạy thật', () => {
    const base = { ZALO_BRIDGE_CREDENTIALS_KEY: Buffer.alloc(32, 1).toString('base64') };
    expect(() => loadEnv({ ...base, ZALO_BRIDGE_SECRET: '' })).toThrow('ít nhất 32');
    expect(() => loadEnv({ ...base })).toThrow('ít nhất 32');
    expect(() => loadEnv({ ...base, ZALO_BRIDGE_SECRET: 'a'.repeat(31) })).toThrow('ít nhất 32');
    expect(loadEnv({ ...base, ZALO_BRIDGE_SECRET: 'a'.repeat(32) }).ZALO_BRIDGE_SECRET).toHaveLength(32);
  });
  it('chỉ khớp đúng secret, không khớp tiền tố hay hậu tố', () => {
    expect(isAuthorized(`Bearer ${SECRET.slice(1)}`, SECRET)).toBe(false);
    expect(isAuthorized(`Bearer ${SECRET} `, SECRET)).toBe(false);
  });
});

const msg: ZaloBridgeEvent = { type: 'message', groupId: 'G1', msgId: 'M9', cliMsgId: 'C9', uidFrom: 'U', dName: 'n', isSelf: false, ts: 1, text: '#K7Q3 ok', imageUrl: null, quote: null };
const undo: ZaloBridgeEvent = { type: 'undo', groupId: 'G1', msgId: 'M9' };
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function poster(res: () => Response | Promise<Response>) {
  const fetchFn = vi.fn(async () => res());
  const notify = vi.fn(async () => undefined);
  return { post: createEventPoster({ url: 'http://api/e', secret: SECRET, fetchFn: fetchFn as unknown as typeof fetch, notify }), fetchFn, notify };
}

describe('createEventPoster: mã trả về và báo nhóm', () => {
  it('chỉ 2xx là ok: 299 ok, 300 retry (không phải ok)', async () => {
    expect(await poster(() => json(299)).post(msg)).toBe('ok');
    expect(await poster(() => json(300)).post(msg)).toBe('retry');
  });

  it('gửi kèm tín hiệu timeout (AbortSignal) để một API treo không giữ hộp thư đi mãi', async () => {
    const p = poster(() => json(200));
    await p.post(msg);
    const init = (p.fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('mã lạ chỉ báo lên nhóm với TIN NHẮN; sự kiện khác (undo) có unknownCode cũng không báo', async () => {
    const p = poster(() => json(200, { unknownCode: 'ABCD', notStored: 'gone', conflict: { routed: 'A', typed: 'B' } }));
    expect(await p.post(undo)).toBe('ok');
    expect(p.notify).not.toHaveBeenCalled();
  });

  it('tin chưa tới khách chỉ báo với tin nhắn, không báo với undo', async () => {
    const p = poster(() => json(200, { notStored: 'gone' }));
    await p.post(undo);
    expect(p.notify).not.toHaveBeenCalled();
    await p.post(msg);
    expect(p.notify).toHaveBeenCalledTimes(1);
  });

  it('xung đột mã chỉ báo khi CẢ routed và typed là chuỗi', async () => {
    const half = poster(() => json(200, { conflict: { routed: 'A' } }));
    await half.post(msg);
    expect(half.notify).not.toHaveBeenCalled();
    const full = poster(() => json(200, { conflict: { routed: 'A', typed: 'B' } }));
    await full.post(msg);
    expect(full.notify).toHaveBeenCalledWith({ idempotencyKey: 'conflict-M9', text: expect.stringContaining('#A') });
  });

  it('khoá chống trùng của mã lạ theo từng tin: hai tin khác nhau không dùng chung khoá', async () => {
    const p = poster(() => json(200, { unknownCode: 'ZZZZ' }));
    await p.post(msg);
    await p.post({ ...msg, msgId: 'M10' });
    const keys = (p.notify.mock.calls as unknown as { idempotencyKey: string }[][]).map((c) => c[0]!.idempotencyKey);
    expect(keys).toEqual(['unknown-M9', 'unknown-M10']);
  });

  it('báo nhóm không được await: thông báo treo vẫn trả ok ngay', async () => {
    const fetchFn = vi.fn(async () => json(200, { unknownCode: 'ABCD' }));
    const never = vi.fn(() => new Promise<unknown>(() => undefined));
    const post = createEventPoster({ url: 'http://api/e', secret: SECRET, fetchFn: fetchFn as unknown as typeof fetch, notify: never });
    await expect(Promise.race([post(msg), new Promise((r) => setTimeout(() => r('TREO'), 500))])).resolves.toBe('ok');
  });
});

describe('server: thân yêu cầu và đường dẫn', () => {
  let base: string;
  let close: () => Promise<void>;
  const client = { state: vi.fn(() => ({ state: 'CONNECTED' })), setGroup: vi.fn(async () => undefined), send: vi.fn(async () => ({ msgId: '1' })) };

  beforeEach(async () => {
    client.setGroup.mockClear();
    client.send.mockClear();
    const server = createServer(client as never, { ZALO_BRIDGE_SECRET: SECRET } as BridgeEnv);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => new Promise((r) => server.close(() => r()));
  });
  afterEach(() => close());

  const call = (method: string, path: string, body?: unknown, raw?: string) =>
    fetch(base + path, { method, headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });

  it('thân là mảng JSON: 400, không chạm client', async () => {
    const r = await call('POST', '/send', undefined, '[{"idempotencyKey":"k","text":"t"}]');
    expect(r.status).toBe(400);
    expect(client.send).not.toHaveBeenCalled();
  });

  it('PUT /config với thân là mảng: 400, không ghi', async () => {
    const r = await call('PUT', '/config', undefined, '[]');
    expect(r.status).toBe(400);
    expect(client.setGroup).not.toHaveBeenCalled();
  });

  it('thân không phải JSON: 400 (không phải 500)', async () => {
    expect((await call('POST', '/send', undefined, '{hỏng')).status).toBe(400);
  });

  it('thân quá 64KB: 413, không chạm client', async () => {
    const r = await call('POST', '/send', { idempotencyKey: 'k', text: 'x'.repeat(70_000) });
    expect(r.status).toBe(413);
    expect(client.send).not.toHaveBeenCalled();
  });

  it('thân ngay dưới 64KB vẫn nhận', async () => {
    const r = await call('POST', '/send', { idempotencyKey: 'k', text: 'x'.repeat(60_000) });
    expect(r.status).toBe(200);
  });

  it('send thiếu khoá chống trùng hoặc text rỗng: 400', async () => {
    expect((await call('POST', '/send', { text: 'a' })).status).toBe(400);
    expect((await call('POST', '/send', { idempotencyKey: '', text: 'a' })).status).toBe(400);
    expect((await call('POST', '/send', { idempotencyKey: 'k', text: '' })).status).toBe(400);
    expect((await call('POST', '/send', { idempotencyKey: 'k' })).status).toBe(400);
    expect(client.send).not.toHaveBeenCalled();
  });

  it('PUT /config groupId sai kiểu (số): 400, không ghi', async () => {
    expect((await call('PUT', '/config', { groupId: 123 })).status).toBe(400);
    expect(client.setGroup).not.toHaveBeenCalled();
  });

  it('đường dẫn có query vẫn khớp route: /health?x=1 là 200', async () => {
    expect((await call('GET', '/health?x=1')).status).toBe(200);
  });

  it('lỗi lạ không lộ nội dung lỗi ra ngoài: 500 chỉ có mã INTERNAL', async () => {
    client.send.mockRejectedValueOnce(new Error('BÍ-MẬT-NỘI-BỘ'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await call('POST', '/send', { idempotencyKey: 'k', text: 't' });
    const body = await r.text();
    err.mockRestore();
    expect(r.status).toBe(500);
    expect(body).toBe('{"code":"INTERNAL"}');
    expect(body).not.toContain('BÍ-MẬT');
  });
});

describe('EchoFilter: chỉ lọc khi chắc là tin mình gửi', () => {
  const make = () => {
    let t = 0;
    return { f: new EchoFilter(() => t), advance: (ms: number) => (t += ms) };
  };

  it('tin KHÔNG phải của mình trùng nội dung với tin đang gửi: vẫn đi tiếp (nhân viên gõ tay trên điện thoại)', () => {
    const { f } = make();
    f.noteSending('A');
    expect(f.isEcho({ msgId: 'x', isSelf: false, text: 'A' })).toBe(false);
  });

  it('tin của mình không có chữ (ảnh): không bị coi là echo dù có tin đang gửi', () => {
    const { f } = make();
    f.noteSending('A');
    expect(f.isEcho({ msgId: 'x', isSelf: true, text: null })).toBe(false);
  });

  it('tin đã gửi xong (noteSent) nhận ra theo msgId kể cả khi isSelf=false', () => {
    const { f } = make();
    f.noteSent('M1', 'A');
    expect(f.isEcho({ msgId: 'M1', isSelf: false, text: 'khác' })).toBe(true);
  });

  it('noteSent gỡ tin đó khỏi danh sách đang gửi: gửi hai lần cùng nội dung chỉ gỡ một', () => {
    const { f, advance } = make();
    f.noteSending('A');
    f.noteSending('A');
    f.noteSent('M1', 'A');
    advance(61_000);
    expect(f.isEcho({ msgId: 'z', isSelf: true, text: 'A' })).toBe(false);
  });

  it('nhận ra theo msgId trong 24 giờ, sau 24 giờ + 1 giây thì quên', () => {
    const { f, advance } = make();
    f.noteSent('M1', 'A');
    advance(24 * 3_600_000);
    expect(f.isEcho({ msgId: 'M1', isSelf: false, text: null })).toBe(true);
    advance(1_000);
    expect(f.isEcho({ msgId: 'M1', isSelf: false, text: null })).toBe(false);
  });

  it('cửa sổ nội dung 60 giây: đúng 60 giây còn là echo, 61 giây thì không', () => {
    const { f, advance } = make();
    f.noteSent('M1', 'A');
    advance(60_000);
    expect(f.isEcho({ msgId: 'q', isSelf: true, text: 'A' })).toBe(true);
    advance(1_000);
    expect(f.isEcho({ msgId: 'q', isSelf: true, text: 'A' })).toBe(false);
  });
});
