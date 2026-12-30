import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_FIXED_WIDTH_PX, darkSolidSurfaces, heavyDarkOverlays, oversizedWidths } from './mobile-surface-guard.scan';

describe('bộ dò (đúng và sai)', () => {
  it('bề rộng cố định: bắt w-screen và w-[N px] > 343; cho qua số nhỏ và w-full', () => {
    expect(oversizedWidths('<div className="w-screen" />')).toHaveLength(1);
    expect(oversizedWidths('<div className="a min-w-[720px] b" />')).toHaveLength(1);
    expect(oversizedWidths('<div className="w-[400px]" />')).toHaveLength(1);
    expect(oversizedWidths('<div className="w-[343px] min-w-[200px] w-full max-w-[640px]" />')).toEqual([]);
    expect(MAX_FIXED_WIDTH_PX).toBe(343);
  });
  it('nền tối đặc: bắt bg-stone-900, bg-black, hex tối; cho qua nền có độ trong suốt, nền sáng và bg-stone-90', () => {
    expect(darkSolidSurfaces('className="rounded bg-stone-900 p-4"')).toHaveLength(1);
    expect(darkSolidSurfaces('className="bg-black"')).toHaveLength(1);
    expect(darkSolidSurfaces('className="bg-[#0f172a]"')).toHaveLength(1);
    expect(darkSolidSurfaces('className="bg-stone-900/70 bg-stone-0 bg-stone-100 bg-stone-950/10"')).toEqual([]);
  });
  it('nền tối viết bằng token: bắt --color-bg-inverse; lớp phủ token từ 60% (scrim, sheet-scrim, lightbox) bị bắt, lightbox-control 40% cho qua', () => {
    expect(darkSolidSurfaces('className="bg-[var(--color-bg-inverse)] p-8"')).toHaveLength(1);
    expect(darkSolidSurfaces('className="bg-[color:var(--color-bg-inverse)]"')).toHaveLength(1);
    expect(darkSolidSurfaces('className="bg-[var(--color-bg-surface)]"')).toEqual([]);
    expect(heavyDarkOverlays('className="bg-[var(--color-bg-scrim)]"')).toHaveLength(1);
    expect(heavyDarkOverlays('className="bg-[var(--color-bg-sheet-scrim)] bg-[var(--color-bg-lightbox)]"')).toHaveLength(2);
    expect(heavyDarkOverlays('className="bg-[var(--color-bg-lightbox-control)] bg-[var(--color-bg-scrim-light)]"')).toEqual([]);
  });
  it('lớp phủ tối nặng: từ 60% trở lên; dưới 60% cho qua', () => {
    expect(heavyDarkOverlays('className="bg-black/80"')).toHaveLength(1);
    expect(heavyDarkOverlays('className="bg-stone-900/60"')).toHaveLength(1);
    expect(heavyDarkOverlays('className="bg-black/40 bg-stone-900/20"')).toEqual([]);
  });
});

const SRC = __dirname;
/** Cổng đối tác/nhân viên/quản trị không phải trang mua sắm của khách: bề mặt tối và bảng rộng là chủ ý. */
const NOT_SHOPPING = ['app/admin', 'components/admin', 'app/nhan-vien', 'app/merchant', 'app/dai-ly', 'app/ctv', 'app/chu-thuong-hieu', 'components/dealer', 'components/merchant', 'components/brand-owner', 'components/ctv'];

function tsx(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) tsx(p, out);
    else if (name.endsWith('.tsx') && !/\.spec\.tsx$/.test(name)) out.push(p);
  }
  return out;
}
const shopping = [...tsx(join(SRC, 'app')), ...tsx(join(SRC, 'components'))]
  .map((p) => ({ rel: relative(SRC, p).split(sep).join('/'), text: readFileSync(p, 'utf8') }))
  .filter((f) => !NOT_SHOPPING.some((d) => f.rel === d || f.rel.startsWith(`${d}/`)));

