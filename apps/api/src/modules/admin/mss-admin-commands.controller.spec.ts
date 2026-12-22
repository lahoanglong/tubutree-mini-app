import { HttpException, Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { bodyParserErrorHandler, createBodyParsers, requestInputGuard } from '../../common/body-limits';
import { readMssEnv } from '../integrations/mss/mss-config';
import { MSS_ENV_READER } from '../integrations/mss/mss-flags';
import { MSS_UNAUTHORIZED_BODY } from '../integrations/mss/mss-inbound.guard';
import { computeMssSignature } from '../integrations/mss/mss-signer';
import { MssAdminCommandsController } from './mss-admin-commands.controller';
import { MssAdminCommandsService } from './mss-admin-commands.service';

const INBOUND = 'inbound-secret-not-for-prod-0123456789abcdef';
const env = readMssEnv({
  NODE_ENV: 'test',
  MSS_BASE_URL: 'https://mss.example.test',
  MSS_KEY_ID: 'tubu-test',
  MSS_OUTBOUND_SECRET: 'outbound-secret-not-for-prod-0123456789',
  MSS_INBOUND_SECRET: INBOUND,
});
const actor = { mss_user_id: 'u1', mss_username: 'lan', mss_role: 'SALE', tubu_user_id: 'tubu-u1' };

describe('POST /api/integrations/mss/admin-command/* (HTTP thật, chữ ký HMAC)', () => {
  let app: INestApplication;
  let base: string;
  const execute = jest.fn();

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mod = await Test.createTestingModule({
      controllers: [MssAdminCommandsController],
      providers: [
        { provide: MSS_ENV_READER, useValue: () => env },
        { provide: MssAdminCommandsService, useValue: { execute } },
      ],
    }).compile();
    app = mod.createNestApplication({ bodyParser: false, logger: false });
    app.use(...createBodyParsers('access-secret-not-for-prod-0123456789abc', 30), bodyParserErrorHandler, requestInputGuard);
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  });
  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });
  beforeEach(() => {
    execute.mockReset();
    execute.mockResolvedValue({ ok: true, command: 'order.status', order_code: 'TUBU2026111912345', changed: true, replayed: false, status: 'PACKED' });
  });

  const body = (ts: number, over: Record<string, unknown> = {}, params: Record<string, unknown> = { status: 'PACKED' }) =>
    JSON.stringify({ command: 'order.status', order_code: 'TUBU2026111912345', idempotency_key: 'k_0123456789abcdef', actor, issued_at: ts, params, ...over });
  const sign = (raw: string, ts: number, secret = INBOUND) => ({
    'x-mss-key-id': 'tubu-test',
    'x-mss-timestamp': String(ts),
    'x-mss-signature': computeMssSignature(secret, ts, Buffer.from(raw)),
  });
  const post = (route: string, raw: string, headers: Record<string, string>) =>
    fetch(`${base}/api/integrations/mss/admin-command/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: raw });
  // Mỗi ca một giờ ký riêng (lùi dần, vẫn trong cửa sổ 300 giây): cùng thân, cùng giây là cùng chữ ký và cổng coi là phát lại.
  // Mốc giờ lấy một lần: đọc lại đồng hồ mỗi lần ký thì lúc sang giây mới, số lùi bị bù mất và hai chữ ký trùng nhau.
  let nextTs = Math.floor(Date.now() / 1000);
  const now = () => nextTs--;

  it('ký đúng, thân khớp đường dẫn: 200 và service nhận lệnh đã đọc', async () => {
    const ts = now();
    const raw = body(ts);
    const res = await post('order.status', raw, sign(raw, ts));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: 'PACKED' });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toMatchObject({ command: 'order.status', status: 'PACKED', orderCode: 'TUBU2026111912345', actor: { tubuUserId: 'tubu-u1' } });
  });

  it('thân nói lệnh khác đường dẫn: 400 command_mismatch, service không được gọi', async () => {
    const ts = now();
    const raw = body(ts);
    const res = await post('order.staff_note', raw, sign(raw, ts));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'command_mismatch' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('issued_at khác X-Mss-Timestamp (ký đúng theo header): 400 issued_at_mismatch', async () => {
    const ts = now();
    const raw = body(ts - 5);
    const res = await post('order.status', raw, sign(raw, ts));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'issued_at_mismatch' });
  });

  it('trạng thái huỷ: 400 status_not_allowed', async () => {
    const ts = now();
    const raw = body(ts, {}, { status: 'CANCELLED' });
    const res = await post('order.status', raw, sign(raw, ts));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'status_not_allowed' });
  });

  it('thân không phải JSON object: 400 invalid_body', async () => {
    const ts = now();
    const raw = '[1]';
    const res = await post('order.status', raw, sign(raw, ts));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_body' });
  });

  it('lỗi HttpException của service giữ nguyên mã và thân {error,message}', async () => {
    execute.mockRejectedValue(new HttpException({ error: 'forbidden_for_staff', message: 'forbidden_for_staff' }, 403));
    const ts = now();
    const raw = body(ts);
    const res = await post('order.status', raw, sign(raw, ts));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'forbidden_for_staff' });
  });

  it('sai chữ ký: 401, service không được gọi', async () => {
    const ts = now();
    const raw = body(ts);
    const res = await post('order.status', raw, sign(raw, ts, 'wrong-secret-0123456789abcdef0123456789'));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(MSS_UNAUTHORIZED_BODY);
    expect(execute).not.toHaveBeenCalled();
  });

  it('lệch giờ quá 300 giây: 401', async () => {
    const ts = now() - 400;
    const raw = body(ts);
    const res = await post('order.status', raw, sign(raw, ts));
    expect(res.status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });

  it('không chữ ký: 401', async () => {
    const res = await post('order.status', body(now()), {});
    expect(res.status).toBe(401);
  });

  it('order.confirm_payment: ký đúng, 200', async () => {
    execute.mockResolvedValue({ ok: true, command: 'order.confirm_payment', order_code: 'TUBU2026111912345', changed: true, replayed: false, payment_status: 'PAID', already_paid: false });
    const ts = now();
    const raw = body(ts, { command: 'order.confirm_payment' }, { amount: 250000 });
    const res = await post('order.confirm_payment', raw, sign(raw, ts));
    expect(res.status).toBe(200);
    expect(execute.mock.calls[0][0]).toMatchObject({ command: 'order.confirm_payment', amount: 250000 });
  });

  it('order.confirm_payment thiếu số tiền: 400, service không được gọi', async () => {
    const ts = now();
    const raw = body(ts, { command: 'order.confirm_payment' }, {});
    expect((await post('order.confirm_payment', raw, sign(raw, ts))).status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it('lệnh không có trong hợp đồng (order.cancel): 404', async () => {
    const ts = now();
    const raw = body(ts, { command: 'order.cancel' });
    const res = await post('order.cancel', raw, sign(raw, ts));
    expect(res.status).toBe(404);
    expect(execute).not.toHaveBeenCalled();
  });
});
