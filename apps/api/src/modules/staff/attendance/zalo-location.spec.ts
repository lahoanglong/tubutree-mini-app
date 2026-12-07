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

  it('P-T2-707: toạ độ null hoặc chuỗi rỗng/khoảng trắng (khách không cấp quyền vị trí) → null, KHÔNG phải (0, 0)', async () => {
    for (const data of [
      { data: { latitude: null, longitude: null } },
      { data: { latitude: '', longitude: '' } },
      { data: { latitude: '  ', longitude: '106.7' } },
      { data: { latitude: '10.5', longitude: null } },
      { data: { latitude: true, longitude: false } },
    ]) {
      get.mockResolvedValue({ data });
      expect(await resolveZaloLocation('sec', 'tok', 'acc')).toBeNull();
    }
  });

  it('P-T2-707: số 0 thật (xích đạo, kinh tuyến gốc), dạng số hay chuỗi "0", vẫn là toạ độ hợp lệ', async () => {
    get.mockResolvedValue({ data: { data: { latitude: 0, longitude: '0' } } });
    expect(await resolveZaloLocation('sec', 'tok', 'acc')).toEqual({ lat: 0, lng: 0 });
  });

  it('lỗi mạng: null, không ném', async () => {
    get.mockRejectedValue(new Error('ETIMEDOUT'));
    await expect(resolveZaloLocation('sec', 'tok', 'acc')).resolves.toBeNull();
  });
});
