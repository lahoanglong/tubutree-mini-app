import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Chặn tái phạm (tubu-w11-01): SĐT chỉ được băm bằng `hmacPhone` (HMAC có khoá) và chỉ được ghi log khi đã che. Quét mã nguồn
 * `apps/api/src` (bỏ file spec): một dòng gọi hàm băm (createHash, hay hàm cục bộ bọc createHash) mà nhắc tới SĐT là băm không khoá; một
 * lệnh log chèn biểu thức có chữ "phone" mà không qua hàm che là lộ số thô.
 */
const SRC = join(__dirname, '..', '..');
const PHONE_WORD = /phone|sdt|msisdn/i;
/** Tên hàm hay tham số mang nghĩa SĐT, kể cả `local` (dạng nội địa 0xxxxxxxxx đã chuẩn hoá). */
const PHONE_PARAM = /phone|sdt|msisdn|\blocal\b/i;

/** Dòng được phép, kèm lý do. Khoá là `đường dẫn tương đối:đoạn chữ của dòng`. */
const ALLOWED: Record<string, string> = {
  'modules/flash-sale/flash-buyer-keys.ts:FLASH_LEGACY_PHONE_KEY_PREFIX':
    'bí danh CHỈ ĐỌC của khoá SĐT cũ (sha256 trần, trước HMAC): chỉ để đếm lượt đã mua trước khi deploy, không ghi dòng mới dưới khoá này',
};

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

const allowed = (file: string, line: string) => Object.keys(ALLOWED).some((k) => k.startsWith(`${file}:`) && line.includes(k.slice(file.length + 1)));

/** Tên hàm cục bộ chỉ bọc createHash: `const sha256Hex = (s: string) => createHash(...)` hay `function h(...) { return createHash(...) }`. */
function hashHelpers(text: string): string[] {
  const names = new Set<string>();
  for (const m of text.matchAll(/(?:const|let)\s+(\w+)\s*=\s*\([^)]*\)\s*(?::[^=]+)?=>\s*createHash\(/g)) names.add(m[1]!);
  for (const m of text.matchAll(/function\s+(\w+)\s*\([^)]*\)[^{]*\{\s*return\s+createHash\(/g)) names.add(m[1]!);
  return [...names];
}

function unsaltedPhoneHashes(file: string, text: string): string[] {
  const calls = ['createHash(', ...hashHelpers(text).map((n) => `${n}(`)];
  const hits: string[] = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const t = line.trim();
    if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return;
    if (!calls.some((c) => line.includes(c))) return;
    // Lệnh băm xuống dòng (`createHash(...)` rồi `.update(phone)` ở dòng sau): xét tới hết câu lệnh, tối đa 3 dòng sau.
    const end = lines.slice(i, i + 4).findIndex((l) => l.trimEnd().endsWith(';'));
    const stmt = lines.slice(i, end === -1 ? i + 4 : i + end + 1).join('\n');
    if ((PHONE_WORD.test(stmt) || PHONE_PARAM.test(enclosingHeader(lines, i))) && !allowed(file, line)) hits.push(`${file}:${i + 1}: ${t}`);
  });
  return hits;
}

/**
 * Dòng đầu của hàm gần nhất bao quanh dòng `i` (nhìn ngược tối đa 12 dòng): tên hàm và tham số. Hàm `phoneIdentityHash(local)` băm `local` mà dòng băm
 * không có chữ phone vẫn bị bắt. Dòng `const x = createHash(` đứng một mình, không tính là tiêu đề hàm.
 */
