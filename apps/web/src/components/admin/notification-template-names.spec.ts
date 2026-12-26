import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TEMPLATE_NAMES, UNNAMED_TEMPLATE, readableBody, templateName } from './notification-template-names';

const API = resolve(process.cwd(), '../api');
const seed = readFileSync(`${API}/prisma/seed.ts`, 'utf8');
const block = seed.slice(seed.indexOf('export const NOTIFICATION_TEMPLATES = ['));
const seedCodes = [...block.slice(0, block.indexOf('\n];')).matchAll(/\bcode: '([A-Z0-9_]+)'/g)].map((m) => m[1]!);
const emailCodes = [...readFileSync(`${API}/src/modules/notifications/notification-templates-admin.service.ts`, 'utf8').matchAll(/'((?:ORDER_CONFIRM_EMAIL|EMAIL_OTP)[^']*)'/g)].map((m) => m[1]!);

describe('Tên thường ngày của mẫu thông báo', () => {
  it('mọi mẫu trong seed và mọi thư do API dựng đều có tên; thêm mẫu mới mà quên đặt tên thì đỏ ở đây', () => {
    expect(seedCodes.length).toBeGreaterThan(150);
    expect(emailCodes).toHaveLength(3);
    expect([...seedCodes, ...emailCodes].filter((c) => !Object.hasOwn(TEMPLATE_NAMES, c))).toEqual([]);
  });

  it('không hai mẫu trùng tên, không tên nào mang mã kỹ thuật hay chữ viết tắt khó hiểu', () => {
    const names = Object.values(TEMPLATE_NAMES);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    expect(names.filter((n) => /_|\b(?:ZNS|COD|OTP|TNCN|CSKH|CTV|slug|ID)\b/.test(n))).toEqual([]);
    // Thiếu dấu cách sau dấu câu thì gõ đúng tên vào ô tìm cũng không ra.
    expect(names.filter((n) => /[:,]\S|\s{2}|^\s|\s$/.test(n))).toEqual([]);
  });

  it('ORDER_CONFIRMED là "Đã nhận đơn"; mã lạ không lộ ra dòng danh sách', () => {
    expect(templateName('ORDER_CONFIRMED')).toBe('Đã nhận đơn');
    expect(templateName('MA_MOI_TOANH')).toBe(UNNAMED_TEMPLATE);
    expect(templateName('constructor')).toBe(UNNAMED_TEMPLATE);
  });

  it('readableBody: chỗ điền hiện bằng nghĩa của nó, chỗ không rõ nghĩa hiện dấu ba chấm', () => {
    expect(readableBody('Đơn {{order_code}} đã giao.{{ note }}', [{ key: 'order_code', label: 'mã đơn hàng' }])).toBe('Đơn [mã đơn hàng] đã giao.[…]');
    expect(readableBody('Chào {{x}}', null)).toBe('Chào […]');
  });
});