/** Ngoại lệ có lý do. Thêm chỗ mới mà không có lý do thì spec đỏ. */
const WIDTH_OK: Record<string, string> = {
  'components/settlement-table.tsx': 'bảng đối soát nằm trong ScrollRegion cuộn ngang, không làm trang tràn',
};
const DARK_OK: Record<string, string> = {
  'app/gio-hang/cart-page.tsx': 'thanh toast "Hoàn tác" nổi 1 dòng, không phải mảng nền của trang',
  'app/tai-khoan/yeu-thich/quick-add.tsx': 'thanh toast "Đã thêm vào giỏ" nổi 1 dòng, không phải mảng nền của trang',
  'app/san-pham/[slug]/product-reviews.tsx': 'ô thumbnail video đánh giá 64px: nền tối là khung video, không phải mảng nền của trang',
  'app/san-pham/[slug]/review-video-upload.tsx': 'khung xem trước video: nền tối là khung phát, không phải mảng nền của trang',
  'app/thanh-toan/bank-transfer-panel.tsx': 'toast "Đã sao chép" nổi 1 dòng, không phải mảng nền của trang',
  'components/refill/repurchase-due-card.tsx': 'thanh nhắc mua lại nổi 1 dòng ở đáy, không phải mảng nền của trang',
  'components/reorder/subscription-suggestion.tsx': 'toast nổi 1 dòng ở đáy, không phải mảng nền của trang',
  'components/review-media-lightbox.tsx': 'khung phát video trong lightbox, không phải mảng nền của trang',
  'components/recycle/recycle-scan.tsx': 'khung camera quét mã: nền tối là khung hình camera, không phải mảng nền của trang',
  'components/route-notice.tsx': 'toast báo lý do nổi ở đáy, tự tắt, không phải mảng nền của trang',
};
const OVERLAY_OK: Record<string, string> = {
  'components/product-gallery.tsx': 'chip đếm ảnh nhỏ góc dưới ảnh, chữ trắng trên nền 70% để đọc được',
  'components/evidence-upload.tsx': 'nút xoá tròn 20px trên ảnh xem trước',
  'components/community/image-upload.tsx': 'nút xoá tròn 20px trên ảnh xem trước',
};

describe('trang mua sắm công khai: sáng và không tràn (khuôn Grab/Be)', () => {
  it('có tệp để quét (spec không rỗng)', () => {
    expect(shopping.length).toBeGreaterThan(100);
  });
  it('không có phần tử cố định rộng hơn điện thoại (w-screen, w-[N px] > 343) ngoài danh sách có lý do', () => {
    const bad = shopping.filter((f) => !(f.rel in WIDTH_OK)).flatMap((f) => oversizedWidths(f.text).map((h) => `${f.rel}:${h.line} ${h.text}`));
    expect(bad).toEqual([]);
  });
  it('không có mảng nền tối đặc ở trang của khách ngoài danh sách có lý do', () => {
    const bad = shopping.filter((f) => !(f.rel in DARK_OK)).flatMap((f) => darkSolidSurfaces(f.text).map((h) => `${f.rel}:${h.line} ${h.text}`));
    expect(bad).toEqual([]);
  });
  it('không có lớp phủ tối nặng (đen/xám đậm từ 60%) ngoài danh sách có lý do', () => {
    const bad = shopping.filter((f) => !(f.rel in OVERLAY_OK)).flatMap((f) => heavyDarkOverlays(f.text).map((h) => `${f.rel}:${h.line} ${h.text}`));
    expect(bad).toEqual([]);
  });
  it('danh sách ngoại lệ không giữ tệp đã hết vi phạm', () => {
    const find = (rel: string) => shopping.find((f) => f.rel === rel)?.text ?? '';
    expect(Object.keys(WIDTH_OK).filter((r) => oversizedWidths(find(r)).length === 0)).toEqual([]);
    expect(Object.keys(DARK_OK).filter((r) => darkSolidSurfaces(find(r)).length === 0)).toEqual([]);
    expect(Object.keys(OVERLAY_OK).filter((r) => heavyDarkOverlays(find(r)).length === 0)).toEqual([]);
  });
});
