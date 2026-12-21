import type { Queue } from 'bullmq';
import { withQueueTimeout } from '../../../jobs/queue-timeout';
import {
  EMAIL_OTP_DAILY_PER_IP,
  EMAIL_OTP_DAILY_TOTAL,
  EMAIL_OTP_DAY_MS,
  EMAIL_OTP_HOUR_MS,
  EMAIL_OTP_HOURLY_PER_EMAIL,
  EMAIL_OTP_HOURLY_PER_IP,
  EMAIL_OTP_MAILBOX_WRONG_PER_HOUR,
  EMAIL_OTP_MAX_WRONG,
  EMAIL_OTP_COOLDOWN_LONG_AFTER,
  EMAIL_OTP_COOLDOWN_LONG_MS,
  EMAIL_OTP_COOLDOWN_MID_AFTER,
  EMAIL_OTP_COOLDOWN_MID_MS,
  EMAIL_OTP_RESEND_COOLDOWN_MS,
  EMAIL_OTP_TTL_MS,
  EMAIL_OTP_WRONG_PER_HOUR,
  recipientCooldownMs,
} from './email-otp.rules';

export type EmailOtpLimit = 'cooldown' | 'email_hourly' | 'ip_hourly' | 'ip_daily' | 'daily_cap';
/** `cooldownMs`: thời gian chờ trước lần gửi kế tới hộp thư này (dài dần theo số thư trong giờ, xem recipientCooldownMs). */
export type EmailOtpStartResult = { ok: true; cooldownMs: number } | { ok: false; reason: EmailOtpLimit; retryAfterMs: number };
/** `unbound`: lần nhập không kèm cookie gắn mã (băm rỗng): không so mã, không đếm gì. Mã của trình duyệt khác nằm ở ô khác nên với trình duyệt này chỉ là `missing`. */
export type EmailOtpVerifyResult = { kind: 'ok' } | { kind: 'wrong'; attemptsLeft: number } | { kind: 'locked' } | { kind: 'missing' } | { kind: 'unbound' };

export interface EmailOtpStartInput {
  /** emailIdentityHash của hộp thư. */
  id: string;
  /** Khoá IP đã gom (throttleIpKey). */
  ip: string;
  /** Ngày theo giờ máy chủ (YYYY-MM-DD) cho trần thư mỗi ngày. */
  day: string;
  /** emailOtpBindingHash của cookie trình duyệt xin mã: mã nằm ở ô riêng của trình duyệt này (chỉ nhập được từ đây), chờ gửi lại và lượt sai cũng đếm theo trình duyệt này. */
  binding: string;
  codeHash: string;
}

/**
 * Kho mã đăng nhập email: mỗi thao tác là MỘT lệnh nguyên tử, nên hai lần xác minh đồng thời cùng mã chỉ một lần thắng (mã dùng
 * một lần) và lần đoán sai thứ 5 xoá mã ngay trong cùng lệnh. Mã khoá theo (hộp thư, trình duyệt): người khác xin mã cho cùng email
 * không thay được, cũng không chặn được mã đang chờ của trình duyệt kia; trần thư theo hộp thư vẫn chung mọi trình duyệt.
 */
