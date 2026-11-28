import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { probeTapTargets } from './touch-probe';

/**
 * Kiểm toán vùng chạm toàn trang ở 360px (tubu-w58-01): đo MỌI điều khiển của cả trang (đầu trang, thân, thanh đáy, chân trang), khác các spec touch-ergonomics chỉ
 * dò phần `main`. Dùng `probeTapTargets` (vùng chạm thật tính cả `::after` giãn ra) nên cùng thước với các spec cũ.
 * Điều khiển dưới 44 × 44px không nằm trong `KNOWN_GAPS` làm đỏ ca; điều khiển nằm trong đó được liệt kê kèm tệp:dòng và lý do chưa sửa.
 * Đặt TOUCH_AUDIT_OUT=<thư mục> để ghi từng màn ra một tệp JSON (dữ liệu cho báo cáo wave).
 */
export const AUDIT_WIDTH = 360;
export const AUDIT_HEIGHT = 780;

export type AuditSide = 'web' | 'miniapp';

export interface KnownGap {
  side: AuditSide;
  /** Tên màn đúng như truyền vào `auditScreen`. */
  screen: string;
  /** Khớp dòng mô tả của `probeTapTargets` (thẻ, lớp, chữ). */
  match: RegExp;
  /** tệp:dòng của điều khiển gây ra. */
  at: string;
  why: string;
}

/** Vi phạm đã biết mà wave này cố ý không sửa (cần thiết kế lại hay nằm ngoài phạm vi). Rỗng khi mọi vi phạm đã sửa. */
export const KNOWN_GAPS: KnownGap[] = [];

export interface AuditResult {
  /** Số điều khiển bộ dò thật sự xét: nhìn thấy và không nằm trong `aria-hidden`/`inert`/`hidden` (bộ dò bỏ qua các điều khiển đó). Thấp hơn `MIN_CONTROLS` nghĩa là màn không dựng hay bị phủ, không phải "không có vi phạm". */
  controls: number;
  found: string[];
  unexpected: string[];
  known: Array<{ screen: string; at: string; why: string; line: string }>;
}

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const CONTROLS = 'button, a[href], [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], input:not([type="hidden"]), select, textarea';

/** Sàn số điều khiển được xét trên mỗi màn: màn dựng đủ (đầu trang, thân, thanh đáy) luôn có hơn thế nhiều. */
export const MIN_CONTROLS = 5;

async function countControls(page: Page): Promise<number> {
  return page.evaluate(
    (sel) =>
      Array.from(document.querySelectorAll(sel)).filter((el) => {
        if (el.closest('[aria-hidden="true"], [hidden], [inert], [data-probe-ignore]')) return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
      }).length,
    CONTROLS,
  );
}

/** Đường dẫn của URL hiện tại (bỏ `/` cuối, trừ gốc), để biết màn đo có đúng là màn đã mở hay bị chuyển hướng. */
export function pathnameOf(url: string): string {
  const p = new URL(url).pathname;
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/**
 * Đối chứng âm: chèn một nút 20 × 20px nổi trên trang trắng rồi chạy đúng bộ dò của kiểm toán. Bộ dò hỏng (không bắt được gì) thì ca "0 vi phạm" của mọi màn
 * thành vô nghĩa, nên mỗi spec chạy ca này một lần.
 */
export async function probeOnTinyButton(page: Page): Promise<string[]> {
  await page.setContent('<main style="height:600px"><button data-testid="audit-negative-control" style="position:fixed;top:200px;left:150px;width:20px;height:20px;padding:0;z-index:99999">x</button></main>');
  return probeTapTargets(page);
}

export async function auditScreen(page: Page, side: AuditSide, screen: string): Promise<AuditResult> {
  const controls = await countControls(page);
  const found = await probeTapTargets(page);
  const unexpected: string[] = [];
  const known: AuditResult['known'] = [];
  for (const line of found) {
    const gap = KNOWN_GAPS.find((g) => g.side === side && g.screen === screen && g.match.test(line));
    if (gap) known.push({ screen, at: gap.at, why: gap.why, line });
    else unexpected.push(line);
  }
  const out = process.env.TOUCH_AUDIT_OUT;
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, `${side}-${slug(screen)}.json`), JSON.stringify({ side, screen, width: AUDIT_WIDTH, controls, found, unexpected, known }, null, 2));
  }
  return { controls, found, unexpected, known };
}
