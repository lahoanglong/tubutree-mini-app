import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

/** Mã 6 số, sống 10 phút, sai 5 lần thì huỷ; gửi lại sau ít nhất 60 giây (xem recipientCooldownMs). */
export const EMAIL_OTP_LENGTH = 6;
export const EMAIL_OTP_TTL_MS = 10 * 60_000;
export const EMAIL_OTP_RESEND_COOLDOWN_MS = 60_000;
export const EMAIL_OTP_MAX_WRONG = 5;

/**
 * Độ dài chờ gửi lại, dài dần theo số thư đã gửi tới hộp thư đó trong giờ (đếm chung mọi trình duyệt): thư 1–2 chờ 60 giây, thư 3–4 chờ 3 phút,
 * từ thư 5 chờ 10 phút. Mã và thời gian chờ nằm ở ô riêng của (hộp thư, trình duyệt) nên người xin mã hộ email của khách không khoá được nút
 * "Gửi lại mã" của khách. Từ thư thứ 3 trong giờ còn có một khoá giãn cách chung mọi trình duyệt của hộp thư (`cdm` ở kho mã), cùng độ dài,
 * để đổi cookie liên tục cũng không dội được thư vào hộp thư người khác. Trần giờ chung (EMAIL_OTP_HOURLY_PER_EMAIL) rơi vào thư thứ 10, khoảng
 * phút 56–58, nên khách chờ nhiều nhất 10 phút chứ không bị khoá gần một giờ. Thư mới nhất vẫn tới hộp thư của khách và dùng được.
 */
export const EMAIL_OTP_COOLDOWN_MID_AFTER = 2;
export const EMAIL_OTP_COOLDOWN_MID_MS = 3 * 60_000;
export const EMAIL_OTP_COOLDOWN_LONG_AFTER = 4;
export const EMAIL_OTP_COOLDOWN_LONG_MS = 10 * 60_000;
export function recipientCooldownMs(sentInHour: number): number {
  if (sentInHour > EMAIL_OTP_COOLDOWN_LONG_AFTER) return EMAIL_OTP_COOLDOWN_LONG_MS;
  if (sentInHour > EMAIL_OTP_COOLDOWN_MID_AFTER) return EMAIL_OTP_COOLDOWN_MID_MS;
  return EMAIL_OTP_RESEND_COOLDOWN_MS;
}
/**
 * Số lần đoán sai mỗi hộp thư trên MỘT trình duyệt trong một giờ, cộng dồn qua mọi mã: đủ thì trình duyệt đó không xin được mã mới tới hết giờ
 * (xin mã mới không xoá được lượt sai). Đếm theo trình duyệt (cookie gắn mã, W80-01) để kẻ biết email người khác tự xin mã rồi cố nhập sai
 * chỉ khoá chính trình duyệt của kẻ đó, không khoá chủ hộp thư.
 */
export const EMAIL_OTP_WRONG_PER_HOUR = 10;
/**
 * Trần chung chống dò mã: tổng lần sai của một hộp thư trong giờ, mọi trình duyệt. Quá trần thì mỗi lần sai huỷ luôn mã đang chờ, nên kẻ đổi
 * cookie liên tục chỉ được thêm 1 lần đoán cho mỗi mã mới (mã mới vẫn bị trần thư giờ chung của hộp thư và, từ thư thứ 3, khoá giãn cách chung). Trần này không chặn
 * xin mã: chủ hộp thư gõ đúng mã trong thư vẫn vào.
 */
export const EMAIL_OTP_MAILBOX_WRONG_PER_HOUR = 10;

/**
 * Cookie gắn mã với trình duyệt đã xin mã (W80-01): máy chủ tự cấp ở lần xin mã đầu (32 byte ngẫu nhiên, HttpOnly, chỉ gửi kèm /api/auth),
 * kho mã chỉ giữ băm của nó. Lần nhập mã không kèm đúng cookie của lần xin mã thì bị từ chối mà không so mã, không trừ lượt.
 */
export const EMAIL_OTP_BINDING_COOKIE = 'tubu_eotp';
export const EMAIL_OTP_BINDING_TTL_MS = 24 * 60 * 60_000;
const BINDING_RE = /^[A-Za-z0-9_-]{43}$/;

export function newEmailOtpBinding(): string {
  return randomBytes(32).toString('base64url');
}

