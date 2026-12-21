const ON = /^(1|true|on|yes)$/i;

/**
 * Webhook chưa cấu hình bí mật có được nhận yêu cầu không xác thực hay không.
 *
 * Không dùng "khác production là cho qua": `NODE_ENV` mặc định là `development` (config/env.validation.ts), nên một máy chủ thật
 * quên đặt biến này sẽ nhận mọi yêu cầu giả. Chỉ bộ test (`NODE_ENV=test`) tự cho qua; máy dev muốn thử webhook không khoá phải
 * đặt rõ `ALLOW_UNSIGNED_WEBHOOKS=1`, và production không bao giờ mở dù có biến đó.
 */
export function unsignedWebhookAllowed(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV === 'test') return true;
  return env.NODE_ENV === 'development' && ON.test((env.ALLOW_UNSIGNED_WEBHOOKS ?? '').trim());
}

/** Câu 401 khi thiếu bí mật: production giữ câu cũ (bộ đếm và cảnh báo vận hành đang khớp theo nó). */
export function missingWebhookSecretMessage(productionMessage: string, env: Record<string, string | undefined> = process.env): string {
  return env.NODE_ENV === 'production' ? productionMessage : 'Webhook chưa cấu hình bí mật (máy dev: đặt ALLOW_UNSIGNED_WEBHOOKS=1 để thử không khoá).';
}
