import { NotFoundException, RequestMethod } from '@nestjs/common';
import { PHONE_LINK_ENABLED_KEY } from '../../system-config/phone-link-enabled';
import { AuthModule } from '../auth.module';
import { PHONE_LINK_ROUTE_PATH, PhoneLinkEnabledMiddleware } from './phone-link-enabled.middleware';

const MSS_ENV = {
  MSS_BASE_URL: 'https://mss.example.test',
  MSS_KEY_ID: 'k1',
  MSS_OUTBOUND_SECRET: 'a'.repeat(43),
  MSS_INBOUND_SECRET: 'b'.repeat(43),
};

const ENV_KEYS = [
  'NODE_ENV',
  'PHONE_OTP_CHANNEL',
  'PHONE_OTP_SENDER',
  'PHONE_OTP_ENABLED',
  'PHONE_OTP_ZNS_TEMPLATE_ID',
  'PHONE_OTP_ZNS_LINK_TEMPLATE_ID',
  'PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID',
  ...Object.keys(MSS_ENV),
];
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  process.env.NODE_ENV = 'test';
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

function mk(get: jest.Mock) {
  return new PhoneLinkEnabledMiddleware({ get } as never);
}
const flagIs = (value: unknown) => jest.fn().mockResolvedValue(value);

async function run(mw: PhoneLinkEnabledMiddleware) {
  const next = jest.fn();
  const out = await mw.use({}, {}, next).then(
    () => undefined,
    (e: unknown) => e,
  );
  return { next, out };
}

describe('PhoneLinkEnabledMiddleware: cờ auth.phone_link_enabled', () => {
  beforeEach(() => {
    process.env.PHONE_OTP_CHANNEL = 'fake';
  });

  it.each([
    ['false', false],
    ['thiếu dòng (null)', null],
    ['thiếu dòng (undefined)', undefined],
    ['chuỗi "true"', 'true'],
    ['chuỗi "TRUE"', 'TRUE'],
    ['số 1', 1],
    ['mảng', [true]],
    ['object', { enabled: true }],
  ])('cờ %s: ném 404 PHONE_LINK_OFF, không gọi next (dù kênh gửi sẵn sàng)', async (_label, value) => {
    const { next, out } = await run(mk(flagIs(value)));
    expect(out).toBeInstanceOf(NotFoundException);
    expect((out as NotFoundException).getStatus()).toBe(404);
    expect((out as NotFoundException).getResponse()).toMatchObject({ statusCode: 404, code: 'PHONE_LINK_OFF' });
    expect(next).not.toHaveBeenCalled();
  });

  it('đọc cờ lỗi (DB sập): coi là tắt, 404 PHONE_LINK_OFF, không gọi next', async () => {
    const { next, out } = await run(mk(jest.fn().mockRejectedValue(new Error('db down'))));
    expect(out).toBeInstanceOf(NotFoundException);
    expect((out as NotFoundException).getResponse()).toMatchObject({ code: 'PHONE_LINK_OFF' });
    expect(next).not.toHaveBeenCalled();
  });

  it('đọc đúng khoá auth.phone_link_enabled với mặc định false', async () => {
    const get = flagIs(true);
    await run(mk(get));
    expect(PHONE_LINK_ENABLED_KEY).toBe('auth.phone_link_enabled');
    expect(get).toHaveBeenCalledWith('auth.phone_link_enabled', false);
  });
});

describe('PhoneLinkEnabledMiddleware: cờ bật nhưng kênh gửi mã chưa sẵn sàng', () => {
  it.each<[string, Record<string, string>]>([
    ['không đặt PHONE_OTP_CHANNEL (ZNS nháp, không gửi được)', {}],
    ['kênh fake ở production', { PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'production' }],
    ['kênh gõ sai', { PHONE_OTP_CHANNEL: 'sms' }],
    ['kênh mss thiếu biến MSS', { PHONE_OTP_CHANNEL: 'mss' }],
    ['kênh mss thiếu một khoá', { PHONE_OTP_CHANNEL: 'mss', ...MSS_ENV, MSS_INBOUND_SECRET: '' }],
    ['kênh zns chưa có mã mẫu', { PHONE_OTP_CHANNEL: 'zns' }],
    ['kênh zns mã mẫu không phải số', { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: 'TPL1' }],
    ['kênh zns chỉ có mẫu OTP đăng nhập, thiếu mẫu gắn số (mẫu đăng nhập nói "mã đăng nhập", không dùng để gắn số)', { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123456' }],
    ['kênh zns mẫu gắn số rỗng', { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123456', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '' }],
    ['kênh zns mẫu gắn số không phải số', { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123456', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: 'TPL2' }],
    ['kênh zns có mẫu gắn số nhưng thiếu mẫu OTP đăng nhập', { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '654321' }],
    ['kênh zns chỉ có mẫu báo, thiếu mẫu gắn số', { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123456', PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '777' }],
  ])('%s: 404 PHONE_LINK_OFF, không gọi next', async (_label, env) => {
    Object.assign(process.env, env);
    const { next, out } = await run(mk(flagIs(true)));
    expect(out).toBeInstanceOf(NotFoundException);
    expect((out as NotFoundException).getResponse()).toMatchObject({ code: 'PHONE_LINK_OFF' });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('PhoneLinkEnabledMiddleware: cờ bật và kênh sẵn sàng thì đi tiếp', () => {
  it.each<[string, Record<string, string>]>([
    ['kênh fake ngoài production', { PHONE_OTP_CHANNEL: 'fake' }],
    ['tên cũ PHONE_OTP_SENDER=fake ngoài production', { PHONE_OTP_SENDER: 'fake' }],
    ['kênh zns có mẫu OTP và mẫu gắn số dạng số (mẫu báo không bắt buộc)', { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123456', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '654321' }],
    ['kênh zns đủ cả mẫu báo', { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123456', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '654321', PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '777' }],
    ['kênh mss đủ biến MSS', { PHONE_OTP_CHANNEL: 'mss', ...MSS_ENV }],
  ])('%s: gọi next đúng một lần, không ném', async (_label, env) => {
    Object.assign(process.env, env);
    const { next, out } = await run(mk(flagIs(true)));
    expect(out).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
  });

  it.each([undefined, 'false', '0', 'true'])('không xét PHONE_OTP_ENABLED (cờ đăng nhập SĐT = %p): vẫn đi tiếp', async (loginFlag) => {
    process.env.PHONE_OTP_CHANNEL = 'fake';
    if (loginFlag !== undefined) process.env.PHONE_OTP_ENABLED = loginFlag;
    const { next, out } = await run(mk(flagIs(true)));
    expect(out).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe('AuthModule gắn PhoneLinkEnabledMiddleware', () => {
  it('đường dẫn `auth/phone-link/*` cho mọi phương thức (khớp URL thật được kiểm bằng HTTP ở phone-link.controller.spec.ts)', () => {
    expect(PHONE_LINK_ROUTE_PATH).toBe('auth/phone-link/*');
    const forRoutes = jest.fn();
    const apply = jest.fn(() => ({ forRoutes }));
    new AuthModule().configure({ apply } as never);
    expect(apply).toHaveBeenCalledWith(PhoneLinkEnabledMiddleware);
    expect(forRoutes).toHaveBeenCalledWith({ path: PHONE_LINK_ROUTE_PATH, method: RequestMethod.ALL });
  });
});
