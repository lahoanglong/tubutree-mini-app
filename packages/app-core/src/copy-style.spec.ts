import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Chữ hiện ra với khách/nhân viên ở web, Mini App và gói dùng chung theo một kiểu (cùng quy ước `diacritics-style.spec.ts` của API):
 * 1. Dấu đặt trên chữ cái thứ hai của vần oa/oe/uy: "huỷ, xoá, khoá, hoá đơn, tuỳ, thuỷ, luỹ", không "hủy, xóa, khóa, hóa, tùy, thủy, lũy".
 * 2. Giờ trong ngày viết "9 giờ 30", "3 giờ sáng", không "9h30", "3h sáng" (W253 đã sửa lẫn kiểu ở cờ admin).
 */
const OLD_STYLE_TONE = /(?:[òóỏõọ][ae]|[ùúủũụ]y)(?![\p{L}])/u;
const PLACE_NAMES = /Thanh Hóa|Khánh Hòa/g;
const SHORT_CLOCK = /\b\d{1,2}h\d{2}\b|\b\d{1,2}h (?:sáng|chiều|tối|trưa|đêm)\b|(?:đến|lúc) \d{1,2}h\b/u;
const NOT_CLOCK_LINE = /<path\b|\bd: '|strokeLinecap/;

/**
 * Tệp chỉ chứa BẢNG ĐỐI CHIẾU chữ khách gõ vào (từ khoá địa danh, từ chặn, kiểu dấu cũ để chuẩn hoá): phải giữ cả kiểu dấu cũ để khớp.
 * Không phải chữ hiện ra. Thêm tệp ở đây chỉ khi nó thật sự là bảng đối chiếu; chữ hiện ra thì sửa chữ, không thêm miễn.
 */
const MATCH_TABLE_FILES = [
  'apps/miniapp/src/services/zmp-bridge.ts',
  'packages/app-core/src/address-paste.ts',
  'packages/app-core/src/notification-form.ts',
  'packages/app-core/src/commerce/story-presets-launch.ts',
  'packages/app-core/src/game-mini/origin-map.ts',
  'packages/shared-types/src/article-claims.ts',
  'packages/shared-types/src/copy-claims-guard.ts',
];

const ROOT = join(__dirname, '..', '..', '..');
const ROOTS = ['apps/web/src', 'apps/miniapp/src', 'packages/app-core/src', 'packages/shared-types/src'];
const rel = (f: string) => relative(ROOT, f).split(sep).join('/');
const stripComments = (t: string) => t.replace(/(^|[\s{(])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '.next') return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = ROOTS.flatMap((r) => walk(join(ROOT, r))).filter(
  (f) => /\.tsx?$/.test(f) && !/\.(?:spec|test|fixtures?)\.tsx?$/.test(f) && !/fixture/.test(rel(f)),
);

describe('kiểu chữ hiện ra ở web, Mini App, gói dùng chung', () => {
  it('không còn "hủy/xóa/khóa/hóa/tùy/thủy/lũy" kiểu dấu cũ (trừ bảng đối chiếu chữ khách gõ)', () => {
    const bad = files
      .filter((f) => !MATCH_TABLE_FILES.includes(rel(f)))
      .filter((f) => OLD_STYLE_TONE.test(stripComments(readFileSync(f, 'utf8')).replace(PLACE_NAMES, '')))
      .map(rel);
    expect(bad).toEqual([]);
  });

  it('không viết giờ trong ngày kiểu "9h30", "3h sáng" (dùng "9 giờ 30", "3 giờ sáng")', () => {
    const bad = files
      .filter((f) =>
        stripComments(readFileSync(f, 'utf8'))
          .split('\n')
          .some((l) => !NOT_CLOCK_LINE.test(l) && SHORT_CLOCK.test(l)),
      )
      .map(rel);
    expect(bad).toEqual([]);
  });

  it('mỗi tệp bảng đối chiếu được miễn vẫn tồn tại và vẫn chứa kiểu dấu cũ (hết dấu cũ thì gỡ dòng miễn)', () => {
    for (const f of MATCH_TABLE_FILES) {
      const text = stripComments(readFileSync(join(ROOT, f), 'utf8')).replace(PLACE_NAMES, '');
      expect([f, OLD_STYLE_TONE.test(text)]).toEqual([f, true]);
    }
  });

  it('mẫu quét bắt kiểu cũ/giờ viết tắt và bỏ qua kiểu mới (đối chứng)', () => {
    for (const bad of ['Hủy', 'xóa', 'tích lũy', 'Tùy sàn', 'thủy tinh', 'hóa đơn']) expect(OLD_STYLE_TONE.test(bad)).toBe(true);
    for (const ok of ['Huỷ', 'xoá', 'tích luỹ', 'Tuỳ sàn', 'thuỷ tinh', 'hoá đơn', 'hoạt', 'khoản', 'Hủ tiếu']) expect(OLD_STYLE_TONE.test(ok)).toBe(false);
    for (const bad of ['chạy lúc 9h30', 'mở 3h sáng', 'đến 11h00', 'đến 16h']) expect(SHORT_CLOCK.test(bad)).toBe(true);
    for (const ok of ['trong 24h', 'phạt 1h công', 'sau 72h', '9 giờ 30', '3 giờ sáng']) expect(SHORT_CLOCK.test(ok)).toBe(false);
  });
});
