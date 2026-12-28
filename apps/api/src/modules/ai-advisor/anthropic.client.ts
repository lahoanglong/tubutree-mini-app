import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const DEFAULT_TIMEOUT_MS = 50_000;
export const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Model đời 5 (Sonnet, Opus, Haiku 5.x, Fable, Mythos) nhận `output_config.effort`; Haiku 4.5 và đời cũ trả 400 nếu gửi. */
export function acceptsEffort(model: string): boolean {
  return /^claude-(sonnet|opus|haiku|fable|mythos)-5(-|$)/.test(model);
}

/**
 * Model nhận `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`): khi bộ lọc an toàn từ chối một câu vô hại, API tự chạy lại trên model dự phòng
 * trong cùng lượt gọi thay vì trả `refusal`. Haiku không có dự phòng phía máy chủ.
 */
export function acceptsRefusalFallback(model: string): boolean {
  return /^claude-(sonnet-5-5|opus-5-5|opus-5|fable-5(-\d+)?)$/.test(model);
}

export interface AnthropicTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** Ảnh gửi cho model đọc (Messages API nhận base64 kèm loại ảnh, không nhận data URL). */
export interface AnthropicImageInput {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
}

type AnthropicContentBlock = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: AnthropicImageInput['mediaType']; data: string } };

/** Lượt gửi đi: chữ thuần (mọi chỗ gọi cũ) hoặc danh sách khối khi có ảnh. `AnthropicTurn[]` vẫn gán được. */
export interface AnthropicRequestTurn {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

export interface AnthropicRequest {
  key: string;
  model: string;
  /** Rỗng thì bỏ hẳn trường `system` (API không nhận khối system rỗng). */
  system: string;
  messages: AnthropicRequestTurn[];
  maxTokens: number;
  timeoutMs: number;
  /** `output_config.effort: low` chỉ model đời mới nhận (Sonnet 5.5); Haiku 4.5 trả 400, nên chỉ bật khi người gọi chắc chắn (`acceptsEffort`). */
  lowEffort?: boolean;
  /**
   * Ép câu trả lời theo JSON Schema (`output_config.format`, structured outputs): chữ trả về luôn là JSON đúng dạng, người gọi vẫn kiểm giá trị.
   * Schema phải có `additionalProperties: false` và `required` ở mọi object.
   */
  jsonSchema?: Record<string, unknown>;
}

export interface AnthropicReply {
  text: string;
  /** `undefined` khi phản hồi không ghi (mock cũ, proxy). */
  stopReason: string | undefined;
  /** Token bị tính tiền của lượt gọi; `undefined` khi phản hồi không ghi. */
  usage: AnthropicUsage | undefined;
}

export interface AnthropicUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Lỗi gọi Anthropic chỉ mang mã HTTP và loại lỗi (không mang `error.message` của Anthropic, có thể lặp lại khoá hay lời khách); `kind` để người gọi chọn câu xin lỗi. */
export class AnthropicCallError extends Error {
  constructor(
    message: string,
    readonly kind: 'timeout' | 'busy' | 'error',
  ) {
    super(message);
  }
}

/** Model dừng vì chạm `max_tokens`: câu trả lời (thường là JSON) bị cụt giữa chừng, không dùng được. Tách khỏi lỗi chung để người gọi nói rõ "nhãn quá dài" thay vì "thử lại sau". */
export class AnthropicTruncatedError extends Error {
  constructor() {
    super('Claude dừng sớm: max_tokens');
  }
}

/**
 * Một lượt gọi Messages API, dùng chung cho Story Studio (`AnthropicClient`) và AI tư vấn khách (`LlmClient`, provider `claude`).
 * Khoá chỉ đi vào header; không bao giờ vào thông điệp lỗi hay log. 429 và 529 (quá tải) là `busy`, hết hạn là `timeout`.
 * Model có dự phòng phía máy chủ (`acceptsRefusalFallback`) luôn được gửi kèm `fallbacks: "default"`; câu trả lời có thêm khối `fallback` thì chỉ khối `text` được đọc.
 */
export async function postAnthropicMessage(req: AnthropicRequest): Promise<AnthropicReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  const fallback = acceptsRefusalFallback(req.model);
  try {
    const res = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': req.key,
        'anthropic-version': ANTHROPIC_VERSION,
        ...(fallback ? { 'anthropic-beta': REFUSAL_FALLBACK_BETA } : {}),
      },
      body: JSON.stringify({
        model: req.model,
        max_tokens: req.maxTokens,
        ...outputConfig(req),
        ...(fallback ? { fallbacks: 'default' } : {}),
        ...(req.system ? { system: req.system } : {}),
        messages: req.messages,
      }),
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => ({}))) as {
      content?: { type?: string; text?: string }[];
      stop_reason?: unknown;
      usage?: RawUsage & { iterations?: RawUsage[] };
      error?: { type?: unknown };
    };
    if (!res.ok) {
      const type = typeof body.error?.type === 'string' ? body.error.type.slice(0, 60) : 'unknown';
      throw new AnthropicCallError(`Claude ${res.status} ${type}`, res.status === 429 || res.status === 529 ? 'busy' : 'error');
    }
    const text = (body.content ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
      .trim();
    if (!text) throw new AnthropicCallError('Claude trả về rỗng.', 'error');
    return { text, stopReason: typeof body.stop_reason === 'string' ? body.stop_reason : body.stop_reason === undefined ? undefined : 'unknown', usage: billedUsage(body.usage) };
  } catch (e) {
    if (e instanceof AnthropicCallError) throw e;
    const name = (e as Error).name;
    if (name === 'AbortError') throw new AnthropicCallError('Claude quá thời gian chờ.', 'timeout');
    throw new AnthropicCallError(`Claude không kết nối được: ${name}`, 'error');
  } finally {
    clearTimeout(timer);
  }
}

