import { createHmac } from 'node:crypto';
import axios from 'axios';
import type { ConfigService } from '@nestjs/config';
import { appTransIdOf, ZaloCheckoutClient } from './zalo-checkout.client';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const http = axios as unknown as { get: jest.Mock; post: jest.Mock };

const KEY = 'test-private-key';
const APP = '1234567890';
const hmac = (s: string) => createHmac('sha256', KEY).update(s).digest('hex');

function client(env: Record<string, string> = {}) {
  const cfg: Record<string, string> = { ZALO_CHECKOUT_PRIVATE_KEY: KEY, ZALO_MINIAPP_ID: APP, NODE_ENV: 'test', ...env };
  return new ZaloCheckoutClient({ get: (k: string) => cfg[k] ?? '' } as unknown as ConfigService<never, true>);
}

beforeEach(() => {
  http.get.mockReset();
  http.post.mockReset();
});

describe('ZaloCheckoutClient', () => {
  it('cần đủ Private Key và Mini App ID mới là đã cấu hình', () => {
    expect(client().configured).toBe(true);
    expect(client({ ZALO_CHECKOUT_PRIVATE_KEY: '' }).configured).toBe(false);
    expect(client({ ZALO_MINIAPP_ID: '' }).configured).toBe(false);
  });

  it('verify chỉ nhận đúng HMAC-SHA256 bằng Private Key', () => {
    expect(client().verify('a=1', hmac('a=1'))).toBe(true);
    expect(client().verify('a=2', hmac('a=1'))).toBe(false);
    expect(client().verify('a=1', 'x')).toBe(false);
  });

  it('COD_SANDBOX chỉ tính ngoài production', () => {
    expect(client().isCod('COD')).toBe(true);
    expect(client().isCod('cod_sandbox')).toBe(true);
    expect(client({ NODE_ENV: 'production' }).isCod('COD_SANDBOX')).toBe(false);
    expect(client().isCod('ZALOPAY')).toBe(false);
    expect(client().isCod(undefined)).toBe(false);
  });

  it('appTransIdOf đọc extradata có mã hoá hoặc không; đọc không được là null', () => {
    const raw = JSON.stringify({ orderCode: 'TB1', t: 'zc_1' });
    expect(appTransIdOf(raw)).toBe('zc_1');
    expect(appTransIdOf(encodeURIComponent(raw))).toBe('zc_1');
    for (const bad of ['', 'x', '{}', undefined, 5]) expect(appTransIdOf(bad)).toBeNull();
  });

  it('getStatus: đúng URL, tham số và chuỗi ký', async () => {
    http.get.mockResolvedValue({ data: { error: 0, data: { returnCode: 1, method: 'COD', amount: '1000', transId: 'null' } } });
    const res = await client().getStatus('ZMP-1');
    expect(http.get).toHaveBeenCalledWith('https://payment-mini.zalo.me/api/transaction/get-status', {
      params: { appId: APP, orderId: 'ZMP-1', mac: hmac(`appId=${APP}&orderId=ZMP-1&privateKey=${KEY}`) },
      timeout: 12_000,
    });
    expect(res).toMatchObject({ returnCode: 1, method: 'COD', amount: 1000 });
    expect(res.transId).toBeUndefined();
  });

  it.each([1, -1, 2] as const)('updateOrderStatus resultCode %s: đúng URL, thân yêu cầu và chuỗi ký', async (resultCode) => {
    http.post.mockResolvedValue({ data: { err: 0, msg: 'ok' } });
    await client().updateCodOrderStatus('ZMP-1', resultCode);
    expect(http.post).toHaveBeenCalledWith(
      `https://payment-mini.zalo.me/api/transaction/${APP}/cod-callback-payment`,
      { appId: APP, orderId: 'ZMP-1', resultCode, mac: hmac(`appId=${APP}&orderId=ZMP-1&resultCode=${resultCode}&privateKey=${KEY}`) },
      { timeout: 12_000 },
    );
  });

  it.each([[{ err: -5, msg: 'bad' }], [{ error: 2 }], ['<html>'], [null]])('Zalo không xác nhận (%j): ném lỗi, lời lỗi không có khoá hay chữ ký', async (data) => {
    http.post.mockResolvedValue({ data });
    const err = (await client()
      .updateCodOrderStatus('ZMP-1', 1)
      .then(
        () => null,
        (e: Error) => e,
      )) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain('updateOrderStatus');
    expect(err.message).not.toContain(KEY);
    expect(err.message).not.toContain(hmac(`appId=${APP}&orderId=ZMP-1&resultCode=1&privateKey=${KEY}`));
  });
});
