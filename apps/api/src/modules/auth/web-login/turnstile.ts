import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation';
import { defaultWebLoginFetch, postJson, WEB_LOGIN_FETCH, type WebLoginFetch } from './web-login-fetch';

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** Tên hành động web gắn vào ô kiểm tra; máy chủ chỉ nhận token của đúng hành động này (token của ô khác cùng khoá thì từ chối). */
export const TURNSTILE_ACTION = 'email_otp';
/** R61 E3: hành động của ô kiểm tra trên bước gửi ảnh đơn sàn khi khách chưa đăng nhập (web /quet-ma). */
export const TURNSTILE_ACTION_PHOTO_CLAIM = 'photo_claim';
export const TURNSTILE_TIMEOUT_MS = 5_000;
/** Token Turnstile thật dài ~2.000 ký tự; quá trần là rác, không gửi sang Cloudflare. */
export const TURNSTILE_TOKEN_MAX = 2048;

const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
/** Lỗi do chính khoá bí mật của mình (sai/thiếu): không phải lỗi của khách, không được chặn đăng nhập. */
const OWN_CONFIG_ERRORS = new Set(['missing-input-secret', 'invalid-input-secret']);

type EnvLike = Record<string, unknown>;
const read = (env: EnvLike, k: string) => (typeof env[k] === 'string' ? (env[k] as string).trim() : '');

export type TurnstileConfig = { state: 'off' } | { state: 'incomplete'; missing: string[] } | { state: 'on'; siteKey: string; secretKey: string };

/** Bật chỉ khi TURNSTILE_ENABLED=true VÀ có đủ TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY. Bật mà thiếu khoá = `incomplete` (coi như tắt). */
export function resolveTurnstileConfig(env: EnvLike = process.env): TurnstileConfig {
  if (!TRUE_VALUES.has(read(env, 'TURNSTILE_ENABLED').toLowerCase())) return { state: 'off' };
  const siteKey = read(env, 'TURNSTILE_SITE_KEY');
  const secretKey = read(env, 'TURNSTILE_SECRET_KEY');
  const missing = [...(siteKey ? [] : ['TURNSTILE_SITE_KEY']), ...(secretKey ? [] : ['TURNSTILE_SECRET_KEY'])];
  if (missing.length > 0) return { state: 'incomplete', missing };
  return { state: 'on', siteKey, secretKey };
}

/** Khoá công khai để web vẽ ô kiểm tra; null khi máy chủ không bắt kiểm tra (web không tải script Cloudflare). */
export function turnstileSiteKey(env: EnvLike = process.env): string | null {
  const cfg = resolveTurnstileConfig(env);
  return cfg.state === 'on' ? cfg.siteKey : null;
}

export type TurnstileOutcome =
  | { kind: 'off' }
  | { kind: 'ok' }
  | { kind: 'missing' }
  | { kind: 'rejected'; codes: string[] }
  /** Cloudflare không trả lời được hoặc khoá bí mật của mình sai: cho qua (trần theo IP/hộp thư/ngày vẫn giữ), ghi lỗi vận hành. */
  | { kind: 'unreachable'; detail: string };

/**
 * Kiểm token Cloudflare Turnstile ở máy chủ trước khi gửi mã đăng nhập qua email (chỉ web; Mini App đăng nhập bằng Zalo, không gọi đường
 * này). Token dùng một lần: Cloudflare trả `timeout-or-duplicate` khi dùng lại hay quá 5 phút.
 */
@Injectable()
export class TurnstileVerifier {
  private readonly logger = new Logger(TurnstileVerifier.name);
  private readonly fetchImpl: WebLoginFetch;
  private reportedIncomplete = false;

  constructor(
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(WEB_LOGIN_FETCH) fetchImpl?: WebLoginFetch,
  ) {
    this.fetchImpl = fetchImpl ?? defaultWebLoginFetch;
  }

  private cfg(): TurnstileConfig {
    return resolveTurnstileConfig({
      TURNSTILE_ENABLED: this.config.get('TURNSTILE_ENABLED', { infer: true }),
      TURNSTILE_SITE_KEY: this.config.get('TURNSTILE_SITE_KEY', { infer: true }),
      TURNSTILE_SECRET_KEY: this.config.get('TURNSTILE_SECRET_KEY', { infer: true }),
    });
  }

  async verify(token: unknown, remoteIp?: string, action: string = TURNSTILE_ACTION): Promise<TurnstileOutcome> {
    const cfg = this.cfg();
    if (cfg.state !== 'on') {
      if (cfg.state === 'incomplete' && !this.reportedIncomplete) {
        this.reportedIncomplete = true;
        this.logger.warn(`TURNSTILE_ENABLED bật nhưng thiếu ${cfg.missing.join(', ')}: chưa kiểm tra chống spam khi gửi mã email`);
      }
      return { kind: 'off' };
    }
    if (typeof token !== 'string' || token.trim() === '' || token.length > TURNSTILE_TOKEN_MAX) return { kind: 'missing' };

    let res: { ok: boolean; status: number; text: string };
    try {
      res = await postJson(
        this.fetchImpl,
        TURNSTILE_VERIFY_URL,
        {},
        { secret: cfg.secretKey, response: token, ...(remoteIp && remoteIp !== 'unknown' ? { remoteip: remoteIp } : {}) },
        TURNSTILE_TIMEOUT_MS,
      );
    } catch (err) {
      return { kind: 'unreachable', detail: err instanceof Error ? err.message : String(err) };
    }
    if (res.status >= 500) return { kind: 'unreachable', detail: `HTTP ${res.status}` };

    let body: { success?: unknown; 'error-codes'?: unknown; action?: unknown };
    try {
      body = JSON.parse(res.text) as typeof body;
    } catch {
      return { kind: 'unreachable', detail: `HTTP ${res.status}, thân không phải JSON` };
    }
    const codes = Array.isArray(body['error-codes']) ? body['error-codes'].filter((c): c is string => typeof c === 'string') : [];
    if (codes.some((c) => OWN_CONFIG_ERRORS.has(c))) return { kind: 'unreachable', detail: `khoá bí mật bị Cloudflare từ chối (${codes.join(', ')})` };
    if (body.success !== true) return { kind: 'rejected', codes };
    if (typeof body.action === 'string' && body.action !== action) return { kind: 'rejected', codes: ['action-mismatch'] };
    return { kind: 'ok' };
  }
}