type RawUsage = { input_tokens?: unknown; output_tokens?: unknown };

/** Khi model dự phòng chạy thêm, `iterations` liệt kê từng lượt đều bị tính tiền, còn số ở ngoài có thể chỉ là lượt cuối: lấy số lớn hơn. */
function billedUsage(raw: (RawUsage & { iterations?: RawUsage[] }) | undefined): AnthropicUsage | undefined {
  if (typeof raw?.input_tokens !== 'number' || typeof raw.output_tokens !== 'number') return undefined;
  const all = Array.isArray(raw.iterations) ? raw.iterations : [];
  const sum = (key: keyof RawUsage): number => all.reduce((t, i) => t + (typeof i[key] === 'number' ? i[key] : 0), 0);
  return { inputTokens: Math.max(raw.input_tokens, sum('input_tokens')), outputTokens: Math.max(raw.output_tokens, sum('output_tokens')) };
}

function outputConfig(req: Pick<AnthropicRequest, 'lowEffort' | 'jsonSchema'>): { output_config?: Record<string, unknown> } {
  const config: Record<string, unknown> = {
    ...(req.lowEffort ? { effort: 'low' } : {}),
    ...(req.jsonSchema ? { format: { type: 'json_schema', schema: req.jsonSchema } } : {}),
  };
  return Object.keys(config).length > 0 ? { output_config: config } : {};
}

/**
 * Gọi trực tiếp Claude cho Story Studio của admin (bước đầu, trước deepseek/gemini; gateway chỉ đứng trước khi AI_ADVISOR_PROVIDER=antigravity). AI tư vấn khách có đường riêng qua `LlmClient` (provider `claude`, model riêng AI_ADVISOR_CLAUDE_MODEL).
 * Khoá chỉ nằm ở đây và ở `LlmClient`: không bao giờ ghi vào log, vào thông điệp lỗi, hay trả ra client; lỗi chỉ mang mã HTTP và loại lỗi của Anthropic.
 */
