import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Không spam xin quyền (W128): mọi nơi gọi hộp xin quyền của Zalo (SĐT, vị trí, theo dõi OA, thông báo) phải nằm trong danh sách dưới đây, mỗi nơi là một
 * màn/nút khách tự bấm. Thêm nơi gọi mới ở app.tsx, Trang chủ hay lúc đăng nhập ngầm sẽ đỏ test này: hộp xin quyền lúc mở app lần đầu làm khách bỏ app.
 * Cách thêm hợp lệ: đặt sau một nút khách bấm, rồi thêm tệp vào danh sách kèm lý do.
 */
const SRC = join(__dirname);

const PROMPTS: Record<string, { allowed: string[]; why: string }> = {
  'requestZaloPhoneToken': { allowed: ['services/zmp-bridge.ts', 'store/auth.ts'], why: 'chỉ ensurePhoneOrThrow gọi, do nút khách bấm (Nhận quà, đặt hàng, liên kết...)' },
  'requestZaloLocation': { allowed: ['services/zmp-bridge.ts', 'pages/recycle-new.tsx', 'pages/recycle-points.tsx'], why: 'tìm điểm thu gom gần bạn: nút khách bấm' },
  'requestZaloLocationStrict': { allowed: ['services/zmp-bridge.ts', 'services/attendance-api.ts'], why: 'điểm danh tại điểm làm việc: nút nhân viên bấm' },
  'followOA(': { allowed: ['services/zmp-bridge.ts', 'services/platform-bridge.ts', 'pages/settings.tsx', 'pages/external-points.tsx', 'pages/order-detail.tsx', 'components/event-quests/quests-panel.tsx'], why: 'Cài đặt, trang điểm sàn, thẻ sau đơn đầu tiên; mỗi nơi chỉ hỏi một lần (cờ promptSeen); nhiệm vụ "theo dõi kênh OA" chỉ gọi trong hàm act khi khách bấm nút nhiệm vụ, một lần hỏi cho mỗi lần bấm' },
  'requestNotifyPermission(': { allowed: ['services/zmp-bridge.ts', 'pages/settings.tsx', 'pages/external-points.tsx', 'pages/order-detail.tsx'], why: 'chỉ ngay sau khi khách vừa bấm theo dõi OA' },
};

const COLD_OPEN_FILES = ['app.tsx', 'components/app.tsx', 'pages/home.tsx', 'components/onboarding.tsx', 'components/home/new-customer-gift.tsx'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Bỏ chú thích: chữ nhắc tên hàm trong comment không phải lời gọi. */
const stripComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const sources = walk(SRC)
  .filter((f) => /\.tsx?$/.test(f) && !/\.(spec|test)\.tsx?$/.test(f) && !f.includes('/test-support/') && !f.includes('/test/'))
  .map((f) => ({ file: relative(SRC, f).split('\\').join('/'), text: stripComments(readFileSync(f, 'utf8')) }));

/** Tên hàm đứng riêng (không dính `requestZaloLocationStrict` khi tìm `requestZaloLocation`). */
const callsOf = (name: string) => new RegExp(`\\b${name.replace('(', '')}\\b`);

describe('không spam xin quyền (W128)', () => {
  it('quét được mã nguồn thật', () => {
    expect(sources.length).toBeGreaterThan(200);
    expect(sources.some((s) => s.file === 'store/auth.ts')).toBe(true);
  });

  for (const [api, { allowed, why }] of Object.entries(PROMPTS)) {
    it(`${api.replace('(', '')} chỉ được gọi ở: ${allowed.length} tệp đã duyệt (${why})`, () => {
      const hits = sources.filter((s) => callsOf(api).test(s.text)).map((s) => s.file).sort();
      const extra = hits.filter((f) => !allowed.includes(f));
      expect(extra, `${api} xuất hiện ở tệp lạ`).toEqual([]);
    });
  }

  it('đường mở app và Trang chủ không import hàm xin quyền nào của zmp-bridge', () => {
    const forbidden = /\b(requestZaloPhoneToken|requestZaloLocation|requestZaloLocationStrict|followOA|requestNotifyPermission|getPhoneNumber)\b/;
    for (const f of COLD_OPEN_FILES) {
      const s = sources.find((x) => x.file === f);
      if (!s) continue;
      expect(forbidden.test(s.text), `${f} không được gọi hộp xin quyền`).toBe(false);
    }
  });

  it('đăng nhập ngầm (silentLogin) và restore() không gọi requestZaloPhoneToken', () => {
    const auth = sources.find((s) => s.file === 'store/auth.ts')!.text;
    const start = auth.indexOf('async function silentLogin');
    expect(start).toBeGreaterThan(-1);
    const end = auth.indexOf('\n}\n', start); // hết hàm cấp cao nhất (dấu } ở đầu dòng)
    expect(end).toBeGreaterThan(start);
    const body = auth.slice(start, end);
    expect(body.length).toBeGreaterThan(200);
    expect(body).not.toContain('requestZaloPhoneToken');
    const ensure = auth.search(/ensurePhoneOrThrow: \(\w*\) => \{/); // phần thân; dòng khai kiểu ở đầu tệp không khớp
    expect(ensure).toBeGreaterThan(end);
    expect(auth.slice(0, ensure)).not.toContain('requestZaloPhoneToken(');
  });
});
