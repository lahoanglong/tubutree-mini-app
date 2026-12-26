import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Quy tắc quay lại: docs/web-navigation-rules.md. Spec này chặn hai lỗi dễ lặp lại. */

const SRC = join(__dirname, '..');

/** File được import ChevronLeft (đường dẫn từ apps/web/src, dấu `/`). Thêm file mới kèm lý do trong docs/web-navigation-rules.md. */
const CHEVRON_LEFT_ALLOWED = [
  'components/mini/back-button.tsx', // nút lùi nổi
  'components/skeletons/pdp-nav-skeleton.tsx', // khung chờ của thanh trên trang sản phẩm
  'components/product-gallery.tsx', // ảnh trước/sau
  'components/review-media-lightbox.tsx', // ảnh trước/sau
  'components/scroll-rail.tsx', // nút cuộn ngang
  'components/catalog/browse-view.tsx', // lối về Ưu đãi trong dải Mua xoay vòng (xem mục Ngoại lệ của docs)
  'components/catalog/numbered-pager.tsx', // phân trang
  'components/shop-page/shop-pager.tsx', // phân trang
  'components/game/matcher/matcher-flow.tsx', // bước trước trong luồng
  'components/staff/staff-shell.tsx', // lùi của vỏ trang nhân viên
  'components/ui/page-header.tsx', // chevron của PageHeader backHref
  'app/cong-dong/su-kien/page.tsx', // nút lùi trạng thái trong trang
  'components/affiliate/storefront-section-detail.tsx', // nút lùi trạng thái trong trang
];

/** `<BackLink ... crumbs=` trong cùng thẻ mở. */
export const hasBackLinkWithCrumbs = (src: string) => /<BackLink\b[^>]*\bcrumbs\s*=/.test(src);
/** `<PageHeader ... backHref=` trong cùng thẻ mở (parentHref không tính). */
export const hasPageHeaderBackHref = (src: string) => /<PageHeader\b[^>]*\bbackHref\s*=/.test(src);
/** Dòng import có ChevronLeft từ lucide-react (không tính ChevronLeftX khác tên). */
export const importsChevronLeft = (src: string) => /import\s*(?:type\s*)?\{[^}]*\bChevronLeft\b[^}]*\}\s*from/.test(src);

function listSource(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listSource(full));
    else if (/\.tsx?$/.test(name) && !/\.(spec|test)\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const files = listSource(SRC).map((f) => ({ rel: relative(SRC, f).split(sep).join('/'), src: readFileSync(f, 'utf8') }));

describe('quy tắc quay lại (docs/web-navigation-rules.md)', () => {
  it('không file nào vừa có BackLink crumbs vừa có PageHeader backHref (hai lối lùi trên máy tính)', () => {
    const both = files.filter((f) => hasBackLinkWithCrumbs(f.src) && hasPageHeaderBackHref(f.src)).map((f) => f.rel);
    expect(both, 'đổi backHref sang parentHref ở PageHeader của các trang này').toEqual([]);
  });

  it('ChevronLeft chỉ được import ở các file trong danh sách cho phép', () => {
    const outside = files.filter((f) => importsChevronLeft(f.src) && !CHEVRON_LEFT_ALLOWED.includes(f.rel)).map((f) => f.rel);
    expect(outside, 'dùng BackLink làm lối lùi trang, hoặc thêm file vào CHEVRON_LEFT_ALLOWED kèm lý do').toEqual([]);
  });

  it('danh sách cho phép chỉ chứa file còn tồn tại và còn import ChevronLeft', () => {
    for (const rel of CHEVRON_LEFT_ALLOWED) {
      expect(existsSync(join(SRC, rel)), `${rel} không còn`).toBe(true);
      expect(importsChevronLeft(readFileSync(join(SRC, rel), 'utf8')), `${rel} không còn import ChevronLeft: bỏ khỏi danh sách`).toBe(true);
    }
  });

  it('bộ dò thật sự bắt được lỗi (thêm file dùng cả hai thì đỏ)', () => {
    const bad = `<BackLink href="/" crumbs={[{ label: 'A' }]}>x</BackLink>\n<PageHeader title="t" backHref="/" />`;
    expect(hasBackLinkWithCrumbs(bad) && hasPageHeaderBackHref(bad)).toBe(true);
    const ok = `<BackLink href="/" crumbs={[{ label: 'A' }]}>x</BackLink>\n<PageHeader title="t" parentHref="/" />`;
    expect(hasBackLinkWithCrumbs(ok) && hasPageHeaderBackHref(ok)).toBe(false);
    const multi = `<BackLink\n  href="/"\n  crumbs={[\n    { label: 'A' },\n  ]}\n>x</BackLink>\n<PageHeader\n  title="t"\n  backHref="/"\n/>`;
    expect(hasBackLinkWithCrumbs(multi) && hasPageHeaderBackHref(multi)).toBe(true);
    expect(importsChevronLeft(`import { Check, ChevronLeft } from 'lucide-react';`)).toBe(true);
    expect(importsChevronLeft(`import {\n  ChevronLeft,\n  X,\n} from 'lucide-react';`)).toBe(true);
    expect(importsChevronLeft(`import { ChevronLeftCircle } from 'lucide-react';`)).toBe(false);
  });
});
