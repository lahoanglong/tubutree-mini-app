import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = join(__dirname, '..', '..');
const OWN = join(SRC, 'modules', 'member-pricing');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('giá thành viên chỉ đi qua route riêng', () => {
  it('chỉ app.module nhập module/service giá thành viên; danh mục, feed, sitemap, SEO, giỏ không chạm', () => {
    const offenders = walk(SRC)
      .filter((f) => !f.startsWith(OWN + sep))
      .filter((f) => /member-pricing/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f))
      .sort();
    expect(offenders).toEqual(['app.module.ts']);
  });

  // Ngoài module chỉ được nhắc khoá ở chỗ KHAI luật ghi và danh sách duyệt nạp mặc định (không đọc giá trị cờ): hai luật ghi và spec seed-reference.
  // Ngoại lệ duy nhất có đọc giá trị: thẻ "Giữ chân khách" ở admin (customer-retention.service.ts) chỉ đọc cờ để hiện huy hiệu Đang bật/Đang tắt; màn chỉ ADMIN, chỉ đọc, không ảnh hưởng giá.
  it('khoá cờ không bị đọc ngoài module riêng, luật ghi và danh sách duyệt', () => {
    const readers = walk(SRC)
      .filter((f) => !f.startsWith(OWN + sep))
      .filter((f) => readFileSync(f, 'utf8').includes('pricing.member_price_enabled'))
      .map((f) => relative(SRC, f))
      .sort();
    expect(readers).toEqual([
      'modules/admin/admin-config-rules.ts',
      'modules/admin/customer-retention.service.ts',
      'modules/system-config/reference-config-selection.spec.ts',
      'modules/system-config/system-config.service.ts',
    ]);
  });
});