@Injectable()
export class AnthropicClient {
  private readonly logger = new Logger(AnthropicClient.name);
  private readonly key: string;
  private readonly model: string;

  constructor(config: ConfigService<Env, true>) {
    this.key = (config.get('ANTHROPIC_API_KEY', { infer: true }) ?? '').trim();
    this.model = (config.get('CLAUDE_API_MODEL', { infer: true }) ?? '').trim() || DEFAULT_MODEL;
  }

  isConfigured(): boolean {
    return this.key.length > 0;
  }

  /** Tên model đang dùng, để nơi gọi tính chi phí. */
  modelId(): string {
    return this.model;
  }

  /**
   * Sonnet 5.5 từ chối (400) mọi `temperature`, `top_p`, `top_k` khác mặc định nên không gửi các tham số đó. Suy nghĩ thích ứng
   * mặc định bật và tính vào `max_tokens`; `effort: low` giữ phần suy nghĩ ngắn cho việc soạn JSON ngắn này (chỉ gửi khi model nhận, xem `acceptsEffort`).
   * `jsonSchema` bật structured outputs, cũng chỉ với model đời mới; model cũ vẫn được dặn JSON trong prompt và người gọi tự kiểm.
   */
  async complete(system: string, user: string, maxTokens: number, timeoutMs: number = DEFAULT_TIMEOUT_MS, opts: { jsonSchema?: Record<string, unknown>; onUsage?: (u: AnthropicUsage) => void } = {}): Promise<string> {
    if (!this.isConfigured()) throw new Error('Claude chưa cấu hình khoá.');
    const modern = acceptsEffort(this.model);
    try {
      const { text, stopReason, usage } = await postAnthropicMessage({
        key: this.key,
        model: this.model,
        system,
        messages: [{ role: 'user', content: user }],
        maxTokens,
        timeoutMs,
        lowEffort: modern,
        ...(opts.jsonSchema && modern ? { jsonSchema: opts.jsonSchema } : {}),
      });
      // Báo trước khi xét `stopReason`: câu trả lời bị bỏ vẫn mất tiền.
      if (usage) opts.onUsage?.(usage);
      // max_tokens: JSON cụt giữa chừng; refusal: model từ chối. Cả hai đều không phải bản nháp dùng được.
      if (stopReason !== undefined && stopReason !== 'end_turn') throw new Error(`Claude dừng sớm: ${stopReason.slice(0, 30)}`);
      return text;
    } catch (e) {
      const err = e as Error;
      if (err.message.startsWith('Claude không kết nối được')) this.logger.warn(err.message);
      throw err;
    }
  }

  /**
   * Như `complete` nhưng lượt user mang thêm một ảnh (ảnh đứng trước chữ, đúng khuyến nghị của Messages API). Dùng để đọc chữ trên bao bì:
   * model mặc định (Sonnet 5.5) đọc được ảnh; model đặt qua CLAUDE_API_MODEL phải hỗ trợ ảnh. Ảnh KHÔNG bao giờ vào log hay thông điệp lỗi.
   */
  async completeWithImage(system: string, user: string, image: AnthropicImageInput, maxTokens: number, timeoutMs: number = DEFAULT_TIMEOUT_MS): Promise<string> {
    if (!this.isConfigured()) throw new Error('Claude chưa cấu hình khoá.');
    try {
      const { text, stopReason } = await postAnthropicMessage({
        key: this.key,
        model: this.model,
        system,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } },
              { type: 'text', text: user },
            ],
          },
        ],
        maxTokens,
        timeoutMs,
        lowEffort: acceptsEffort(this.model),
      });
      if (stopReason === 'max_tokens') throw new AnthropicTruncatedError();
      if (stopReason !== undefined && stopReason !== 'end_turn') throw new Error(`Claude dừng sớm: ${stopReason.slice(0, 30)}`);
      return text;
    } catch (e) {
      const err = e as Error;
      if (err.message.startsWith('Claude không kết nối được')) this.logger.warn(err.message);
      throw err;
    }
  }
}