function enclosingHeader(lines: string[], i: number): string {
  for (let k = i; k >= Math.max(0, i - 12); k--) {
    const l = lines[k]!;
    if (/\bfunction\b[^(]*\(|\)\s*(?::[^=]+)?=>|^\s*(?:async\s+|private\s+|public\s+|static\s+)*\w+\s*\([^)]*\)\s*(?::[^{]+)?\{/.test(l) && !/createHash\(/.test(l.split('=>')[0]!)) return l;
  }
  return '';
}

const LOG_CALL = /\b(?:logger|log|console|Logger)\.(?:log|warn|error|debug|verbose|info|fatal)\(/;
/** Đã che: hàm che có tên bắt đầu `mask` + chữ hoa (`maskPhone(`), `hmacPhone(`, hoặc chỉ lấy tối đa 3 số cuối. `unmaskedPhone` hay `.slice(-9)` không tính. */
const MASKED = /\bmask[A-Z]\w*\(|\bhmacPhone\(|\.slice\(-[1-3]\)/;
/** Chỉ đếm số lượng (`${phones.length}`, `${phones.size}`) thì không lộ số; `.length`/`.size` nằm trong biểu thức lớn hơn thì vẫn xét. */
const LENGTH_ONLY = /^\s*[\w.?!]+\.(?:length|size)\s*$/;

function rawPhoneLogs(file: string, text: string): string[] {
  const hits: string[] = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (!LOG_CALL.test(line)) return;
    // Lệnh log viết trên nhiều dòng: xét tới hết câu lệnh (tối đa 4 dòng sau).
    const stmt = [line, ...lines.slice(i + 1, i + 5)].join('\n').split(/\);\s*$/m)[0]!;
    for (const m of stmt.matchAll(/\$\{([^}]*)\}/g)) {
      const expr = m[1]!;
      if (PHONE_WORD.test(expr) && !MASKED.test(expr) && !LENGTH_ONLY.test(expr) && !allowed(file, line)) hits.push(`${file}:${i + 1}: \${${expr}}`);
    }
    // Ngoài mẫu chuỗi: `'...' + phone` và đối số riêng (`logger.warn('x', { phone })`, `logger.warn('x', phone)`): bỏ chuỗi chữ rồi xét phần còn lại.
    const bare = stmt
      .slice(stmt.search(LOG_CALL))
      .replace(LOG_CALL, '')
      .replace(/`(?:[^`\\]|\\.|\$\{[^}]*\})*`/g, '""')
      .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, '""');
    const rest = bare.replace(/\bmask[A-Z]\w*\([^()]*\)|\bhmacPhone\([^()]*\)|\b[\w.?!]+\.(?:length|size)\b|[\w.?!]+\.slice\(-[1-3]\)/g, '');
    if (PHONE_WORD.test(rest) && !allowed(file, line)) hits.push(`${file}:${i + 1}: ${rest.trim().slice(0, 80)}`);
  });
  return hits;
}

describe('quyền riêng tư SĐT trong apps/api/src (tubu-w11-01)', () => {
  const files = sourceFiles(SRC).map((f) => ({ rel: relative(SRC, f), text: readFileSync(f, 'utf8') }));

  it('đủ file để quét (đường dẫn đúng)', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.some((f) => f.rel === 'common/crypto/phone-hmac.ts')).toBe(true);
  });

  it('không băm SĐT bằng sha256/md5 trần: dùng hmacPhone (common/crypto/phone-hmac.ts)', () => {
    expect(files.flatMap((f) => unsaltedPhoneHashes(f.rel, f.text))).toEqual([]);
  });

  it('không ghi log SĐT thô: che bằng maskPhone/maskPhoneOrNull hay chỉ ghi đuôi `.slice(-3)`', () => {
    expect(files.flatMap((f) => rawPhoneLogs(f.rel, f.text))).toEqual([]);
  });

  it('bộ dò bắt được đúng hai lỗi đã gặp (khoá Giờ vàng cũ, log số thô) và để yên dạng đã che', () => {
    const oldFlash = [
      "const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');",
      'if (phone) keys.push(`fsk:p:${sha256Hex(`flash-phone:${phone}`)}`);',
    ].join('\n');
    expect(unsaltedPhoneHashes('x.ts', oldFlash)).toHaveLength(1);
    expect(unsaltedPhoneHashes('x.ts', "const h = createHash('sha256').update(user.phone).digest('hex');")).toHaveLength(1);
    expect(unsaltedPhoneHashes('x.ts', 'const k = hmacPhone(user.phone);')).toEqual([]);
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`Gửi tin cho ${order.phone} lỗi`);')).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(\n  `Gửi tin cho ${dto.recipientPhone} lỗi`,\n);')).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`Gửi tin cho ${maskPhone(order.phone)} lỗi`);')).toEqual([]);
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`SĐT đuôi ${phone.slice(-3)}`);')).toEqual([]);
  });

  it('bắt cả lệnh băm viết trên nhiều dòng và biểu thức log chỉ "có dính" `.length`', () => {
    expect(unsaltedPhoneHashes('x.ts', "const h = createHash('sha256')\n  .update(order.phone)\n  .digest('hex');")).toHaveLength(1);
    expect(unsaltedPhoneHashes('x.ts', "const h = createHash('sha256').update(token).digest('hex');\nconst phone = order.phone;")).toEqual([]);
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`Gửi ${phones.length ? phones.join(",") : ""}`);')).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`Gửi ${phones.length} số`);')).toEqual([]);
  });

  it('W402b: bắt các lỗ hổng của bộ dò (hàm băm có tham số phone/local, che giả, log không dùng mẫu chuỗi) và để yên dạng đã che', () => {
    // (a) createHash trong hàm mà tên/tham số nói SĐT, dòng băm không nhắc chữ phone.
    const viaParam = "export function phoneIdentityHash(local: string): string {\n  return createHash('sha256').update(local).digest('hex');\n}";
    expect(unsaltedPhoneHashes('x.ts', viaParam)).not.toEqual([]);
    expect(unsaltedPhoneHashes('x.ts', "const idOf = (sdt: string) => createHash('md5').update(sdt).digest('hex');")).toHaveLength(1);
    expect(unsaltedPhoneHashes('x.ts', "function tokenHash(token: string) {\n  return createHash('sha256').update(token).digest('hex');\n}")).toEqual([]);
    // (b) che giả: 9/10 số cuối, tên có chữ mask nhưng là "unmasked".
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`Gửi ${phone.slice(-9)}`);')).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`Gửi ${unmaskedPhone}`);')).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`Gửi ${maskPhone(phone)}`);')).toEqual([]);
    // (c) .size cũng là đếm số lượng.
    expect(rawPhoneLogs('x.ts', 'this.logger.warn(`Có ${phones.size} số`);')).toEqual([]);
    // (d) nối chuỗi, đối số riêng, Logger tĩnh, .fatal.
    expect(rawPhoneLogs('x.ts', "this.logger.warn('Gửi cho ' + order.phone);")).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', "this.logger.warn('Gửi lỗi', { phone });")).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', "this.logger.error('Gửi lỗi', phoneNumber);")).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', 'Logger.warn(`Gửi ${order.phone}`);')).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', 'this.logger.fatal(`Gửi ${order.phone}`);')).toHaveLength(1);
    expect(rawPhoneLogs('x.ts', "this.logger.warn('Gửi cho ' + maskPhone(order.phone));")).toEqual([]);
    expect(rawPhoneLogs('x.ts', "this.logger.warn('Gửi lỗi', { count: phones.length });")).toEqual([]);
    expect(rawPhoneLogs('x.ts', "this.logger.warn('Gửi lỗi', error);")).toEqual([]);
    // phần `if (err instanceof PhoneOtpError)` đứng trước lệnh log cùng dòng không phải đối số log.
    expect(rawPhoneLogs('x.ts', "if (err instanceof PhoneOtpSenderUnavailableError) this.logger.error('Gửi lỗi');")).toEqual([]);
  });
});