export interface EmailOtpStore {
  /** Kiểm trần (chờ gửi lại của trình duyệt này, lượt sai trong giờ của trình duyệt này, theo email, theo IP, theo ngày) rồi mới cất mã mới thay mã cũ của CÙNG trình duyệt; vượt trần thì không đổi gì. */
  start(input: EmailOtpStartInput): Promise<EmailOtpStartResult>;
  /** Gửi thư thất bại: xoá mã và thời gian chờ của trình duyệt này, trả lại lượt đếm để khách bấm gửi lại được ngay. */
  cancel(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void>;
  /** Chỉ xoá mã: giữ giãn cách gửi lại và MỌI bộ đếm trần. Dùng khi tin đã được nhà gửi tra và báo không tới số này (một lượt tra tốn trần của nhà gửi), để không dò số miễn phí. */
  cancelCodeOnly(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void>;
  /** Xoá mã, giãn cách gửi lại và trả lại lượt đếm THEO SỐ; vẫn giữ trần IP theo giờ, IP theo ngày và tổng ngày. Dùng khi lỗi là của cả vùng nhà gửi, không phải của số. */
  cancelCodeAndNumber(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void>;
  /** `binding`: băm cookie trình duyệt gửi kèm lần nhập (chuỗi rỗng khi không có → `unbound`); chỉ so với mã của chính trình duyệt này. */
  /** `legacyCodeHash`: băm của cùng mã theo khoá cũ (mã xin trước lúc đổi khoá); khớp một trong hai thì đúng. Bỏ đi sau khi mọi mã cũ đã hết hạn (10 phút). */
  verify(id: string, codeHash: string, binding: string, legacyCodeHash?: string): Promise<EmailOtpVerifyResult>;
}

/**
 * Trần gửi mã của một kho. Mặc định là trần email; kho mã SĐT (phone-otp) truyền trần chặt hơn vì mỗi tin Zalo tốn phí. Mọi giá trị khác
 * (thời hạn mã, lượt sai, giãn cách gửi lại) dùng chung luật email-otp.rules.
 */
export interface OtpStoreLimits {
  hourlyPerId: number;
  hourlyPerIp: number;
  dailyPerIp: number;
  dailyTotal: number;
}
export const EMAIL_OTP_STORE_LIMITS: OtpStoreLimits = {
  hourlyPerId: EMAIL_OTP_HOURLY_PER_EMAIL,
  hourlyPerIp: EMAIL_OTP_HOURLY_PER_IP,
  dailyPerIp: EMAIL_OTP_DAILY_PER_IP,
  dailyTotal: EMAIL_OTP_DAILY_TOTAL,
};

export const EMAIL_OTP_STORE = Symbol('EMAIL_OTP_STORE');

const PREFIX = 'tubu:auth:eotp';
const codeKey = (id: string, binding: string) => `${PREFIX}:c:${id}:${binding}`;
/** Chờ gửi lại theo trình duyệt: kẻ xin mã hộ email của người khác không khoá được nút "Gửi lại mã" của chủ hộp thư. */
const cooldownKey = (id: string, binding: string) => `${PREFIX}:cd:${id}:${binding}`;
/** Lượt sai trong giờ của hộp thư, mọi trình duyệt (trần chung chống dò mã, không chặn xin mã). */
const mailboxWrongKey = (id: string) => `${PREFIX}:wh:${id}`;
/** Lượt sai trong giờ của hộp thư trên một trình duyệt (đủ thì trình duyệt đó không xin được mã mới). */
const browserWrongKey = (id: string, binding: string) => `${PREFIX}:wb:${id}:${binding}`;
/** Giãn cách chung mọi trình duyệt, chỉ bật từ thư thứ 3 trong giờ: cookie mới liên tục không nhồi được hàng chục thư vào hộp thư người khác. */
const mailboxCooldownKey = (id: string) => `${PREFIX}:cdm:${id}`;
const keys = (i: Omit<EmailOtpStartInput, 'codeHash'>) => [
  codeKey(i.id, i.binding),
  cooldownKey(i.id, i.binding),
  `${PREFIX}:he:${i.id}`,
  `${PREFIX}:hi:${i.ip}`,
  `${PREFIX}:d:${i.day}`,
  `${PREFIX}:di:${i.day}:${i.ip}`,
  browserWrongKey(i.id, i.binding),
  mailboxCooldownKey(i.id),
];

// KEYS: mã và chờ gửi lại của trình duyệt xin mã, đếm giờ theo email, đếm giờ theo IP, đếm ngày, đếm ngày theo IP, lượt sai trong giờ của hộp thư trên trình duyệt xin mã.
// Bộ đếm thiếu hạn (PTTL -1) được đặt lại hạn để không kẹt mãi. Chờ gửi lại dài dần theo số thư tới hộp thư này trong giờ
// (ARGV[3] cơ bản, ARGV[11..14] ngưỡng/độ dài bậc giữa và bậc dài), cùng luật với recipientCooldownMs.
const START_LUA = `
local cd = redis.call('PTTL', KEYS[2])
if cd > 0 then return {'cooldown', cd} end
local cm = redis.call('PTTL', KEYS[8])
if cm > 0 then return {'cooldown', cm} end
local function over(key, max)
  local n = tonumber(redis.call('GET', key) or '0')
  if n >= max then
    local t = redis.call('PTTL', key)
    if t < 0 then t = 0 end
    return t
  end
  return false
end
local t = over(KEYS[7], tonumber(ARGV[10]))
if t then return {'email_hourly', t} end
t = over(KEYS[3], tonumber(ARGV[6]))
if t then return {'email_hourly', t} end
t = over(KEYS[4], tonumber(ARGV[7]))
if t then return {'ip_hourly', t} end
t = over(KEYS[6], tonumber(ARGV[9]))
if t then return {'ip_daily', t} end
t = over(KEYS[5], tonumber(ARGV[8]))
if t then return {'daily_cap', t} end
local function bump(key, ttl)
  local n = redis.call('INCR', key)
  if n == 1 or redis.call('PTTL', key) < 0 then redis.call('PEXPIRE', key, ttl) end
end
bump(KEYS[3], ARGV[4])
bump(KEYS[4], ARGV[4])
bump(KEYS[5], ARGV[5])
bump(KEYS[6], ARGV[5])
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'h', ARGV[1], 'n', '0')
redis.call('PEXPIRE', KEYS[1], ARGV[2])
local sent = tonumber(redis.call('GET', KEYS[3]) or '0')
local cdms = tonumber(ARGV[3])
if sent > tonumber(ARGV[13]) then cdms = tonumber(ARGV[14])
elseif sent > tonumber(ARGV[11]) then cdms = tonumber(ARGV[12]) end
redis.call('SET', KEYS[2], '1', 'PX', cdms)
if sent > tonumber(ARGV[11]) then redis.call('SET', KEYS[8], '1', 'PX', cdms) end
return {'ok', cdms}
`;

const CANCEL_CODE_AND_NUMBER_LUA = `
redis.call('DEL', KEYS[1], KEYS[2], KEYS[8])
local n = tonumber(redis.call('GET', KEYS[3]) or '0')
if n > 0 then redis.call('DECR', KEYS[3]) end
return 1
`;

const CANCEL_CODE_ONLY_LUA = `
redis.call('DEL', KEYS[1])
return 1
`;

const CANCEL_LUA = `
redis.call('DEL', KEYS[1], KEYS[2], KEYS[8])
for i = 3, 6 do
  local n = tonumber(redis.call('GET', KEYS[i]) or '0')
  if n > 0 then redis.call('DECR', KEYS[i]) end
end
return 1
`;

// KEYS: mã của trình duyệt này, lượt sai trong giờ của hộp thư (mọi trình duyệt), lượt sai trong giờ của hộp thư trên trình duyệt này.
// ARGV: băm mã khách gửi, số lần sai tối đa của một mã, hạn bộ đếm giờ, băm cookie trình duyệt, trần chung của hộp thư, băm theo khoá cũ ('' nếu không có).
// Ô mã nằm theo băm cookie nên trình duyệt khác chỉ thấy ô trống ('missing'): không so được mã của ai, không đếm gì. Không cookie → 'unbound'.
// Đúng thì xoá (dùng một lần); sai thì cộng hai bộ đếm và lượt của mã; huỷ mã khi sai đủ số lần của mã, hoặc khi hộp thư đã quá trần chung.
// Số lần còn lại là số nhỏ hơn giữa lượt còn của mã và lượt còn tới khi quá trần chung.
const VERIFY_LUA = `
if ARGV[4] == '' then return {'unbound', 0} end
local h = redis.call('HGET', KEYS[1], 'h')
if not h then return {'missing', 0} end
if h == ARGV[1] or (ARGV[6] ~= '' and h == ARGV[6]) then
  redis.call('DEL', KEYS[1])
  return {'ok', 0}
end
local function bump(key)
  local n = redis.call('INCR', key)
  if n == 1 or redis.call('PTTL', key) < 0 then redis.call('PEXPIRE', key, ARGV[3]) end
  return n
end
local w = bump(KEYS[2])
bump(KEYS[3])
local n = redis.call('HINCRBY', KEYS[1], 'n', 1)
local max = tonumber(ARGV[2])
local cap = tonumber(ARGV[5])
if n >= max or w > cap then
  redis.call('DEL', KEYS[1])
  return {'locked', 0}
end
local left = max - n
if cap - w + 1 < left then left = cap - w + 1 end
return {'wrong', left}
`;

/** Phần ioredis cần ở đây; client của BullMQ chuyển tiếp lệnh sang ioredis nhưng không khai báo kiểu cho EVAL. */
interface RedisEval {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

const REDIS_TIMEOUT_MS = 2_000;

function pair(raw: unknown): [string, number] {
  if (!Array.isArray(raw) || typeof raw[0] !== 'string') throw new Error('Redis trả kết quả không đúng dạng (email OTP)');
  return [raw[0], Number(raw[1]) || 0];
}

/** Chạy trên kết nối Redis sẵn có của BullMQ (không mở kết nối mới), mỗi lệnh có hạn chờ như mọi lệnh Redis trên đường request. */
export class RedisEmailOtpStore implements EmailOtpStore {
  constructor(
    private readonly queue: Pick<Queue, 'client'>,
    private readonly limits: OtpStoreLimits = EMAIL_OTP_STORE_LIMITS,
  ) {}

  private run(label: string, script: string, keyList: string[], args: (string | number)[]): Promise<unknown> {
    return withQueueTimeout(
      this.queue.client.then((c) => (c as unknown as RedisEval).eval(script, keyList.length, ...keyList, ...args)),
      `email-otp:${label}`,
      REDIS_TIMEOUT_MS,
    );
  }

  async start(input: EmailOtpStartInput): Promise<EmailOtpStartResult> {
    const [kind, ms] = pair(
      await this.run('start', START_LUA, keys(input), [
        input.codeHash,
        EMAIL_OTP_TTL_MS,
        EMAIL_OTP_RESEND_COOLDOWN_MS,
        EMAIL_OTP_HOUR_MS,
        EMAIL_OTP_DAY_MS,
        this.limits.hourlyPerId,
        this.limits.hourlyPerIp,
        this.limits.dailyTotal,
        this.limits.dailyPerIp,
        EMAIL_OTP_WRONG_PER_HOUR,
        EMAIL_OTP_COOLDOWN_MID_AFTER,
        EMAIL_OTP_COOLDOWN_MID_MS,
        EMAIL_OTP_COOLDOWN_LONG_AFTER,
        EMAIL_OTP_COOLDOWN_LONG_MS,
      ]),
    );
    if (kind === 'ok') return { ok: true, cooldownMs: ms };
    if (kind === 'cooldown' || kind === 'email_hourly' || kind === 'ip_hourly' || kind === 'ip_daily' || kind === 'daily_cap') return { ok: false, reason: kind, retryAfterMs: ms };
    throw new Error(`Redis trả kết quả lạ (email OTP start): ${kind}`);
  }

  async cancel(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void> {
    await this.run('cancel', CANCEL_LUA, keys(input), []);
  }

  async cancelCodeAndNumber(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void> {
    await this.run('cancelCodeAndNumber', CANCEL_CODE_AND_NUMBER_LUA, keys(input), []);
  }

  async cancelCodeOnly(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void> {
    await this.run('cancelCodeOnly', CANCEL_CODE_ONLY_LUA, keys(input), []);
  }

  async verify(id: string, codeHash: string, binding: string, legacyCodeHash = ''): Promise<EmailOtpVerifyResult> {
    const [kind, n] = pair(
      await this.run('verify', VERIFY_LUA, [codeKey(id, binding), mailboxWrongKey(id), browserWrongKey(id, binding)], [
        codeHash,
        EMAIL_OTP_MAX_WRONG,
        EMAIL_OTP_HOUR_MS,
        binding,
        EMAIL_OTP_MAILBOX_WRONG_PER_HOUR,
        legacyCodeHash,
      ]),
    );
    if (kind === 'ok' || kind === 'locked' || kind === 'missing' || kind === 'unbound') return { kind };
    if (kind === 'wrong') return { kind, attemptsLeft: n };
    throw new Error(`Redis trả kết quả lạ (email OTP verify): ${kind}`);
  }
}

/**
 * Cùng luật với RedisEmailOtpStore nhưng trong bộ nhớ một tiến trình, đồng hồ tiêm được; chỉ dùng trong test (production luôn dùng Redis).
 * JS đơn luồng nên mỗi hàm chạy trọn không xen kẽ, giữ được tính nguyên tử như Lua.
 */
export class MemoryEmailOtpStore implements EmailOtpStore {
  private readonly values = new Map<string, { v: string; n: number; until: number }>();

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly limits: OtpStoreLimits = EMAIL_OTP_STORE_LIMITS,
  ) {}

  private live(key: string) {
    const e = this.values.get(key);
    if (e && e.until <= this.now()) {
      this.values.delete(key);
      return undefined;
    }
    return e;
  }

  private ttl(key: string): number {
    const e = this.live(key);
    return e ? e.until - this.now() : 0;
  }

  private count(key: string): number {
    return this.live(key)?.n ?? 0;
  }

  private bump(key: string, ttlMs: number) {
    const e = this.live(key);
    if (e) e.n += 1;
    else this.values.set(key, { v: '', n: 1, until: this.now() + ttlMs });
  }

  async start(input: EmailOtpStartInput): Promise<EmailOtpStartResult> {
    const [c, cd, he, hi, d, di, wb, cdm] = keys(input) as [string, string, string, string, string, string, string, string];
    const wait = this.ttl(cd);
    if (wait > 0) return { ok: false, reason: 'cooldown', retryAfterMs: wait };
    const waitMailbox = this.ttl(cdm);
    if (waitMailbox > 0) return { ok: false, reason: 'cooldown', retryAfterMs: waitMailbox };
    if (this.count(wb) >= EMAIL_OTP_WRONG_PER_HOUR) return { ok: false, reason: 'email_hourly', retryAfterMs: this.ttl(wb) };
    if (this.count(he) >= this.limits.hourlyPerId) return { ok: false, reason: 'email_hourly', retryAfterMs: this.ttl(he) };
    if (this.count(hi) >= this.limits.hourlyPerIp) return { ok: false, reason: 'ip_hourly', retryAfterMs: this.ttl(hi) };
    if (this.count(di) >= this.limits.dailyPerIp) return { ok: false, reason: 'ip_daily', retryAfterMs: this.ttl(di) };
    if (this.count(d) >= this.limits.dailyTotal) return { ok: false, reason: 'daily_cap', retryAfterMs: this.ttl(d) };
    this.bump(he, EMAIL_OTP_HOUR_MS);
    this.bump(hi, EMAIL_OTP_HOUR_MS);
    this.bump(d, EMAIL_OTP_DAY_MS);
    this.bump(di, EMAIL_OTP_DAY_MS);
    this.values.set(c, { v: input.codeHash, n: 0, until: this.now() + EMAIL_OTP_TTL_MS });
    const cooldownMs = recipientCooldownMs(this.count(he));
    this.values.set(cd, { v: '1', n: 0, until: this.now() + cooldownMs });
    if (this.count(he) > EMAIL_OTP_COOLDOWN_MID_AFTER) this.values.set(cdm, { v: '1', n: 0, until: this.now() + cooldownMs });
    return { ok: true, cooldownMs };
  }

  async cancelCodeAndNumber(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void> {
    const [c, cd, he, , , , , cdm] = keys(input) as [string, string, string, string, string, string, string, string];
    this.values.delete(c);
    this.values.delete(cd);
    this.values.delete(cdm);
    const e = this.live(he);
    if (e && e.n > 0) e.n -= 1;
  }

  async cancelCodeOnly(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void> {
    this.values.delete(codeKey(input.id, input.binding));
  }

  async cancel(input: Omit<EmailOtpStartInput, 'codeHash'>): Promise<void> {
    const [c, cd, he, hi, d, di, , cdm] = keys(input) as [string, string, string, string, string, string, string, string];
    this.values.delete(c);
    this.values.delete(cd);
    this.values.delete(cdm);
    for (const k of [he, hi, d, di]) {
      const e = this.live(k);
      if (e && e.n > 0) e.n -= 1;
    }
  }

  async verify(id: string, codeHash: string, binding: string, legacyCodeHash = ''): Promise<EmailOtpVerifyResult> {
    if (binding === '') return { kind: 'unbound' };
    const key = codeKey(id, binding);
    const e = this.live(key);
    if (!e) return { kind: 'missing' };
    if (e.v === codeHash || (legacyCodeHash !== '' && e.v === legacyCodeHash)) {
      this.values.delete(key);
      return { kind: 'ok' };
    }
    this.bump(mailboxWrongKey(id), EMAIL_OTP_HOUR_MS);
    this.bump(browserWrongKey(id, binding), EMAIL_OTP_HOUR_MS);
    const w = this.count(mailboxWrongKey(id));
    e.n += 1;
    if (e.n >= EMAIL_OTP_MAX_WRONG || w > EMAIL_OTP_MAILBOX_WRONG_PER_HOUR) {
      this.values.delete(key);
      return { kind: 'locked' };
    }
    return { kind: 'wrong', attemptsLeft: Math.min(EMAIL_OTP_MAX_WRONG - e.n, EMAIL_OTP_MAILBOX_WRONG_PER_HOUR - w + 1) };
  }
}