export function isEmailOtpBinding(v: unknown): v is string {
  return typeof v === 'string' && BINDING_RE.test(v);
}

/** Băm cookie trình duyệt trước khi cất hay ghép vào khoá Redis: Redis lộ cũng không lấy được cookie để giả trình duyệt của khách. */
export function emailOtpBindingHash(binding: string): string {
  return createHash('sha256').update(`email-otp-binding:v1:${binding}`).digest('hex');
}

/**
 * Trần gửi thư trong Redis (bền qua khởi động lại, chung mọi replica). Theo email là trần chặt; theo IP nới rộng hơn vì nhiều máy
 * chung wifi/CGNAT của nhà mạng (cùng quy ước AUTH_IDENTITY_LIMIT/AUTH_IP_LIMIT). Trần ngày bảo vệ tài khoản Gmail gửi thư: Gmail
 * thường chặn quá ~500 thư/ngày, và báo động vận hành cũng đi qua tài khoản đó.
 */
export const EMAIL_OTP_HOUR_MS = 60 * 60_000;
export const EMAIL_OTP_HOURLY_PER_EMAIL = 10;
export const EMAIL_OTP_HOURLY_PER_IP = 30;
export const EMAIL_OTP_DAY_MS = 24 * 60 * 60_000;
/** Trần mỗi IP trong ngày: một nguồn không tự tiêu hết trần chung của cả ngày. */
export const EMAIL_OTP_DAILY_PER_IP = 60;
export const EMAIL_OTP_DAILY_TOTAL = 400;

const EMAIL_MAX = 254;
// Đủ chặt để chặn chuỗi rác và ký tự xuống dòng (chèn header thư), đủ rộng cho địa chỉ thật: local@domain.tld.
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/;

/** Email khách gõ → dạng chuẩn để gửi thư và so khớp (cắt khoảng trắng, chữ thường); null khi không phải email. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (v.length === 0 || v.length > EMAIL_MAX || !EMAIL_RE.test(v)) return null;
  const local = v.slice(0, v.indexOf('@'));
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  return v;
}

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/**
 * Danh tính hộp thư theo luật CŨ (trước W118b): bỏ phần `+nhãn` ở MỌI tên miền, Gmail bỏ thêm dấu chấm. Chỉ còn dùng để tìm tài khoản đã tạo từ trước
 * (`legacyEmailLoginZaloId`): `+nhãn` chỉ là bí danh ở những nhà cung cấp có hỗ trợ, ở nơi khác (hộp thư công ty, catch-all) `a+x@` và `a@` là hai hộp
 * thư khác nhau mà luật cũ gộp thành một, nên người nhận thư ở `a+x@` đăng nhập vào tài khoản của `a@`.
 */
export function legacyCanonicalEmail(email: string): string {
  const at = email.lastIndexOf('@');
  const domain = email.slice(at + 1);
  const local = email.slice(0, at);
  const base = local.split('+')[0] || local;
  if (GMAIL_DOMAINS.has(domain)) return `${base.replace(/\./g, '')}@gmail.com`;
  return `${base}@${domain}`;
}

/**
 * Danh tính đăng nhập của một hộp thư. Chỉ Gmail/Googlemail được bỏ `+nhãn` và dấu chấm (Google ghi rõ cả hai đều giao về cùng một hộp thư); mọi tên
 * miền khác giữ nguyên địa chỉ: Microsoft không xác nhận `+` cho Outlook/Hotmail/Live (tài liệu cho tài khoản cá nhân nói không dùng được để đăng nhập,
 * nguồn khác nói chỉ nhận thư), còn hộp thư công ty tuỳ máy chủ nên không đoán. Sai theo hướng này chỉ làm một người có thêm một tài khoản, không để
 * ai đăng nhập vào hộp thư của người khác. Dùng cho khoá trần gửi mã, ô chứa mã và băm mã: thư đi tới đúng địa chỉ khách gõ nên mã chỉ có giá trị cho
 * địa chỉ đó.
 */
export function canonicalEmail(email: string): string {
  const at = email.lastIndexOf('@');
  const domain = email.slice(at + 1);
  if (!GMAIL_DOMAINS.has(domain)) return email;
  const local = email.slice(0, at);
  const base = local.split('+')[0] || local;
  return `${base.replace(/\./g, '')}@gmail.com`;
}

