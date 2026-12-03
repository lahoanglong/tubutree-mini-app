jest.mock('axios');
import axios from 'axios';
import { Logger } from '@nestjs/common';
import { ZALO_OA_CS_TEXT_MAX, ZaloOaMessageClient } from './zalo-oa-message.client';
import type { ZaloOaTokenService } from '../zns/zalo-oa-token.service';

const post = axios.post as jest.Mock;

function makeClient(token = 'acc') {
  const tokens = { getAccessToken: jest.fn().mockResolvedValue(token) } as unknown as ZaloOaTokenService;
  return new ZaloOaMessageClient(tokens);
}

describe('ZaloOaMessageClient.sendText', () => {
  let logError: jest.SpyInstance;
  beforeEach(() => {
    post.mockReset();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('body { error: 0 } → true', async () => {
    post.mockResolvedValue({ data: { error: 0, message: 'Success' } });
    expect(await makeClient().sendText('u1', 'Chào bạn')).toBe(true);
    expect(post.mock.calls[0][1]).toEqual({ recipient: { user_id: 'u1' }, message: { text: 'Chào bạn' } });
  });

  it('khoá hợp đồng gọi: POST v3.0/oa/message/cs, token ở header access_token, hạn 10 giây', async () => {
    post.mockResolvedValue({ data: { error: 0 } });
    await makeClient('tok-1').sendText('u1', 'xin chào');
    expect(post.mock.calls[0][0]).toBe('https://openapi.zalo.me/v3.0/oa/message/cs');
    expect(post.mock.calls[0][2]).toEqual({ headers: { access_token: 'tok-1' }, timeout: 10000 });
  });

  it('tin dài hơn giới hạn bị cắt ở đúng giới hạn (kèm dấu …), tin vừa giới hạn giữ nguyên', async () => {
    post.mockResolvedValue({ data: { error: 0 } });
    await makeClient().sendText('u1', 'a'.repeat(ZALO_OA_CS_TEXT_MAX));
    expect(post.mock.calls[0][1].message.text).toHaveLength(ZALO_OA_CS_TEXT_MAX);
    await makeClient().sendText('u1', 'b'.repeat(ZALO_OA_CS_TEXT_MAX + 500));
    const cut = post.mock.calls[1][1].message.text as string;
    expect(cut).toHaveLength(ZALO_OA_CS_TEXT_MAX);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('tin bị cắt không bẻ đôi emoji ở ranh giới', async () => {
    post.mockResolvedValue({ data: { error: 0 } });
    await makeClient().sendText('u1', `${'a'.repeat(ZALO_OA_CS_TEXT_MAX - 2)}😀${'x'.repeat(10)}`);
    const cut = post.mock.calls[0][1].message.text as string;
    expect(cut).toBe(`${'a'.repeat(ZALO_OA_CS_TEXT_MAX - 2)}…`);
    expect(cut.length).toBeLessThanOrEqual(ZALO_OA_CS_TEXT_MAX);
  });

  it('HTTP 200 nhưng body { error: -230 } → false và log mã lẫn lời của Zalo', async () => {
    post.mockResolvedValue({ data: { error: -230, message: 'User has not interacted in 48h' } });
    expect(await makeClient().sendText('u1', 'Chào bạn')).toBe(false);
    const line = String(logError.mock.calls[0]?.[0]);
    expect(line).toContain('-230');
    expect(line).toContain('User has not interacted in 48h');
  });

  it('mã lỗi dạng chuỗi cũng được đọc', async () => {
    post.mockResolvedValue({ data: { error: '-216', message: 'token hết hạn' } });
    expect(await makeClient().sendText('u1', 'x')).toBe(false);
  });

  it('body không có mã error → không coi là đã gửi', async () => {
    post.mockResolvedValue({ data: {} });
    expect(await makeClient().sendText('u1', 'x')).toBe(false);
    post.mockResolvedValue({});
    expect(await makeClient().sendText('u1', 'x')).toBe(false);
  });

  it('lỗi mạng/HTTP → false', async () => {
    post.mockRejectedValue(new Error('timeout'));
    expect(await makeClient().sendText('u1', 'x')).toBe(false);
  });

  it('chưa có access token → false, không gọi Zalo', async () => {
    expect(await makeClient('').sendText('u1', 'x')).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('ZaloOaMessageClient.followerStatus (w76-03: chỉ gửi tin OA cho khách đang quan tâm OA)', () => {
  const get = axios.get as jest.Mock;
  beforeEach(() => {
    get.mockReset();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('gọi API thông tin người dùng (GET, chỉ đọc) với user_id trong tham số data và token ở header', async () => {
    get.mockResolvedValue({ data: { error: 0, data: { user_is_follower: true } } });
    expect(await makeClient().followerStatus('oa-1')).toBe('FOLLOWER');
    expect(get).toHaveBeenCalledWith('https://openapi.zalo.me/v3.0/oa/user/detail', {
      params: { data: JSON.stringify({ user_id: 'oa-1' }) },
      headers: { access_token: 'acc' },
      timeout: 10000,
    });
    expect(post).not.toHaveBeenCalled();
  });

  it.each<[string, unknown, string]>([
    ['user_is_follower false', { error: 0, data: { user_is_follower: false } }, 'NOT_FOLLOWER'],
    ['thiếu trường user_is_follower', { error: 0, data: {} }, 'UNKNOWN'],
    ['user_is_follower là chuỗi "true" (không tin)', { error: 0, data: { user_is_follower: 'true' } }, 'UNKNOWN'],
    ['mã lỗi Zalo', { error: -213, message: 'User has not followed OA' }, 'UNKNOWN'],
    ['mã lỗi dạng chuỗi', { error: '-235', message: 'Oa type' }, 'UNKNOWN'],
  ])('%s → %s', async (_name, body, want) => {
    get.mockResolvedValue({ data: body });
    expect(await makeClient().followerStatus('oa-1')).toBe(want);
  });

  it('lỗi mạng → UNKNOWN, không ném', async () => {
    get.mockRejectedValue(new Error('ETIMEDOUT'));
    await expect(makeClient().followerStatus('oa-1')).resolves.toBe('UNKNOWN');
  });

  it('chưa có token → UNKNOWN, không gọi Zalo; isConfigured false', async () => {
    const client = makeClient('');
    expect(await client.followerStatus('oa-1')).toBe('UNKNOWN');
    expect(await client.isConfigured()).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(await makeClient().isConfigured()).toBe(true);
  });
});
