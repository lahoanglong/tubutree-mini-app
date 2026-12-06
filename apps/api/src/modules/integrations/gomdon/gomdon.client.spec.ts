import { Logger, ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import { GomdonClient } from './gomdon.client';
import { GomdonAmbiguousError, GomdonDuplicateOrderError, GomdonRejectedError } from './gomdon.errors';
import type { SystemConfigService } from '../../system-config/system-config.service';
import type { GomdonCreateOrderBody } from './gomdon.types';
import { gomdonHealth } from './gomdon-health';
import { GOMDON_RECYCLING_TOGGLE_KEY } from './gomdon-config';

jest.mock('axios');

const ENV_KEYS = ['GOMDON_BASE_URL', 'GOMDON_PHONE', 'GOMDON_PASSWORD'] as const;

function axiosErr(opts: { status?: number; code?: string; data?: unknown }) {
  return {
    isAxiosError: true,
    code: opts.code,
    message: opts.code ?? `HTTP ${opts.status}`,
    response: opts.status !== undefined ? { status: opts.status, data: opts.data ?? {} } : undefined,
  };
}

/**
 * Mẫu theo tài liệu Gomdon (Postman "GOMDON API", docs/integrations/gomdon.md): token ở data.access_token,
 * token_type "Bearer", expires_at = null (token không tự hết hạn). KHÔNG có expires_in. Giá trị token/SĐT
 * ở đây là giả — không chép token/SĐT mẫu của tài liệu.
 */
const loginOk = (token: string, expiresAt: string | null = null) => ({
  data: {
    result: true,
    message: 'Đã đăng nhập thành công',
    data: { access_token: token, token_type: 'Bearer', expires_at: expiresAt, user: { id: 1, type: 'customer' } },
  },
});
const LOGIN_OK = loginOk('tok-1');
const body = { order_customer_id: 'TUBU1' } as unknown as GomdonCreateOrderBody;
/** Mẫu tạo đơn thành công theo tài liệu: id số (dùng để huỷ), code = mã nội bộ Gomdon, partner_code = mã vận đơn. */
const CREATE_OK = {
  data: {
    result: true,
    data: { id: 900001, code: '900001-11-shop_demo', partner_code: '84850000000001', status: 1, created_time: 1758330000 },
  },
};

describe('GomdonClient', () => {
  let mockHttp: { post: jest.Mock };
  let systemConfig: { get: jest.Mock };
  const saved: Record<string, string | undefined> = {};

  function makeClient() {
    return new GomdonClient(systemConfig as unknown as SystemConfigService);
  }

  beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    process.env.GOMDON_BASE_URL = 'https://gomdon.test';
    delete process.env.GOMDON_PHONE;
    delete process.env.GOMDON_PASSWORD;
    mockHttp = { post: jest.fn() };
    (axios.create as jest.Mock).mockReturnValue(mockHttp);
    (axios.isAxiosError as unknown as jest.Mock) = jest.fn((e) => Boolean(e && (e as { isAxiosError?: boolean }).isAxiosError));
    systemConfig = {
      get: jest.fn().mockResolvedValue({ phone: '0987654321', password: 'secretpassword' }),
    };
    gomdonHealth.reset();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    jest.clearAllMocks();
  });

  describe('isConfigured / base URL', () => {
    it('đủ base URL + tài khoản → true', async () => {
      expect(await makeClient().isConfigured()).toBe(true);
      expect(axios.create).toHaveBeenCalledWith(expect.objectContaining({ baseURL: 'https://gomdon.test' }));
    });

    it('dev/test KHÔNG đặt GOMDON_BASE_URL → false dù có tài khoản (không bao giờ tự đặt bưu tá thật)', async () => {
      delete process.env.GOMDON_BASE_URL;
      expect(await makeClient().isConfigured()).toBe(false);
    });

    it('thiếu phone/password → false', async () => {
      systemConfig.get.mockResolvedValue({ phone: '', password: '' });
      expect(await makeClient().isConfigured()).toBe(false);
    });

    it('tài khoản từ ENV được ưu tiên', async () => {
      process.env.GOMDON_PHONE = 'env-phone';
      process.env.GOMDON_PASSWORD = 'env-pass';
      systemConfig.get.mockResolvedValue({});
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
      await c.login();
      const form = mockHttp.post.mock.calls[0][1] as FormData;
      expect(form.get('phone')).toBe('env-phone');
    });
  });

  describe('login', () => {
    it('chưa cấu hình → ServiceUnavailableException', async () => {
      systemConfig.get.mockResolvedValue({});
      await expect(makeClient().login()).rejects.toThrow(ServiceUnavailableException);
    });

    it('thành công → token được cache (lần 2 không gọi login)', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
      expect(await c.getValidToken()).toBe('tok-1');
      expect(await c.getValidToken()).toBe('tok-1');
      expect(mockHttp.post).toHaveBeenCalledTimes(1);
      expect(mockHttp.post).toHaveBeenCalledWith('/api/v2/auth/login', expect.any(FormData));
    });

    it('single-flight: 2 lời gọi đồng thời chỉ đăng nhập 1 lần', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
      const [a, b] = await Promise.all([c.login(), c.login()]);
      expect(a).toBe('tok-1');
      expect(b).toBe('tok-1');
      expect(mockHttp.post).toHaveBeenCalledTimes(1);
    });

    it('result:false → lỗi kèm thông điệp', async () => {
      mockHttp.post.mockResolvedValueOnce({ data: { result: false, message: 'Sai mật khẩu' } });
      await expect(makeClient().login()).rejects.toThrow('Đăng nhập Gomdon thất bại: Sai mật khẩu');
    });

    it('tài liệu: form-data đúng 2 trường phone + password, token lấy ở data.access_token', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
      expect(await c.login()).toBe('tok-1');
      const form = mockHttp.post.mock.calls[0][1] as FormData;
      expect([...form.keys()].sort()).toEqual(['password', 'phone']);
      expect(form.get('phone')).toBe('0987654321');
      expect(form.get('password')).toBe('secretpassword');
    });

    it('tài liệu: sai tài khoản → HTTP 401 + {result:false, message, data:null} → lỗi kèm thông điệp Gomdon', async () => {
      mockHttp.post.mockRejectedValueOnce(
        axiosErr({ status: 401, data: { result: false, message: 'Tài khoản hoặc mật khẩu sai', data: null } }),
      );
      await expect(makeClient().login()).rejects.toThrow('Đăng nhập Gomdon thất bại (HTTP 401): Tài khoản hoặc mật khẩu sai');
    });

    describe('thời hạn token (tài liệu: expires_at, KHÔNG có expires_in)', () => {
      const T0 = Date.parse('2026-09-27T00:00:00Z');
      let now = T0;
      beforeEach(() => {
        now = T0;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
      });
      afterEach(() => jest.restoreAllMocks());

      it('expires_at null (token không tự hết hạn) → giữ token tối đa 24 giờ rồi mới đăng nhập lại', async () => {
        const c = makeClient();
        mockHttp.post.mockResolvedValueOnce(loginOk('tok-1', null)).mockResolvedValueOnce(loginOk('tok-2', null));
        expect(await c.getValidToken()).toBe('tok-1');
        now = T0 + 23 * 3600_000;
        expect(await c.getValidToken()).toBe('tok-1');
        now = T0 + 24 * 3600_000 + 1;
        expect(await c.getValidToken()).toBe('tok-2');
        expect(mockHttp.post).toHaveBeenCalledTimes(2);
      });

      it('expires_at là thời điểm cụ thể (ISO kiểu Laravel) → đăng nhập lại trước hạn 5 phút', async () => {
        const c = makeClient();
        mockHttp.post
          .mockResolvedValueOnce(loginOk('tok-1', '2026-09-27T00:10:00.000000Z'))
          .mockResolvedValueOnce(loginOk('tok-2', null));
        expect(await c.getValidToken()).toBe('tok-1');
        now = T0 + 4 * 60_000;
        expect(await c.getValidToken()).toBe('tok-1');
        now = T0 + 6 * 60_000; // đã qua mốc hạn − 5 phút
        expect(await c.getValidToken()).toBe('tok-2');
        expect(mockHttp.post).toHaveBeenCalledTimes(2);
      });

      it('expires_at rất xa → vẫn không giữ quá 24 giờ', async () => {
        const c = makeClient();
        mockHttp.post
          .mockResolvedValueOnce(loginOk('tok-1', '2027-09-27T00:00:00.000000Z'))
          .mockResolvedValueOnce(loginOk('tok-2', null));
        await c.getValidToken();
        now = T0 + 24 * 3600_000 + 1;
        expect(await c.getValidToken()).toBe('tok-2');
      });
    });
  });

  describe('createOrder — phân loại lỗi chống tạo trùng vận đơn', () => {
    it('thành công (mẫu tài liệu) → POST /api/v2/order/create multipart + Bearer, trả nguyên data', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(CREATE_OK);
      const res = await c.createOrder({ ...body, type: 3, weight: 2400 });
      expect(res.data).toMatchObject({ id: 900001, code: '900001-11-shop_demo', partner_code: '84850000000001', status: 1 });
      expect(mockHttp.post).toHaveBeenLastCalledWith('/api/v2/order/create', expect.any(FormData), {
        headers: { Authorization: 'Bearer tok-1' },
      });
      // Số được gửi dạng chuỗi trong form-data (đúng như mẫu Postman).
      const form = mockHttp.post.mock.calls[1][1] as FormData;
      expect(form.get('type')).toBe('3');
      expect(form.get('weight')).toBe('2400');
      expect(form.get('order_customer_id')).toBe('TUBU1');
    });

    it('địa chỉ 2 cấp: body không có source_district/dest_district → form-data không mang key district', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(CREATE_OK);
      await c.createOrder({
        ...body,
        source_province: 'Thành phố Hồ Chí Minh',
        source_ward: 'Phường Long Bình',
        dest_province: 'Hà Nội',
        dest_ward: 'Phường Ba Đình',
      });
      const keys = [...(mockHttp.post.mock.calls[1][1] as FormData).keys()];
      expect(keys).toEqual(expect.arrayContaining(['source_province', 'source_ward', 'dest_province', 'dest_ward']));
      expect(keys.some((k) => k.endsWith('_district'))).toBe(false);
    });

    describe('tài liệu mục 3: trùng order_customer_id → {result:false, duplicate:true, data:{id}} = thành công khi gửi lại', () => {
      const DUP = (data: unknown) => ({ data: { result: false, duplicate: true, message: 'Đơn hàng đã tồn tại', data } });

      it('có data.id (số) → coi là tạo thành công: id giữ nguyên, partner_code/status lấy mặc định', async () => {
        const c = makeClient();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(DUP({ id: 1517251 }));
        const res = await c.createOrder(body);
        expect(res.result).toBe(true);
        expect(res.data).toMatchObject({ id: '1517251', status: 1 });
        expect(res.data?.partner_code).toBeUndefined();
        expect(mockHttp.post).toHaveBeenCalledTimes(2); // không gửi lại lần nào
      });

      it('data.id dạng chuỗi + partner_code/status/phí kèm theo → giữ nguyên các trường đó', async () => {
        const c = makeClient();
        mockHttp.post
          .mockResolvedValueOnce(LOGIN_OK)
          .mockResolvedValueOnce(DUP({ id: '1517251', partner_code: '84856413835159', status: 3, customer_total_fee: 23000 }));
        const res = await c.createOrder(body);
        expect(res.data).toMatchObject({ id: '1517251', partner_code: '84856413835159', status: 3, customer_total_fee: 23000 });
      });

      it('chỉ có order_code (mã hãng) → dùng làm partner_code', async () => {
        const c = makeClient();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(DUP({ id: 9, order_code: '84856413835159' }));
        const res = await c.createOrder(body);
        expect(res.data?.partner_code).toBe('84856413835159');
      });

      it('duplicate nhưng KHÔNG có data.id (thiếu/rỗng/0/null) → GomdonDuplicateOrderError như cũ', async () => {
        for (const data of [undefined, null, {}, { id: '' }, { id: '  ' }, { id: 0 }, { id: null }]) {
          const c = makeClient();
          mockHttp.post.mockReset();
          mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(DUP(data));
          const err = await c.createOrder(body).catch((e: unknown) => e);
          expect(err).toBeInstanceOf(GomdonDuplicateOrderError);
          expect(err).not.toBeInstanceOf(GomdonRejectedError);
        }
      });

      it('result:false KHÔNG có cờ duplicate + thông điệp trùng → vẫn GomdonDuplicateOrderError (nhánh cũ)', async () => {
        const c = makeClient();
        mockHttp.post
          .mockResolvedValueOnce(LOGIN_OK)
          .mockResolvedValueOnce({ data: { result: false, message: 'Đơn hàng đã tồn tại', data: { id: 5 } } });
        await expect(c.createOrder(body)).rejects.toBeInstanceOf(GomdonDuplicateOrderError);
      });

      it('duplicate:false/khác true không được coi là thành công', async () => {
        const c = makeClient();
        mockHttp.post
          .mockResolvedValueOnce(LOGIN_OK)
          .mockResolvedValueOnce({ data: { result: false, duplicate: false, message: 'The source province field is required.', data: { id: 5 } } });
        await expect(c.createOrder(body)).rejects.toBeInstanceOf(GomdonRejectedError);
      });
    });

    it('tài liệu: HTTP 401 {message:"Mã token không đúng", result:false} → đăng nhập lại và gửi lại đúng 1 lần', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockRejectedValueOnce(axiosErr({ status: 401, data: { message: 'Mã token không đúng', result: false } }))
        .mockResolvedValueOnce(loginOk('tok-2'))
        .mockResolvedValueOnce({ data: { result: true, data: { id: 1, partner_code: 'BE1' } } });
      const res = await c.createOrder(body);
      expect(res.data?.partner_code).toBe('BE1');
      expect(mockHttp.post).toHaveBeenLastCalledWith('/api/v2/order/create', expect.any(FormData), {
        headers: { Authorization: 'Bearer tok-2' },
      });
    });

    it('tài liệu: order_customer_id "dùng để check unique" → Gomdon báo trùng mã = ĐÃ CÓ đơn → GomdonDuplicateOrderError (KHÔNG phải Rejected)', async () => {
      for (const message of ['The order customer id has already been taken.', 'Mã đơn hàng đã tồn tại']) {
        const c = makeClient();
        mockHttp.post.mockReset();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce({ data: { result: false, message } });
        const err = await c.createOrder(body).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(GomdonDuplicateOrderError);
        // Không bao giờ bị hiểu là "chắc chắn chưa tạo" (retry an toàn) — chính là loại lỗi không được retry.
        expect(err).toBeInstanceOf(GomdonAmbiguousError);
        expect(err).not.toBeInstanceOf(GomdonRejectedError);
      }
    });

    it('HTTP 4xx kèm thông điệp trùng mã đơn (422/409) → GomdonDuplicateOrderError', async () => {
      for (const status of [409, 422]) {
        const c = makeClient();
        mockHttp.post.mockReset();
        mockHttp.post
          .mockResolvedValueOnce(LOGIN_OK)
          .mockRejectedValueOnce(axiosErr({ status, data: { result: false, message: 'The order customer id has already been taken.' } }));
        await expect(c.createOrder(body)).rejects.toBeInstanceOf(GomdonDuplicateOrderError);
      }
    });

    it('200 + result:false kiểu "token hết hạn" → đăng nhập lại và thử lại', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockResolvedValueOnce({ data: { result: false, message: 'Token hết hạn' } })
        .mockResolvedValueOnce(loginOk('tok-2'))
        .mockResolvedValueOnce({ data: { result: true, data: { id: 2, partner_code: 'BE2' } } });
      expect((await c.createOrder(body)).data?.partner_code).toBe('BE2');
    });

    it('tài liệu: thiếu trường → HTTP 200 + result:false "The source province field is required." → GomdonRejectedError (retry an toàn)', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockResolvedValueOnce({ data: { result: false, message: 'The source province field is required.' } });
      const err = await c.createOrder(body).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(GomdonRejectedError);
      expect((err as Error).message).toContain('The source province field is required.');
    });

    it('429/503 → Rejected TẠM; 4xx khác → Rejected dứt khoát', async () => {
      const c = makeClient();
      for (const [status, transient] of [
        [429, true],
        [503, true],
        [400, false],
        [422, false],
      ] as const) {
        mockHttp.post.mockReset();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(axiosErr({ status, data: { message: 'x' } }));
        (c as unknown as { cachedToken: null }).cachedToken = null;
        const err = await c.createOrder(body).catch((e) => e);
        expect(err).toBeInstanceOf(GomdonRejectedError);
        expect((err as GomdonRejectedError).transient).toBe(transient);
      }
    });

    it('HTTP 4xx → Rejected; 503 → Rejected', async () => {
      for (const status of [400, 422, 429, 503]) {
        const c = makeClient();
        mockHttp.post.mockReset();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(axiosErr({ status }));
        await expect(c.createOrder(body)).rejects.toBeInstanceOf(GomdonRejectedError);
      }
    });

    it('timeout / ECONNRESET / 500 / 504 → GomdonAmbiguousError (có thể đã tạo — KHÔNG retry)', async () => {
      const cases = [axiosErr({ code: 'ECONNABORTED' }), axiosErr({ code: 'ECONNRESET' }), axiosErr({ status: 500 }), axiosErr({ status: 504 })];
      for (const e of cases) {
        const c = makeClient();
        mockHttp.post.mockReset();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(e);
        await expect(c.createOrder(body)).rejects.toBeInstanceOf(GomdonAmbiguousError);
      }
    });

    it('ECONNREFUSED (request chưa tới server) → Rejected TẠM', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(axiosErr({ code: 'ECONNREFUSED' }));
      const err = await c.createOrder(body).catch((e) => e);
      expect(err).toBeInstanceOf(GomdonRejectedError);
      expect((err as GomdonRejectedError).transient).toBe(true);
    });

    it('validate result:false → Rejected dứt khoát (không thử lại lâu)', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockResolvedValueOnce({ data: { result: false, message: 'The source province field is required.' } });
      const err = await c.createOrder(body).catch((e) => e);
      expect((err as GomdonRejectedError).transient).toBe(false);
    });

    it('ECONNREFUSED (request chưa tới server) → Rejected', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(axiosErr({ code: 'ECONNREFUSED' }));
      await expect(c.createOrder(body)).rejects.toBeInstanceOf(GomdonRejectedError);
    });

    it('result:true nhưng thiếu data → Ambiguous', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce({ data: { result: true } });
      await expect(c.createOrder(body)).rejects.toBeInstanceOf(GomdonAmbiguousError);
    });

    it('đăng nhập lỗi (chưa gửi tạo đơn) → Rejected', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce({ data: { result: false, message: 'Sai mật khẩu' } });
      await expect(c.createOrder(body)).rejects.toBeInstanceOf(GomdonRejectedError);
      expect(mockHttp.post).toHaveBeenCalledTimes(1);
    });
  });

  describe('cancelOrder', () => {
    it('tài liệu: POST /api/v2/order/cancel/{id số Gomdon}, form rỗng; {result:true} → ok', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockResolvedValueOnce({ data: { result: true, message: 'Hủy đơn hàng thành công' } });
      expect(await c.cancelOrder('900001')).toEqual({ ok: true, message: 'Hủy đơn hàng thành công' });
      expect(mockHttp.post).toHaveBeenLastCalledWith('/api/v2/order/cancel/900001', expect.any(FormData), {
        headers: { Authorization: 'Bearer tok-1' },
      });
      expect([...(mockHttp.post.mock.calls[1][1] as FormData).keys()]).toEqual([]);
    });

    it('401 → đăng nhập lại rồi huỷ lại', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockRejectedValueOnce(axiosErr({ status: 401, data: { message: 'Mã token không đúng', result: false } }))
        .mockResolvedValueOnce(loginOk('tok-2'))
        .mockResolvedValueOnce({ data: { result: true } });
      expect((await c.cancelOrder('55')).ok).toBe(true);
    });

    it('tài liệu: HTTP 200 + {result:false, message:"Không tìm thấy đơn hàng"} / không có result → ok=false (caller retry rồi báo CSKH)', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockResolvedValueOnce({ data: { result: false, message: 'Không tìm thấy đơn hàng' } });
      expect(await c.cancelOrder('55')).toEqual({ ok: false, message: 'Không tìm thấy đơn hàng' });
      mockHttp.post.mockResolvedValueOnce({ data: {} });
      expect((await c.cancelOrder('55')).ok).toBe(false);
    });
  });
  describe('checkAddress — POST /api/v2/order/check-address', () => {
    const CHECK_OK = { data: { result: true, message: 'Địa chỉ hợp lệ', resolved: { address_level: 2 } } };
    const T0 = Date.parse('2026-11-15T00:00:00Z');
    let now = T0;
    beforeEach(() => {
      now = T0;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });
    afterEach(() => jest.restoreAllMocks());

    it('gửi province + ward (form-data, Bearer), hợp lệ → ok', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(CHECK_OK);
      expect(await c.checkAddress('Hà Nội', 'Phường Ba Đình')).toEqual({ ok: true, message: 'Địa chỉ hợp lệ' });
      expect(mockHttp.post).toHaveBeenLastCalledWith('/api/v2/order/check-address', expect.any(FormData), {
        headers: { Authorization: 'Bearer tok-1' },
      });
      const form = mockHttp.post.mock.calls[1][1] as FormData;
      expect(form.get('province')).toBe('Hà Nội');
      expect(form.get('ward')).toBe('Phường Ba Đình');
      expect([...form.keys()].sort()).toEqual(['province', 'ward']);
    });

    it('kết quả HỢP LỆ được nhớ 24 giờ theo khoá province|ward chuẩn hoá khoảng trắng/hoa thường', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(CHECK_OK);
      await c.checkAddress('Hà Nội', 'Phường Ba Đình');
      now = T0 + 23 * 3600_000;
      expect(await c.checkAddress('  hà   nội ', 'PHƯỜNG  ba đình')).toEqual({ ok: true });
      expect(mockHttp.post).toHaveBeenCalledTimes(2); // đăng nhập + 1 lần kiểm tra, lần sau lấy từ cache

      now = T0 + 24 * 3600_000 + 1; // hết 24 giờ → hỏi lại Gomdon (token 24 giờ cũng hết → đăng nhập lại)
      mockHttp.post.mockResolvedValueOnce(loginOk('tok-2')).mockResolvedValueOnce(CHECK_OK);
      expect((await c.checkAddress('Hà Nội', 'Phường Ba Đình')).ok).toBe(true);
      expect(mockHttp.post).toHaveBeenCalledTimes(4);
    });

    it('khác phường → khoá khác → hỏi Gomdon lại', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(CHECK_OK).mockResolvedValueOnce(CHECK_OK);
      await c.checkAddress('Hà Nội', 'Phường Ba Đình');
      await c.checkAddress('Hà Nội', 'Phường Cửa Nam');
      expect(mockHttp.post).toHaveBeenCalledTimes(3);
    });

    it('result:false (không nhận diện) → ok:false kèm lý do, KHÔNG cache: lần sau hỏi lại', async () => {
      const c = makeClient();
      const BAD = { data: { result: false, message: 'Không nhận diện được địa chỉ' } };
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(BAD).mockResolvedValueOnce(CHECK_OK);
      expect(await c.checkAddress('Hà Nội', 'Phường Không Có')).toEqual({ ok: false, message: 'Không nhận diện được địa chỉ' });
      // Gomdon sửa danh mục / khách sửa lại tên → lần hỏi sau phải ra kết quả mới, không dính cache sai.
      expect((await c.checkAddress('Hà Nội', 'Phường Không Có')).ok).toBe(true);
      expect(mockHttp.post).toHaveBeenCalledTimes(3);
    });

    it('thiếu tỉnh hoặc phường → ok:false ngay, không gọi Gomdon', async () => {
      const c = makeClient();
      expect((await c.checkAddress('', 'Phường Ba Đình')).ok).toBe(false);
      expect((await c.checkAddress('Hà Nội', '   ')).ok).toBe(false);
      expect(mockHttp.post).not.toHaveBeenCalled();
    });

    it('HTTP 422 (Gomdon báo thiếu tỉnh/phường) → ok:false kèm message', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockRejectedValueOnce(axiosErr({ status: 422, data: { message: 'The ward field is required.' } }));
      expect(await c.checkAddress('Hà Nội', 'x')).toEqual({ ok: false, message: 'The ward field is required.' });
    });

    it('P-T4-485: lỗi 5xx kèm message của Gomdon có SĐT người nhận → log cảnh báo che số, vẫn bỏ qua bước kiểm tra', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockRejectedValueOnce(axiosErr({ status: 500, data: { message: 'Lỗi xử lý người nhận 0900123456 tại Hà Nội' } }));
      expect(await c.checkAddress('Hà Nội', 'x')).toEqual({ ok: true, skipped: true });
      const logged = warn.mock.calls.map((x) => String(x[0])).join('\n');
      expect(logged).toContain('Lỗi xử lý người nhận');
      expect(logged).not.toContain('0900123456');
    });

    it('401 → đăng nhập lại 1 lần rồi kiểm tra lại', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockRejectedValueOnce(axiosErr({ status: 401, data: { message: 'Mã token không đúng', result: false } }))
        .mockResolvedValueOnce(loginOk('tok-2'))
        .mockResolvedValueOnce(CHECK_OK);
      expect((await c.checkAddress('Hà Nội', 'Phường Ba Đình')).ok).toBe(true);
      expect(mockHttp.post).toHaveBeenLastCalledWith('/api/v2/order/check-address', expect.any(FormData), {
        headers: { Authorization: 'Bearer tok-2' },
      });
    });

    it('lỗi mạng / timeout / 5xx / 429 → KHÔNG chặn khách: ok:true + skipped:true, không ném, không cache', async () => {
      for (const err of [axiosErr({ code: 'ECONNABORTED' }), axiosErr({ status: 500 }), axiosErr({ status: 503 }), axiosErr({ status: 429 })]) {
        const c = makeClient();
        mockHttp.post.mockReset();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(err);
        expect(await c.checkAddress('Hà Nội', 'Phường Ba Đình')).toEqual({ ok: true, skipped: true });
      }
      const c = makeClient();
      mockHttp.post.mockReset();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(axiosErr({ code: 'ECONNRESET' })).mockResolvedValueOnce(CHECK_OK);
      await c.checkAddress('Hà Nội', 'Phường Ba Đình');
      expect(await c.checkAddress('Hà Nội', 'Phường Ba Đình')).toEqual({ ok: true, message: 'Địa chỉ hợp lệ' });
    });

    it('đăng nhập Gomdon lỗi → vẫn không ném (skipped)', async () => {
      const c = makeClient();
      mockHttp.post.mockRejectedValueOnce(axiosErr({ status: 401, data: { result: false, message: 'Sai mật khẩu' } }));
      expect(await c.checkAddress('Hà Nội', 'Phường Ba Đình')).toEqual({ ok: true, skipped: true });
    });

    it('chưa cấu hình Gomdon (dev/test) → skipped, không gọi mạng', async () => {
      process.env.GOMDON_BASE_URL = '';
      const c = makeClient();
      expect(await c.checkAddress('Hà Nội', 'Phường Ba Đình')).toEqual({ ok: true, skipped: true });
      expect(mockHttp.post).not.toHaveBeenCalled();
    });

    it('giới hạn nội bộ 100 lượt/phút (Gomdon 120): vượt thì skipped thay vì chặn khách; sang phút mới gọi lại được', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValue(CHECK_OK);
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
      for (let i = 0; i < 100; i++) expect((await c.checkAddress('Hà Nội', `Phường ${i}`)).skipped).toBeUndefined();
      expect(mockHttp.post).toHaveBeenCalledTimes(101); // 1 đăng nhập + 100 kiểm tra
      expect(await c.checkAddress('Hà Nội', 'Phường 100')).toEqual({ ok: true, skipped: true });
      expect(mockHttp.post).toHaveBeenCalledTimes(101);
      // Địa chỉ đã có trong cache không tốn lượt, kể cả lúc đã hết lượt.
      expect(await c.checkAddress('Hà Nội', 'Phường 7')).toEqual({ ok: true });
      now = T0 + 61_000;
      expect((await c.checkAddress('Hà Nội', 'Phường 100')).skipped).toBeUndefined();
      expect(mockHttp.post).toHaveBeenCalledTimes(102);
    });
  });

  describe('quoteShopFee — POST /api/v2/order/shop-fee', () => {
    const FEE_OK = { data: { result: true, data: 23000 } };

    it('tài liệu: { result:true, data:23000 } → 23000 (không ước lượng); form gồm weight gram, tiền VND, kích thước mm', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(FEE_OK);
      const res = await c.quoteShopFeeDetailed({ weight: 2400, collectAmount: 250000, productPrice: 250000, width: 100, height: 200, length: 300 });
      expect(res).toEqual({ fee: 23000, estimated: false });
      expect(mockHttp.post).toHaveBeenLastCalledWith('/api/v2/order/shop-fee', expect.any(FormData), {
        headers: { Authorization: 'Bearer tok-1' },
      });
      const form = mockHttp.post.mock.calls[1][1] as FormData;
      expect(Object.fromEntries(form.entries())).toEqual({
        weight: '2400',
        collect_amount: '250000',
        product_price: '250000',
        width: '100',
        height: '200',
        length: '300',
      });
    });

    it('quoteShopFee trả đúng số phí; chỉ gửi trường được truyền', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce({ data: { result: true, data: '31000' } });
      expect(await c.quoteShopFee({ weight: 1500 })).toBe(31000);
      expect([...(mockHttp.post.mock.calls[1][1] as FormData).keys()]).toEqual(['weight']);
    });

    it('401 → đăng nhập lại 1 lần rồi báo phí', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockRejectedValueOnce(axiosErr({ status: 401, data: { message: 'Mã token không đúng', result: false } }))
        .mockResolvedValueOnce(loginOk('tok-2'))
        .mockResolvedValueOnce(FEE_OK);
      expect(await c.quoteShopFeeDetailed({ weight: 1000 })).toEqual({ fee: 23000, estimated: false });
    });

    it('chưa cấu hình Gomdon (dev/test) → 25.000đ ước lượng, không gọi mạng, không ném', async () => {
      process.env.GOMDON_BASE_URL = '';
      const c = makeClient();
      expect(await c.quoteShopFeeDetailed({ weight: 1000 })).toEqual({ fee: 25000, estimated: true });
      expect(await c.quoteShopFee({ weight: 1000 })).toBe(25000);
      expect(mockHttp.post).not.toHaveBeenCalled();
    });

    it('lỗi mạng / 5xx / timeout → 25.000đ ước lượng, không ném', async () => {
      for (const err of [axiosErr({ code: 'ECONNABORTED' }), axiosErr({ status: 500 }), axiosErr({ status: 503 }), axiosErr({ code: 'ECONNRESET' })]) {
        const c = makeClient();
        mockHttp.post.mockReset();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(err);
        expect(await c.quoteShopFeeDetailed({ weight: 1000 })).toEqual({ fee: 25000, estimated: true });
      }
    });

    it('result:false, thiếu data, data không phải số dương → ước lượng', async () => {
      for (const data of [
        { result: false, message: 'Địa chỉ không hợp lệ', data: 23000 },
        { result: true },
        { result: true, data: 'abc' },
        { result: true, data: 0 },
        { result: true, data: -5 },
        { result: true, data: null },
      ]) {
        const c = makeClient();
        mockHttp.post.mockReset();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce({ data });
        expect(await c.quoteShopFeeDetailed({ weight: 1000 })).toEqual({ fee: 25000, estimated: true });
      }
    });

    it('đăng nhập Gomdon lỗi → vẫn trả phí ước lượng, không ném', async () => {
      const c = makeClient();
      mockHttp.post.mockRejectedValueOnce(axiosErr({ status: 401, data: { result: false, message: 'Sai mật khẩu' } }));
      expect(await c.quoteShopFeeDetailed({ weight: 1000 })).toEqual({ fee: 25000, estimated: true });
    });

    it('log cảnh báo khi dùng phí ước lượng và không log dữ liệu khách (cân nặng, tiền thu hộ)', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const c = makeClient();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockRejectedValueOnce(axiosErr({ status: 500 }));
        await c.quoteShopFeeDetailed({ weight: 1234, collectAmount: 987654 });
        const logged = warn.mock.calls.map((a) => String(a[0])).join('\n');
        expect(logged).toContain('phí ước lượng');
        expect(logged).not.toMatch(/1234|987654/);
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('registerWebhookUrl — POST /api/v2/auth/user/update', () => {
    // Cố ý không chứa chữ "token": looksLikeAuthFailure coi thông điệp có chữ này là lỗi xác thực và đăng nhập lại.
    const SECRET = 'S3cr3tWebhookValue0123456789abcd';
    const URL_WITH_SECRET = `https://api.tubutree.com/api/webhooks/gomdon/${SECRET}`;
    let logs: string[];
    let spies: jest.SpyInstance[];
    beforeEach(() => {
      logs = [];
      spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
        jest.spyOn(Logger.prototype, m).mockImplementation((...a: unknown[]) => {
          logs.push(a.map(String).join(' '));
        }),
      );
    });
    afterEach(() => spies.forEach((s) => s.mockRestore()));

    it('gửi webhook_url (form-data, Bearer) → ok', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce({ data: { result: true, message: 'Cập nhật thành công' } });
      expect(await c.registerWebhookUrl(URL_WITH_SECRET)).toEqual({ ok: true, message: 'Cập nhật thành công' });
      expect(mockHttp.post).toHaveBeenLastCalledWith('/api/v2/auth/user/update', expect.any(FormData), {
        headers: { Authorization: 'Bearer tok-1' },
      });
      const form = mockHttp.post.mock.calls[1][1] as FormData;
      expect(form.get('webhook_url')).toBe(URL_WITH_SECRET);
      expect([...form.keys()]).toEqual(['webhook_url']);
    });

    it('log che phần secret cuối đường dẫn: không dòng log nào chứa secret hay nguyên URL', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce({ data: { result: true } });
      await c.registerWebhookUrl(URL_WITH_SECRET);
      const joined = logs.join('\n');
      expect(joined).toContain('https://api.tubutree.com/api/webhooks/gomdon/***');
      expect(joined).not.toContain(SECRET);
      expect(joined).not.toContain(URL_WITH_SECRET);
    });

    it('Gomdon từ chối (result:false) kèm thông điệp lặp lại URL → message trả về và log đều đã che secret', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockResolvedValueOnce({ data: { result: false, message: `The webhook url ${URL_WITH_SECRET} is not reachable` } });
      const res = await c.registerWebhookUrl(URL_WITH_SECRET);
      expect(res.ok).toBe(false);
      expect(res.message).toContain('not reachable');
      expect(res.message).not.toContain(SECRET);
      expect(logs.join('\n')).not.toContain(SECRET);
    });

    it('lỗi HTTP/mạng → ok:false, không ném, không lộ secret; token ở query cũng được che', async () => {
      const c = makeClient();
      const withQuery = `https://api.tubutree.com/api/webhooks/gomdon?token=${SECRET}`;
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockRejectedValueOnce(axiosErr({ status: 500, data: { message: `boom for ${withQuery}` } }));
      const res = await c.registerWebhookUrl(withQuery);
      expect(res.ok).toBe(false);
      expect(JSON.stringify(res)).not.toContain(SECRET);
      expect(logs.join('\n')).not.toContain(SECRET);
    });

    it('chỉ nhận https: http, giao thức khác và chuỗi không phải URL → ok:false, không gọi Gomdon', async () => {
      const c = makeClient();
      for (const url of ['http://api.tubutree.com/api/webhooks/gomdon/abc', 'ftp://x/y', 'khong-phai-url']) {
        expect((await c.registerWebhookUrl(url)).ok).toBe(false);
      }
      expect(mockHttp.post).not.toHaveBeenCalled();
      expect(logs.join('\n')).not.toContain('khong-phai-url');
    });

    it('401 → đăng nhập lại 1 lần rồi đăng ký lại', async () => {
      const c = makeClient();
      mockHttp.post
        .mockResolvedValueOnce(LOGIN_OK)
        .mockRejectedValueOnce(axiosErr({ status: 401, data: { message: 'Mã token không đúng', result: false } }))
        .mockResolvedValueOnce(loginOk('tok-2'))
        .mockResolvedValueOnce({ data: { result: true } });
      expect((await c.registerWebhookUrl(URL_WITH_SECRET)).ok).toBe(true);
      expect(mockHttp.post).toHaveBeenLastCalledWith('/api/v2/auth/user/update', expect.any(FormData), {
        headers: { Authorization: 'Bearer tok-2' },
      });
    });

    it('chưa cấu hình Gomdon → ok:false (không ném)', async () => {
      process.env.GOMDON_BASE_URL = '';
      const c = makeClient();
      const res = await c.registerWebhookUrl(URL_WITH_SECRET);
      expect(res.ok).toBe(false);
      expect(mockHttp.post).not.toHaveBeenCalled();
    });
  });

  describe('sức khoẻ kết nối (UAT GOMDON-1: sai mật khẩu mà checkout vẫn mời thu gom)', () => {
    const LOGIN_REJECTED = axiosErr({ status: 401, data: { result: false, message: 'Tài khoản hoặc mật khẩu không đúng', data: null } });

    it('đăng nhập bị từ chối → lỗi tạo đơn là Rejected TẠM (thử lại lâu, chưa báo tạo tay) + ghi nhận tài khoản bị từ chối', async () => {
      const c = makeClient();
      mockHttp.post.mockRejectedValueOnce(LOGIN_REJECTED);
      const err = await c.createOrder(body).catch((e) => e);
      expect(err).toBeInstanceOf(GomdonRejectedError);
      expect((err as GomdonRejectedError).transient).toBe(true);
      expect(await c.getHealth()).toMatchObject({ credentialsRejected: true, lastError: expect.stringContaining('mật khẩu') });
    });

    it('vừa bị từ chối tài khoản → không đăng nhập lại liên tục (chống khoá tài khoản), vẫn Rejected TẠM', async () => {
      const c = makeClient();
      mockHttp.post.mockRejectedValueOnce(LOGIN_REJECTED);
      await c.createOrder(body).catch(() => undefined);
      const err = await c.createOrder(body).catch((e) => e);
      expect(err).toBeInstanceOf(GomdonRejectedError);
      expect((err as GomdonRejectedError).transient).toBe(true);
      expect(mockHttp.post).toHaveBeenCalledTimes(1);
    });

    it('tài khoản bị từ chối → tắt lựa chọn thu gom ở checkout; đăng nhập lại được → bật lại', async () => {
      const c = makeClient();
      process.env.GOMDON_PHONE = 'p';
      process.env.GOMDON_PASSWORD = 'x';
      systemConfig.get.mockImplementation(async (k: string, fb?: unknown) => (k === GOMDON_RECYCLING_TOGGLE_KEY ? true : fb));
      expect(await c.isRecyclingEnabled()).toBe(true);
      mockHttp.post.mockRejectedValueOnce(LOGIN_REJECTED);
      await c.createOrder(body).catch(() => undefined);
      expect(await c.isRecyclingEnabled()).toBe(false);

      mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
      expect(await c.checkConnection()).toMatchObject({ ok: true });
      expect(await c.isRecyclingEnabled()).toBe(true);
    });

    it('lỗi mạng/5xx khi đăng nhập KHÔNG coi là sai tài khoản (không tắt checkout)', async () => {
      const c = makeClient();
      mockHttp.post.mockRejectedValueOnce(axiosErr({ code: 'ECONNREFUSED' }));
      await c.createOrder(body).catch(() => undefined);
      expect((await c.getHealth()).credentialsRejected).toBe(false);
      expect((await c.getHealth()).lastError).toBeTruthy();
    });

    it('checkConnection: luôn đăng nhập thật (bỏ token cache) và trả kết quả cho admin', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
      await c.getValidToken();
      mockHttp.post.mockRejectedValueOnce(LOGIN_REJECTED);
      const r = await c.checkConnection();
      expect(r.ok).toBe(false);
      expect(r.message).toContain('mật khẩu');
      expect(mockHttp.post).toHaveBeenCalledTimes(2);
    });

    it('cron dò lại (chỉ leader chạy) thấy lần từ chối của replica KHÁC qua bản ghi chung → đăng nhập thử, được thì ghi chung để mọi replica bật lại thu gom (R4-SYNC-4)', async () => {
      const shared = { okAt: null as Date | null, rejectedAt: new Date(Date.now() - 31 * 60_000), rejectedMessage: 'sai mật khẩu' };
      const store = {
        load: jest.fn(async () => ({ ...shared })),
        recordOk: jest.fn(async (okAt: Date) => {
          shared.okAt = okAt;
        }),
        recordRejected: jest.fn().mockResolvedValue(undefined),
      };
      gomdonHealth.attachStore(store);
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
      await c.probeRejectedLogin(30 * 60_000);
      expect(mockHttp.post).toHaveBeenCalledWith('/api/v2/auth/login', expect.anything());
      expect(store.recordOk).toHaveBeenCalledTimes(1);
      expect((await c.getHealth()).credentialsRejected).toBe(false);
    });

    describe('khởi động lại API khi bản ghi chung còn giữ lần bị từ chối (sửa env rồi khởi động lại, R4-SYNC-4)', () => {
      function sharedStore(rejectedAgoMs: number | null) {
        const shared = {
          okAt: null as Date | null,
          rejectedAt: rejectedAgoMs == null ? null : new Date(Date.now() - rejectedAgoMs),
          rejectedMessage: rejectedAgoMs == null ? null : 'Đăng nhập Gomdon thất bại (HTTP 401): sai mật khẩu',
        };
        const store = {
          load: jest.fn(async () => ({ ...shared })),
          recordOk: jest.fn(async (at: Date) => {
            shared.okAt = at;
          }),
          recordRejected: jest.fn(async (at: Date, message: string) => {
            shared.rejectedAt = at;
            shared.rejectedMessage = message;
          }),
        };
        gomdonHealth.attachStore(store);
        return store;
      }
      const enableToggle = () =>
        systemConfig.get.mockImplementation(async (k: string) =>
          k === GOMDON_RECYCLING_TOGGLE_KEY ? true : { phone: '0987654321', password: 'secretpassword' },
        );

      it('tài khoản đã sửa đúng → đăng nhập thử ngay (không đợi cron dò 30 phút), ghi chung để mọi replica bật lại thu gom', async () => {
        const store = sharedStore(5 * 60_000);
        enableToggle();
        const c = makeClient();
        expect(await c.isRecyclingEnabled()).toBe(false);
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
        await c.recheckRejectedLoginOnBoot();
        expect(mockHttp.post).toHaveBeenCalledTimes(1);
        expect(mockHttp.post).toHaveBeenCalledWith('/api/v2/auth/login', expect.anything());
        expect(store.recordOk).toHaveBeenCalledTimes(1);
        expect(await c.isRecyclingEnabled()).toBe(true);
      });

      it('lần từ chối vừa mới (trong thời gian chờ chống khoá tài khoản) vẫn thử: tiến trình mới chưa gọi Gomdon lần nào', async () => {
        sharedStore(10_000);
        const c = makeClient();
        mockHttp.post.mockResolvedValueOnce(LOGIN_OK);
        await c.recheckRejectedLoginOnBoot();
        expect(mockHttp.post).toHaveBeenCalledTimes(1);
        expect((await c.getHealth()).credentialsRejected).toBe(false);
      });

      it('tài khoản vẫn sai → chỉ ghi lại lần từ chối, không ném lỗi, thu gom vẫn ẩn', async () => {
        const store = sharedStore(5 * 60_000);
        enableToggle();
        const c = makeClient();
        mockHttp.post.mockRejectedValueOnce(LOGIN_REJECTED);
        await expect(c.recheckRejectedLoginOnBoot()).resolves.toBeUndefined();
        expect(mockHttp.post).toHaveBeenCalledTimes(1);
        expect(store.recordRejected).toHaveBeenCalledTimes(1);
        expect(await c.isRecyclingEnabled()).toBe(false);
      });

      it('không bị từ chối → không đăng nhập lúc khởi động', async () => {
        sharedStore(null);
        await makeClient().recheckRejectedLoginOnBoot();
        expect(mockHttp.post).not.toHaveBeenCalled();
      });

      it('chưa cấu hình Gomdon (dev/test không có GOMDON_BASE_URL) → không gọi gì', async () => {
        delete process.env.GOMDON_BASE_URL;
        const store = sharedStore(5 * 60_000);
        await makeClient().recheckRejectedLoginOnBoot();
        expect(mockHttp.post).not.toHaveBeenCalled();
        expect(store.load).not.toHaveBeenCalled();
      });

      it('đọc bản ghi chung lỗi (DB chập) → không ném, không đăng nhập', async () => {
        gomdonHealth.attachStore({
          load: jest.fn().mockRejectedValue(new Error('db down')),
          recordOk: jest.fn(),
          recordRejected: jest.fn(),
        });
        await expect(makeClient().recheckRejectedLoginOnBoot()).resolves.toBeUndefined();
        expect(mockHttp.post).not.toHaveBeenCalled();
      });

      it('onApplicationBootstrap không chặn khởi động (Gomdon treo vẫn lên API)', async () => {
        sharedStore(5 * 60_000);
        const c = makeClient();
        let release!: (v: unknown) => void;
        mockHttp.post.mockReturnValueOnce(new Promise((r) => (release = r)));
        const recheck = jest.spyOn(c, 'recheckRejectedLoginOnBoot');
        expect(c.onApplicationBootstrap()).toBeUndefined();
        expect(recheck).toHaveBeenCalledTimes(1);
        await new Promise((r) => setImmediate(r));
        release(LOGIN_OK);
        await recheck.mock.results[0]!.value;
        expect((await c.getHealth()).credentialsRejected).toBe(false);
      });
    });

    it('tạo đơn thành công → ghi nhận lần gọi tốt gần nhất', async () => {
      const c = makeClient();
      mockHttp.post.mockResolvedValueOnce(LOGIN_OK).mockResolvedValueOnce(CREATE_OK);
      await c.createOrder(body);
      expect((await c.getHealth()).lastOkAt).not.toBeNull();
    });
  });
});