/** Khoá băm của hộp thư: dùng cho khoá Redis và cột zaloId, để log/Redis/màn admin không chứa email thô. */
export function emailIdentityHash(email: string): string {
  return createHash('sha256').update(`email-login:${canonicalEmail(email)}`).digest('hex');
}

/** Băm theo luật cũ (xem `legacyCanonicalEmail`): đúng bằng `zaloId` của tài khoản đã tạo trước W118b. */
export function legacyEmailIdentityHash(email: string): string {
  return createHash('sha256').update(`email-login:${legacyCanonicalEmail(email)}`).digest('hex');
}

/**
 * zaloId của tài khoản đăng nhập bằng email (chưa từng có Zalo). Chưa có SĐT thì không là "user thật" (`isRealUser`, PO A3: không nhận
 * quyền lợi khuyến mãi) nhưng là tài khoản đã đăng nhập (`isSignedInUser`); cùng tiền tố với EMAIL_ZALO_PREFIX ở common/real-user.ts.
 * Cột zaloId là @unique nên hai lần xác minh đồng thời cùng email không tạo được hai tài khoản.
 */
export const EMAIL_LOGIN_ZALO_PREFIX = 'email_';

/** zaloId theo luật cũ (`legacyCanonicalEmail`): đúng bằng zaloId của mọi tài khoản email đã tạo trước W118b. */
export function legacyEmailLoginZaloId(email: string): string {
  return `${EMAIL_LOGIN_ZALO_PREFIX}${legacyEmailIdentityHash(email)}`;
}

/** zaloId tách riêng cho hộp thư mà luật cũ gộp nhầm (địa chỉ `+nhãn` ở tên miền không phải Gmail, hoặc hộp thư thật bị tài khoản bí danh chiếm chỗ). */
export function separateEmailLoginZaloId(email: string): string {
  return `${EMAIL_LOGIN_ZALO_PREFIX}${createHash('sha256').update(`email-login:v2:${canonicalEmail(email)}`).digest('hex')}`;
}

/** Luật mới và luật cũ cho cùng một danh tính (mọi địa chỉ thường và mọi địa chỉ Gmail): giữ đúng zaloId cũ, không ai đổi tài khoản. */
export const emailIdentityUnchanged = (email: string): boolean => legacyCanonicalEmail(email) === canonicalEmail(email);

/**
 * zaloId chính của một hộp thư: giữ nguyên zaloId cũ khi hai luật đồng ý, tách riêng khi luật cũ đã gộp nhầm `a+x@` vào `a@`.
 * Cách tìm tài khoản đã có (kể cả tài khoản cũ tạo bằng địa chỉ `+nhãn`) nằm ở AuthService.userForVerifiedEmail.
 */
export function emailLoginZaloId(email: string): string {
  return emailIdentityUnchanged(email) ? legacyEmailLoginZaloId(email) : separateEmailLoginZaloId(email);
}

/**
 * `ownerEmail` (cột user.email của tài khoản đang giữ zaloId cũ của `email`) là một địa chỉ `+nhãn` của cùng hộp thư gốc theo luật cũ nhưng là địa chỉ
 * khác theo luật mới: tài khoản đó do chủ địa chỉ bí danh tạo ra, người gõ `email` không phải chủ của nó.
 */
export function isForeignAliasOwner(ownerEmail: string | null | undefined, email: string): boolean {
  if (!ownerEmail) return false;
  const o = ownerEmail.trim().toLowerCase();
  return o !== email && legacyCanonicalEmail(o) === legacyCanonicalEmail(email) && canonicalEmail(o) !== canonicalEmail(email);
}

/** Mã 6 số ngẫu nhiên mật mã (randomInt dùng CSPRNG, không lệch phân phối). */
export function generateEmailOtp(): string {
  return randomInt(0, 10 ** EMAIL_OTP_LENGTH).toString().padStart(EMAIL_OTP_LENGTH, '0');
}

/**
 * Băm mã trước khi cất: HMAC-SHA256 khoá bằng bí mật máy chủ, gắn với hộp thư. SHA-256 trơn của 6 số dò ngược được ngay
 * (1 triệu khả năng) nếu Redis bị lộ; có khoá bí mật thì không.
 */
export function hashEmailOtp(secret: string, email: string, code: string): string {
  return createHmac('sha256', secret).update(`email-otp:v1:${emailIdentityHash(email)}:${code}`).digest('hex');
}

/** Che email khi ghi log: `ab***@gmail.com`. */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 0) return '***';
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}
