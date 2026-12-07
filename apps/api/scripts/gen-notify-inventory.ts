/** Sinh docs/notify/inventory.md từ seed + bảng nhóm/giao/biến/thẻ. Chạy: cd apps/api && npx tsx scripts/gen-notify-inventory.ts */
import fs from 'node:fs';
import path from 'node:path';
import { notificationCategory } from '../src/modules/notifications/notification-categories';
import { NOTIFICATION_DELIVERY } from '../src/modules/notifications/notification-delivery';
import { TEMPLATE_VARIABLES } from '../src/modules/notifications/notification-variables';
import { CARD_TEMPLATE_CODES } from '../src/modules/notifications/notification-card';

const seed = fs.readFileSync(path.join(__dirname, '../prisma/seed.ts'), 'utf8');
const rows: { code: string; channel: string; body: string }[] = [];
const re = /\{ id: '[^']*', code: '([A-Z0-9_]+)', channel: '([A-Z]+)', bodyTemplate: '((?:[^'\\]|\\.)*)'/g;
let m: RegExpExecArray | null;
while ((m = re.exec(seed))) rows.push({ code: m[1], channel: m[2], body: m[3].replace(/\\'/g, "'") });
rows.sort((a, b) => a.code.localeCompare(b.code));
// Mẫu có thẻ nhưng chưa có nơi nào gửi (kiểm tay bằng grep templateCode trong src/); sửa tay khi có nơi gửi.
const NO_SENDER = new Set(['RETURN_APPROVED_POINTS', 'RETURN_APPROVED_WALLET_POINTS', 'XU_CONVERTED']);
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const lines = rows.map((r) => {
  const d = NOTIFICATION_DELIVERY[r.code];
  const vars = (TEMPLATE_VARIABLES[r.code] ?? []).join(', ') || '-';
  return '| `' + r.code + '` | ' + r.channel + ' | ' + notificationCategory(r.code) + ' | ' + (d ? (d.kind === 'PROACTIVE' ? 'PROACTIVE/' + d.group : 'TRANSACTIONAL') : '(chưa khai)') + ' | ' + cell(vars) + ' | ' + (CARD_TEMPLATE_CODES.includes(r.code) ? (NO_SENDER.has(r.code) ? 'có (chưa có nơi gửi)' : 'có') : '-') + ' |';
});
const out = [
  '# Kiểm kê tin thông báo (mẫu trong seed)',
  '',
  'Sinh từ `apps/api/prisma/seed.ts` + `notification-categories.ts` + `notification-delivery.ts` + `notification-variables.ts` + `notification-card.ts` (TB-53). Chỉ liệt kê mẫu có trong seed; mẫu tạo ở admin hoặc migration có thể có thêm.',
  '',
  'Cột: **Kênh** = kênh mặc định của mẫu (INAPP luôn được lưu; ZNS khi mẫu gắn mã Zalo). **Nhóm** = công tắc của khách (PROMO / GARDEN / TRANSACTIONAL, notification-categories). **Loại gửi** = có bị trần tin chủ động không. **Thẻ** = có `payload.card` khi bật `notify.cards_enabled`.',
  '',
  '| Mã mẫu | Kênh | Nhóm | Loại gửi | Biến | Thẻ |',
  '|---|---|---|---|---|---|',
  ...lines,
  '',
  'Tổng: ' + rows.length + ' mẫu; ' + rows.filter((r) => CARD_TEMPLATE_CODES.includes(r.code)).length + ' có thẻ.',
  '',
].join('\n');
fs.writeFileSync(path.join(__dirname, '../../../docs/notify/inventory.md'), out);
console.log(rows.length, 'templates');
