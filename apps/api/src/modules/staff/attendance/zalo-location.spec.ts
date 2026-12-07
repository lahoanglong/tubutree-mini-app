import axios from 'axios';
import { resolveZaloLocation } from './zalo-location';

jest.mock('axios');
const get = axios.get as jest.Mock;

describe('resolveZaloLocation', () => {
  beforeEach(() => get.mockReset());

  it('thiếu secret: null, không gọi mạng', async () => {
    expect(await resolveZaloLocation(undefined, 'tok', 'acc')).toBeNull();
    expect(await resolveZaloLocation('', 'tok', 'acc')).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('gửi đúng header (access_token, code, secret_key) và trần 8 giây', async () => {
    get.mockResolvedValue({ data: { data: { latitude: '10.5', longitude: '106.7' } } });
    await resolveZaloLocation('sec', 'tok', 'acc');
    expect(get).toHaveBeenCalledWith('https://graph.zalo.me/v2.0/me/info', { headers: { access_token: 'acc', code: 'tok', secret_key: 'sec' }, timeout: 8000 });
  });

  it('toạ độ dạng chuỗi hay số đều ra số', async () => {
    get.mockResolvedValue({ data: { data: { latitude: '10.5', longitude: 106.7 } } });
    expect(await resolveZaloLocation('sec', 'tok', 'acc')).toEqual({ lat: 10.5, lng: 106.7 });
  });

  it('Zalo trả error khác 0: null; error 0 vẫn đọc toạ độ', async () => {
    get.mockResolvedValue({ data: { error: -216, message: 'token het han', data: { latitude: '1', longitude: '2' } } });
    expect(await resolveZaloLocation('sec', 'tok', 'acc')).toBeNull();
    get.mockResolvedValue({ data: { error: 0, data: { latitude: '1', longitude: '2' } } });
    expect(await resolveZaloLocation('sec', 'tok', 'acc')).toEqual({ lat: 1, lng: 2 });
  });

  it('thiếu hoặc hỏng toạ độ: null', async () => {
    for (const data of [{}, { data: {} }, { data: { latitude: 'abc', longitude: '2' } }, { data: { latitude: '1' } }]) {
      get.mockResolvedValue({ data });
      expect(await resolveZaloLocation('sec', 'tok', 'acc')).toBeNull();
    }
  });

  it('lỗi mạng: null, không ném', async () => {
    get.mockRejectedValue(new Error('ETIMEDOUT'));
    await expect(resolveZaloLocation('sec', 'tok', 'acc')).resolves.toBeNull();
  });
});
