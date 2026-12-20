import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { RedisEmailOtpStore } from './email-otp.store';
import { EMAIL_OTP_DAILY_PER_IP, EMAIL_OTP_HOURLY_PER_EMAIL, EMAIL_OTP_MAILBOX_WRONG_PER_HOUR, EMAIL_OTP_MAX_WRONG, EMAIL_OTP_WRONG_PER_HOUR, recipientCooldownMs } from './email-otp.rules';

/**
 * Lua của RedisEmailOtpStore chạy trên Redis thật. Cần EMAIL_OTP_TEST_REDIS_URL (vd Redis tạm `docker run --rm -p 127.0.0.1:16399:6379 redis:7-alpine`);
 * không đặt thì bỏ qua, vì unit test thường không có Redis. Luật nghiệp vụ (trần, khoá sai 5 lần, dùng một lần) còn được kiểm ở
 * email-otp.service.spec.ts trên kho bộ nhớ cùng luật.
 */
const url = process.env.EMAIL_OTP_TEST_REDIS_URL;
const suite = url ? describe : describe.skip;

suite('RedisEmailOtpStore (Redis thật)', () => {
  let queue: Queue;
  let store: RedisEmailOtpStore;
  const slot = () => ({ id: randomUUID().replace(/-/g, ''), ip: `ip-${randomUUID()}`, day: `d-${randomUUID()}`, binding: `b${randomUUID().replace(/-/g, '')}` });

  beforeAll(() => {
    queue = new Queue(`eotp-test-${randomUUID()}`, { connection: { url: url! } });
    store = new RedisEmailOtpStore(queue);
  });
  afterAll(async () => {
    await queue.close();
  });

  it('W118b: mã xin trước lúc đổi khoá (băm cũ) vẫn xác minh được qua đối số legacy; băm sai thì tính lượt sai như thường', async () => {
    const s = slot();
    await store.start({ ...s, codeHash: 'old-key-hash' });
    expect(await store.verify(s.id, 'new-key-hash-of-wrong-code', s.binding, 'wrong-too')).toMatchObject({ kind: 'wrong' });
    expect(await store.verify(s.id, 'new-key-hash', s.binding, 'old-key-hash')).toEqual({ kind: 'ok' });
    expect(await store.verify(s.id, 'new-key-hash', s.binding, 'old-key-hash')).toEqual({ kind: 'missing' });
  });

  it('cấp mã, đúng thì xoá (dùng lại → missing)', async () => {
    const s = slot();
    expect(await store.start({ ...s, codeHash: 'h1' })).toEqual({ ok: true, cooldownMs: 60_000 });
    expect(await store.verify(s.id, 'h1', s.binding)).toEqual({ kind: 'ok' });
    expect(await store.verify(s.id, 'h1', s.binding)).toEqual({ kind: 'missing' });
  });

  it('chờ gửi lại: lần thứ hai trong 60 giây bị từ chối, kèm thời gian còn lại', async () => {
    const s = slot();
    await store.start({ ...s, codeHash: 'h1' });
    const r = await store.start({ ...s, codeHash: 'h2' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('cooldown');
      expect(r.retryAfterMs).toBeGreaterThan(55_000);
      expect(r.retryAfterMs).toBeLessThanOrEqual(60_000);
    }
    expect(await store.verify(s.id, 'h1', s.binding)).toEqual({ kind: 'ok' });
  });

  it(`sai ${EMAIL_OTP_MAX_WRONG - 1} lần đếm ngược, lần thứ ${EMAIL_OTP_MAX_WRONG} khoá; mã đúng sau đó không dùng được`, async () => {
    const s = slot();
    await store.start({ ...s, codeHash: 'good' });
    for (let left = EMAIL_OTP_MAX_WRONG - 1; left >= 1; left--) expect(await store.verify(s.id, 'bad', s.binding)).toEqual({ kind: 'wrong', attemptsLeft: left });
    expect(await store.verify(s.id, 'bad', s.binding)).toEqual({ kind: 'locked' });
    expect(await store.verify(s.id, 'good', s.binding)).toEqual({ kind: 'missing' });
  });

  it('W556g: cookie mới liên tục chỉ xin được 3 thư đầu, từ thư thứ 4 hộp thư giãn cách chung (khoá cdm); cancel gỡ giãn cách', async () => {
    const s = slot();
    const ip = (n: number) => ({ ...s, ip: `${s.ip}-${n}`, binding: `${s.binding}-${n}` });
    for (let i = 0; i < 3; i++) expect((await store.start({ ...ip(i), codeHash: `h${i}` })).ok).toBe(true);
    const fourth = await store.start({ ...ip(3), codeHash: 'h3' });
    expect(fourth).toMatchObject({ ok: false, reason: 'cooldown' });
    await store.cancel(ip(2));
    expect((await store.start({ ...ip(4), codeHash: 'h4' })).ok).toBe(true);
  });

  it('xác minh song song cùng mã: đúng một lần ok', async () => {
    const s = slot();
    await store.start({ ...s, codeHash: 'h' });
    const out = await Promise.all(Array.from({ length: 8 }, () => store.verify(s.id, 'h', s.binding)));
    expect(out.filter((r) => r.kind === 'ok')).toHaveLength(1);
  });

  it('chờ gửi lại tăng dần theo số thư tới hộp thư trong giờ (cùng bậc với recipientCooldownMs), khoá cd có đúng hạn đó', async () => {
    const s = slot();
    const client = (await queue.client) as unknown as { del(...k: string[]): Promise<number>; pttl(k: string): Promise<number> };
    const got: number[] = [];
    for (let i = 1; i <= 6; i++) {
      const r = await store.start({ ...s, codeHash: `h${i}` });
      if (!r.ok) throw new Error(`lần ${i} bị từ chối: ${r.reason}`);
      got.push(r.cooldownMs);
      const ttl = await client.pttl(`tubu:auth:eotp:cd:${s.id}:${s.binding}`);
      expect(ttl).toBeGreaterThan(r.cooldownMs - 5_000);
      expect(ttl).toBeLessThanOrEqual(r.cooldownMs);
      await client.del(`tubu:auth:eotp:cd:${s.id}:${s.binding}`, `tubu:auth:eotp:cdm:${s.id}`);
    }
    expect(got).toEqual([1, 2, 3, 4, 5, 6].map(recipientCooldownMs));
  });

  it('cancelCodeOnly: xoá mã nhưng giữ giãn cách gửi lại và mọi bộ đếm trần', async () => {
    const s = slot();
    await store.start({ ...s, codeHash: 'h1' });
    await store.cancelCodeOnly(s);
    expect(await store.verify(s.id, 'h1', s.binding)).toEqual({ kind: 'missing' });
    expect(await store.start({ ...s, codeHash: 'h2' })).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(await queue.client.then((c) => c.get(`tubu:auth:eotp:he:${s.id}`))).toBe('1');
  });

  it('cancelCodeAndNumber: xoá mã, giãn cách và trần theo số; GIỮ trần IP theo giờ, IP theo ngày và tổng ngày', async () => {
    const s = slot();
    const c = (await queue.client) as unknown as { get(k: string): Promise<string | null> };
    await store.start({ ...s, codeHash: 'h1' });
    await store.cancelCodeAndNumber(s);
    expect(await store.verify(s.id, 'h1', s.binding)).toEqual({ kind: 'missing' });
    expect(await c.get(`tubu:auth:eotp:he:${s.id}`)).toBe('0');
    expect(await c.get(`tubu:auth:eotp:hi:${s.ip}`)).toBe('1');
    expect(await c.get(`tubu:auth:eotp:d:${s.day}`)).toBe('1');
    expect(await c.get(`tubu:auth:eotp:di:${s.day}:${s.ip}`)).toBe('1');
    expect(await store.start({ ...s, codeHash: 'h2' })).toMatchObject({ ok: true });
  });

  it('gửi thư hỏng (cancel) không tính vào bậc chờ: lần sau vẫn chờ 60 giây', async () => {
    const s = slot();
    await store.start({ ...s, codeHash: 'h1' });
    await store.cancel(s);
    await store.start({ ...s, codeHash: 'h2' });
    await store.cancel(s);
    await store.start({ ...s, codeHash: 'h3' });
    await store.cancel(s);
    expect(await store.start({ ...s, codeHash: 'h4' })).toEqual({ ok: true, cooldownMs: 60_000 });
  });

  it(`trần ${EMAIL_OTP_HOURLY_PER_EMAIL}/giờ theo email; cancel trả lại lượt và xoá thời gian chờ`, async () => {
    const s = slot();
    const client = (await queue.client) as unknown as { del(...k: string[]): Promise<number> };
    for (let i = 0; i < EMAIL_OTP_HOURLY_PER_EMAIL; i++) {
      expect((await store.start({ ...s, ip: `ip-${i}-${s.ip}`, codeHash: `h${i}` })).ok).toBe(true);
      await client.del(`tubu:auth:eotp:cd:${s.id}:${s.binding}`, `tubu:auth:eotp:cdm:${s.id}`);
    }
    const over = await store.start({ ...s, codeHash: 'x' });
    expect(over).toMatchObject({ ok: false, reason: 'email_hourly' });
    await store.cancel(s);
    expect(await store.verify(s.id, `h${EMAIL_OTP_HOURLY_PER_EMAIL - 1}`, s.binding)).toEqual({ kind: 'missing' });
    expect((await store.start({ ...s, codeHash: 'again' })).ok).toBe(true);
  });

  it(`w81-06: trần ${EMAIL_OTP_HOURLY_PER_EMAIL} thư/giờ tính theo email, không theo trình duyệt: mỗi lần một cookie và IP khác vẫn bị chặn ở thư thứ ${EMAIL_OTP_HOURLY_PER_EMAIL + 1}`, async () => {
    const s = slot();
    const client = (await queue.client) as unknown as { del(...k: string[]): Promise<number> };
    for (let i = 0; i < EMAIL_OTP_HOURLY_PER_EMAIL; i++) {
      expect((await store.start({ ...s, ip: `ip-${i}-${s.ip}`, binding: `b${i}-${s.binding}`, codeHash: `h${i}` })).ok).toBe(true);
      await client.del(`tubu:auth:eotp:cd:${s.id}:${s.binding}`, `tubu:auth:eotp:cdm:${s.id}`);
    }
    expect(await store.start({ ...s, ip: `ip-new-${s.ip}`, binding: `b-new-${s.binding}`, codeHash: 'x' })).toMatchObject({ ok: false, reason: 'email_hourly' });
  });

  it(`lượt sai cộng dồn qua mã trên cùng trình duyệt: ${EMAIL_OTP_WRONG_PER_HOUR} lần sai trong giờ thì trình duyệt đó không xin được mã mới (email_hourly); trình duyệt khác vẫn xin được`, async () => {
    const s = slot();
    const client = (await queue.client) as unknown as { del(...k: string[]): Promise<number> };
    for (let k = 0; k < EMAIL_OTP_WRONG_PER_HOUR / EMAIL_OTP_MAX_WRONG; k++) {
      expect((await store.start({ ...s, codeHash: `good${k}` })).ok).toBe(true);
      for (let i = 0; i < EMAIL_OTP_MAX_WRONG; i++) await store.verify(s.id, 'bad', s.binding);
      await client.del(`tubu:auth:eotp:cd:${s.id}:${s.binding}`, `tubu:auth:eotp:cdm:${s.id}`);
    }
    expect(await store.start({ ...s, codeHash: 'again' })).toMatchObject({ ok: false, reason: 'email_hourly' });
    expect((await store.start({ ...s, binding: 'b-owner', codeHash: 'owner' })).ok).toBe(true);
    expect(await store.verify(s.id, 'owner', 'b-owner')).toEqual({ kind: 'ok' });
  });

  it('W80-01: trình duyệt khác (cookie khác hoặc không có) không so được mã của ai: ô mã riêng của nó trống → missing, không có cookie → unbound; không trừ lượt của mã, không tăng bộ đếm sai', async () => {
    const s = slot();
    const client = (await queue.client) as unknown as { exists(...k: string[]): Promise<number> };
    await store.start({ ...s, codeHash: 'good' });
    for (let i = 0; i < 3 * EMAIL_OTP_WRONG_PER_HOUR; i++) expect(await store.verify(s.id, 'bad', 'b-attacker')).toEqual({ kind: 'missing' });
    expect(await store.verify(s.id, 'good', 'b-attacker')).toEqual({ kind: 'missing' });
    expect(await store.verify(s.id, 'good', '')).toEqual({ kind: 'unbound' });
    expect(await client.exists(`tubu:auth:eotp:wh:${s.id}`, `tubu:auth:eotp:wb:${s.id}:b-attacker`)).toBe(0);
    expect(await store.verify(s.id, 'bad', s.binding)).toEqual({ kind: 'wrong', attemptsLeft: EMAIL_OTP_MAX_WRONG - 1 });
    expect(await store.verify(s.id, 'good', s.binding)).toEqual({ kind: 'ok' });
  });

  it('w556g: mã khoá theo (hộp thư, trình duyệt): trình duyệt khác xin mã cho cùng email không thay mã đang chờ và không dính chờ gửi lại của trình duyệt này', async () => {
    const s = slot();
    const other = `b-other-${s.binding}`;
    expect(await store.start({ ...s, codeHash: 'owner-code' })).toEqual({ ok: true, cooldownMs: 60_000 });
    expect(await store.start({ ...s, binding: other, ip: `ip2-${s.ip}`, codeHash: 'attacker-code' })).toEqual({ ok: true, cooldownMs: 60_000 });
    expect(await store.start({ ...s, codeHash: 'owner-again' })).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(await store.verify(s.id, 'attacker-code', s.binding)).toMatchObject({ kind: 'wrong' });
    expect(await store.verify(s.id, 'owner-code', s.binding)).toEqual({ kind: 'ok' });
    expect(await store.verify(s.id, 'attacker-code', other)).toEqual({ kind: 'ok' });
  });

  it('w556g: cancel chỉ xoá mã và chờ gửi lại của trình duyệt đó', async () => {
    const s = slot();
    const other = `b-other-${s.binding}`;
    await store.start({ ...s, codeHash: 'owner-code' });
    await store.start({ ...s, binding: other, ip: `ip2-${s.ip}`, codeHash: 'other-code' });
    await store.cancel({ ...s, binding: other, ip: `ip2-${s.ip}` });
    expect(await store.verify(s.id, 'other-code', other)).toEqual({ kind: 'missing' });
    expect(await store.verify(s.id, 'owner-code', s.binding)).toEqual({ kind: 'ok' });
  });

  it('w556g: mã nằm ở khoá cũ (theo hộp thư, không theo trình duyệt) không còn được nhận: missing', async () => {
    const s = slot();
    const client = (await queue.client) as unknown as { hset(k: string, ...a: string[]): Promise<number>; pexpire(k: string, ms: number): Promise<number> };
    await client.hset(`tubu:auth:eotp:c:${s.id}`, 'h', 'legacy', 'n', '0', 'b', s.binding);
    await client.pexpire(`tubu:auth:eotp:c:${s.id}`, 60_000);
    expect(await store.verify(s.id, 'legacy', s.binding)).toEqual({ kind: 'missing' });
    expect(await store.verify(s.id, 'bad', s.binding)).toEqual({ kind: 'missing' });
  });

  it(`W80-01: trần chung của hộp thư (${EMAIL_OTP_MAILBOX_WRONG_PER_HOUR} lần sai/giờ, mọi trình duyệt): quá trần thì mỗi lần sai huỷ mã; số lần còn lại tính cả trần này`, async () => {
    const s = slot();
    const client = (await queue.client) as unknown as { del(...k: string[]): Promise<number> };
    for (const [b, tries] of [['b-1', EMAIL_OTP_MAX_WRONG], ['b-2', 3]] as const) {
      await store.start({ ...s, binding: b, codeHash: `g-${b}` });
      for (let i = 0; i < tries; i++) await store.verify(s.id, 'bad', b);
      await client.del(`tubu:auth:eotp:cd:${s.id}:${s.binding}`, `tubu:auth:eotp:cdm:${s.id}`);
    }
    await store.start({ ...s, codeHash: 'own' });
    expect(await store.verify(s.id, 'bad', s.binding)).toEqual({ kind: 'wrong', attemptsLeft: 2 });
    expect(await store.verify(s.id, 'bad', s.binding)).toEqual({ kind: 'wrong', attemptsLeft: 1 });
    expect(await store.verify(s.id, 'bad', s.binding)).toEqual({ kind: 'locked' });
    await client.del(`tubu:auth:eotp:cd:${s.id}:${s.binding}`, `tubu:auth:eotp:cdm:${s.id}`);
    await store.start({ ...s, codeHash: 'own2' });
    expect(await store.verify(s.id, 'own2', s.binding)).toEqual({ kind: 'ok' });
  });

  it(`trần ${EMAIL_OTP_DAILY_PER_IP}/ngày theo IP (ip_daily) khi trần giờ theo IP được đặt lại`, async () => {
    const s = slot();
    const client = (await queue.client) as unknown as { del(...k: string[]): Promise<number> };
    for (let i = 0; i < EMAIL_OTP_DAILY_PER_IP; i++) {
      expect((await store.start({ ...s, id: `${s.id}-${i}`, codeHash: 'h' })).ok).toBe(true);
      await client.del(`tubu:auth:eotp:hi:${s.ip}`);
    }
    expect(await store.start({ ...s, id: `${s.id}-x`, codeHash: 'h' })).toMatchObject({ ok: false, reason: 'ip_daily' });
  });

  it('khoá mã có hạn (PTTL) ≤ 10 phút, bộ đếm có hạn', async () => {
    const s = slot();
    await store.start({ ...s, codeHash: 'h' });
    const client = (await queue.client) as unknown as { pttl(k: string): Promise<number> };
    const codeTtl = await client.pttl(`tubu:auth:eotp:c:${s.id}:${s.binding}`);
    expect(codeTtl).toBeGreaterThan(9 * 60_000);
    expect(codeTtl).toBeLessThanOrEqual(10 * 60_000);
    expect(await client.pttl(`tubu:auth:eotp:he:${s.id}`)).toBeGreaterThan(0);
    expect(await client.pttl(`tubu:auth:eotp:hi:${s.ip}`)).toBeGreaterThan(0);
    expect(await client.pttl(`tubu:auth:eotp:d:${s.day}`)).toBeGreaterThan(0);
    expect(await client.pttl(`tubu:auth:eotp:di:${s.day}:${s.ip}`)).toBeGreaterThan(0);
    await store.verify(s.id, 'bad', s.binding);
    expect(await client.pttl(`tubu:auth:eotp:wh:${s.id}`)).toBeGreaterThan(0);
    expect(await client.pttl(`tubu:auth:eotp:wb:${s.id}:${s.binding}`)).toBeGreaterThan(0);
    expect(await client.pttl(`tubu:auth:eotp:wb:${s.id}:${s.binding}`)).toBeLessThanOrEqual(60 * 60_000);
  });
});
