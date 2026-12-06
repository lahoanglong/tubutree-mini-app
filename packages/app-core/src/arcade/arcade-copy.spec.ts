import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fillCopy, FORBIDDEN_TERMS, SHOP_COPY } from '../shop-copy';
import { ARCADE_COPY, fillArc } from '../arcade-game-copy';
import { SHOP_COPY_MAX } from '../shop-copy-budget';
import { ARCADE_GAME_IDS } from './arcade-config';
import { RUSH_STATIONS } from './refill-rush';

const DIR = dirname(fileURLToPath(import.meta.url));
const sources = readdirSync(DIR)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
  .map((f) => [f, readFileSync(join(DIR, f), 'utf8')] as const);

/** Bảng chữ gộp: `arcade.*` nằm ở `ARCADE_COPY` (tách khỏi gói đầu), `homeQuiz.*` vẫn ở `SHOP_COPY`. */
const COPY: Record<string, string> = { ...SHOP_COPY, ...ARCADE_COPY };
const fillAny = (key: string, vars?: Record<string, string | number>): string => (key.startsWith('arcade.') ? fillArc(key, vars) : fillCopy(key, vars));

const arcadeKeys = Object.keys(COPY).filter((k) => k.startsWith('arcade.') || k.startsWith('homeQuiz.'));

describe('khoá chữ arcade.* và homeQuiz.*', () => {
  it('mọi khoá viết thẳng trong mã nguồn arcade có trong bảng chữ (ARCADE_COPY hoặc SHOP_COPY)', () => {
    const literal = /fill(?:Arc|Copy)\(\s*['"]([^'"]+)['"]/g;
    const found: string[] = [];
    for (const [, src] of sources) for (const m of src.matchAll(literal)) found.push(m[1]!);
    expect(found.length).toBeGreaterThanOrEqual(5);
    for (const key of found) expect(Object.prototype.hasOwnProperty.call(COPY, key), key).toBe(true);
  });

  it('khoá ghép theo trạm, khung giờ, sự kiện, câu hỏi đều có đủ', () => {
    const keys: string[] = [];
    for (const st of RUSH_STATIONS) keys.push(`arcade.station.${st}.short`, `arcade.station.${st}.sub`, `arcade.station.${st}`);
    for (const w of ['SUONG_SOM', 'MUA_RAO']) keys.push(`arcade.window.${w}`, `arcade.badge.active.${w}`, `arcade.badge.next.${w}`);
    for (const ev of ['wrong', 'late']) keys.push(`arcade.hud.${ev}`);
    for (const id of ['family', 'worry', 'format']) keys.push(`homeQuiz.${id}.title`);
    for (const v of ['baby_pet', 'adult_only']) keys.push(`homeQuiz.family.${v}`);
    for (const v of ['dry_skin', 'strong_scent', 'grease']) keys.push(`homeQuiz.worry.${v}`);
    for (const v of ['bottle', 'refill']) keys.push(`homeQuiz.format.${v}`);
    for (const g of ARCADE_GAME_IDS) {
      const short = g === 'dew_catcher' ? 'dew' : 'rush';
      for (const part of ['title', 'desc', 'how', 'keys', 'aria']) keys.push(`arcade.${short}.${part}`);
    }
    for (const key of keys) expect(COPY[key], key).toBeTypeOf('string');
  });

  it('mỗi khoá có ngân sách độ dài; chỉ dùng biến {n} và {m}; không có dấu chấm than', () => {
    expect(arcadeKeys.length).toBeGreaterThan(60);
    for (const key of arcadeKeys) {
      expect(Object.prototype.hasOwnProperty.call(SHOP_COPY_MAX, key), key).toBe(true);
      for (const m of COPY[key]!.matchAll(/\{(\w+)\}/g)) expect(['n', 'm'], `${key} {${m[1]}}`).toContain(m[1]);
      expect(COPY[key], key).not.toContain('!');
    }
  });

  it('không dính từ cấm khi điền số xấu nhất', () => {
    for (const key of arcadeKeys) {
      const text = fillAny(key, { n: 99, m: 59 });
      for (const { pattern } of FORBIDDEN_TERMS) expect(text, `${key}: ${pattern}`).not.toMatch(pattern);
    }
  });
});

describe('câu chữ theo hợp đồng W164', () => {
  it('hết lượt thưởng vẫn phá kỷ lục được', () => {
    expect(fillAny('arcade.result.capped')).toBe('Hết lượt thưởng hôm nay, bạn vẫn phá kỷ lục được 🌿');
  });

  it('lý do không thưởng nêu rõ khi ván thấp điểm hoặc không hợp lệ (tên khoá cố định cho Mini và web)', () => {
    expect(fillAny('arcade.result.lowScore')).toBe('Ván này chưa đủ điểm để nhận thưởng. Chơi thêm một ván nhé 🌿');
    expect(fillAny('arcade.result.invalid')).toBe('Chưa lưu được điểm ván này vì ván chưa hợp lệ. Bạn chơi lại một ván nhé.');
    for (const key of ['arcade.result.lowScore', 'arcade.result.invalid']) {
      expect(SHOP_COPY_MAX[key], key).toBeGreaterThanOrEqual(COPY[key]!.length);
      expect(COPY[key]).not.toContain('!');
    }
  });

  it('mã ván đã dùng (409) không nói điểm chưa hợp lệ và không khẳng định ván đã được ghi (có thể ván khác ghi sau vượt mặt)', () => {
    expect(fillAny('arcade.result.replayed')).toBe('Ván này không ghi thêm. Giọt nước và Điểm Xanh đã được làm mới.');
    expect(fillAny('arcade.result.replayed')).not.toContain('đã được ghi');
    expect(fillAny('arcade.result.replayed')).not.toBe(fillAny('arcade.result.invalid'));
    expect(SHOP_COPY_MAX['arcade.result.replayed']).toBeGreaterThanOrEqual(COPY['arcade.result.replayed']!.length);
  });

  it('nút đăng nhập của khách nêu số Giọt nước nhận được', () => {
    expect(fillAny('arcade.guest.login', { n: 8 })).toBe('Đăng nhập để lưu kỷ lục và nhận ngay 8 Giọt nước vào Vườn');
    expect(fillAny('arcade.guest.login', { n: 10 })).toContain('10 Giọt nước');
  });

  it('thẻ Chẩn đoán tổ ấm: tên, lời mời và quà lần đầu', () => {
    expect(fillAny('homeQuiz.card.title')).toBe('Chẩn đoán tổ ấm');
    expect(fillAny('homeQuiz.card.reward')).toContain('Giọt nước');
    expect(fillAny('homeQuiz.step', { n: 2, m: 3 })).toBe('Câu 2/3');
  });

  it('tên hai game đúng như khách gọi', () => {
    expect(fillAny('arcade.dew.title')).toBe('Hứng Sương Tinh Khiết');
    expect(fillAny('arcade.rush.title')).toBe('Phân Loại Vỏ Chai Thần Tốc');
  });
});
