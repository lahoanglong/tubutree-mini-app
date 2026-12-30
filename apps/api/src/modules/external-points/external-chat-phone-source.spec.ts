import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '../..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

/** Nội dung trong cặp ngoặc cân bằng bắt đầu ở `open` (chỉ số của ký tự mở). */
function balanced(text: string, open: number): string {
  const pairs: Record<string, string> = { '(': ')', '{': '}' };
  const stack: string[] = [];
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (pairs[ch]) stack.push(pairs[ch]!);
    else if (stack.length && ch === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return text.slice(open, i + 1);
    }
  }
  return text.slice(open);
}

/** Các nơi ghi cột `users.phone` (create/update/upsert của user, bỏ qua `where`). */
export function userPhoneWriters(): string[] {
  const hits: string[] = [];
  const call = /\b(?:this\.prisma|prisma|tx|db)\.user\.(?:create|update|upsert|updateMany|createMany)\s*\(/g;
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(call)) {
      const body = balanced(text, m.index! + m[0].length - 1);
      const dataAt = body.search(/\bdata\s*:/);
      if (dataAt < 0) continue;
      const brace = body.indexOf('{', dataAt);
      if (brace < 0) continue;
      if (/\bphone\b/.test(balanced(body, brace))) hits.push(relative(SRC, file));
    }
  }
  return [...new Set(hits)].sort();
}

/**
 * Điểm đơn chat tự liên kết theo SĐT chỉ an toàn khi `users.phone` là số đã xác minh (Zalo cấp qua getPhoneNumber). Test này canh
 * nơi GHI cột đó: thêm đường ghi mới (vd khách tự gõ SĐT liên hệ ở hồ sơ/đổi rác Web) làm test đỏ để người thêm bắt buộc giữ
 * `phoneVerifiedAt == null` cho số tự nhập và chặn ở cả `linkableMemberPhone`, `verifiedMemberPhone`, `ExternalClaimService` và `RbacService.applyGrants`.
 * Từ W45, `ExternalClaimService` không từ chối số tự nhập; từ W59 số đó khớp SĐT trên đơn (hoặc khách nhập đúng 4 số cuối) thì claim đi PENDING
 * như SĐT Zalo, chỉ đơn không có SĐT để so mới vào REVIEW. Liên kết điểm đơn chat theo SĐT vẫn chỉ nhận số đã xác minh.
 */
describe('nguồn của users.phone (điều kiện để tự liên kết điểm đơn chat theo SĐT)', () => {
  it('chỉ AuthService ghi SĐT xác minh Zalo, UsersService.saveContactPhone chỉ ghi khi phone=null (giữ phoneVerifiedAt=null), xoá tài khoản chỉ xoá số về null', () => {
    expect(userPhoneWriters()).toEqual([
      'modules/admin/account-merge/account-merge.service.ts',
      'modules/auth/auth.service.ts',
      'modules/users/account-deletion.service.ts',
      'modules/users/users.service.ts',
    ]);
    // Admin gộp tài khoản Email vào tài khoản Zalo: SĐT của nguồn sang đích (đích trống) kèm đúng mốc xác minh của nguồn, số tự
    // gõ vẫn là chưa xác minh; nguồn luôn bị xoá số.
    const merge = readFileSync(join(SRC, 'modules/admin/account-merge/account-merge.service.ts'), 'utf8');
    expect(merge).toContain('data: { phone: null, phoneVerifiedAt: null }');
    expect(merge).toContain('if (!target.phone) {');
    expect(merge).toContain('data: { phone: source.phone, phoneVerifiedAt: source.phoneVerifiedAt }');
    const deletion = readFileSync(join(SRC, 'modules/users/account-deletion.service.ts'), 'utf8');
    expect(deletion).toContain('phone: null,');
    const auth = readFileSync(join(SRC, 'modules/auth/auth.service.ts'), 'utf8');
    expect(auth).toContain('this.zalo.resolvePhoneNumber(phoneToken, accessToken)');
    const usersSvc = readFileSync(join(SRC, 'modules/users/users.service.ts'), 'utf8');
    expect(usersSvc).toContain('where: { id: userId, phone: null }');
    // Chỉ được XOÁ mốc (số tự gõ), không bao giờ đóng mốc xác minh từ hồ sơ.
    expect(usersSvc).not.toMatch(/phoneVerifiedAt\s*:(?!\s*null\b)/);
    expect(usersSvc).toContain('data: { phone: normalized, phoneVerifiedAt: null }');
    const chatRules = readFileSync(join(SRC, 'modules/external-points/external-chat.rules.ts'), 'utf8');
    expect(chatRules).toContain('if (!u.phoneVerifiedAt) return null;');
    const claimSvc = readFileSync(join(SRC, 'modules/external-points/external-claim.service.ts'), 'utf8');
    expect(claimSvc).toContain('const phoneVerified = !!user?.phoneVerifiedAt;');
    const claimRules = readFileSync(join(SRC, 'modules/external-points/external-claim.rules.ts'), 'utf8');
    expect(claimRules).toContain("if (!f.phoneVerified && !phoneOk && !phoneFailed) reviewReason = [WEB_UNVERIFIED_PHONE_REVIEW_REASON, reviewReason].filter(Boolean).join('; ');");
    expect(claimRules).toContain("state: reviewReason ? 'REVIEW' : 'PENDING'");
  });

  it('UpdateMeDto không cho khách gửi `phone`, còn ContactPhoneDto chỉ đi qua saveContactPhone một chiều khi chưa có SĐT', () => {
    const dto = readFileSync(join(SRC, 'modules/users/dto/update-me.dto.ts'), 'utf8');
    expect(dto).not.toMatch(/\bphone\b/);
  });
});
