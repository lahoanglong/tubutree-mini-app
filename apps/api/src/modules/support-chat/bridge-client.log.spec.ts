import { Logger } from '@nestjs/common';
import { BridgeClient } from './bridge-client';

const SECRET = 's3cret-bridge-key';
const PHONE = '0900000234';
const URL_BASE = 'http://bridge.internal:3110';

function client() {
  const config: any = { get: (k: string) => (k === 'ZALO_BRIDGE_URL' ? URL_BASE : SECRET) };
  return new BridgeClient(config);
}

describe('BridgeClient: log và thông báo lỗi không lộ nội dung tin, bí mật, địa chỉ nội bộ', () => {
  const realFetch = global.fetch;
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    global.fetch = realFetch;
    warn.mockRestore();
    jest.useRealTimers();
  });

  const logged = () => warn.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
  const leaky = new Error(`request to ${URL_BASE}/send failed: Authorization Bearer ${SECRET} body {"text":"SĐT ${PHONE}"}`);

  it('lỗi mạng: log chỉ có lệnh và đường dẫn, không có thông điệp lỗi gốc (có thể chứa địa chỉ, bí mật, nội dung tin)', async () => {
    global.fetch = jest.fn().mockRejectedValue(leaky) as any;
    const r = await client().send('fwd-1', `Khách để lại số ${PHONE}`);
    expect(r).toMatchObject({ ok: false, retry: true, code: 'NETWORK' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(logged()).toBe('Cầu nối POST /send lỗi mạng');
    for (const s of [SECRET, PHONE, 'bridge.internal', 'Bearer']) expect(logged()).not.toContain(s);
  });

  it('lỗi mạng: thông báo trả cho admin là câu cố định, không chép lại thông điệp lỗi gốc', async () => {
    global.fetch = jest.fn().mockRejectedValue(leaky) as any;
    const r = await client().send('fwd-1', `số ${PHONE}`);
    const json = JSON.stringify(r);
    for (const s of [SECRET, PHONE, 'bridge.internal']) expect(json).not.toContain(s);
    expect(r).toMatchObject({ message: 'Không gọi được cầu nối' });
  });

  it('hết giờ: log chỉ ghi "hết giờ", kết quả "không rõ" và không có nội dung tin', async () => {
    const abort = Object.assign(new Error(`aborted ${PHONE} ${SECRET}`), { name: 'AbortError' });
    global.fetch = jest.fn().mockRejectedValue(abort) as any;
    const r = await client().send('fwd-1', `số ${PHONE}`);
    expect(r).toMatchObject({ ok: false, unknown: true, code: 'TIMEOUT' });
    expect(logged()).toBe('Cầu nối POST /send hết giờ');
    expect(JSON.stringify(r)).not.toContain(PHONE);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it('mọi lệnh khác cũng chỉ ghi lệnh + đường dẫn khi lỗi', async () => {
    global.fetch = jest.fn().mockRejectedValue(leaky) as any;
    const c = client();
    await c.groups();
    await c.setGroup('G1');
    await c.reconnect();
    const lines = warn.mock.calls.map((x) => String(x[0]));
    expect(lines).toEqual(['Cầu nối GET /groups lỗi mạng', 'Cầu nối PUT /config lỗi mạng', 'Cầu nối POST /reconnect lỗi mạng']);
  });

  it('khoá bí mật chỉ đi trong header Authorization, không nằm trong URL hay thân gửi đi', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ status: 200, ok: true, json: () => Promise.resolve({ msgId: 'z1' }) });
    global.fetch = fetchMock as any;
    await client().send('fwd-1', 'xin chào');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${URL_BASE}/send`);
    expect(String(init.body)).not.toContain(SECRET);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SECRET}`);
  });
});
