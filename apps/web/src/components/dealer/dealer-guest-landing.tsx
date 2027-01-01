import Link from 'next/link';
import { Award, ClipboardList, ShieldCheck, Store } from 'lucide-react';
import { dealerReviewLine } from '@tubutree/app-core/dealer-apply-copy';
import { applyPitch } from '@/lib/dealer-view';
import { ui } from '@/lib/guest-ui';
import { loginHref } from '@/lib/return-to';

const DEALER_PILLARS = [
  { Icon: Award, title: 'Chiết khấu sỉ theo bậc rõ ràng' },
  { Icon: ShieldCheck, title: 'Hạn mức công nợ & thưởng doanh số quý' },
  { Icon: ClipboardList, title: 'Lưu mẫu đơn & đặt sỉ siêu tốc' },
] as const;

const DEALER_STEPS = [
  { step: '01', title: 'Đăng nhập tài khoản Tubu Tree', body: null },
  {
    step: '02',
    title: 'Gửi thông tin đơn vị kinh doanh',
    body: 'Điền tên Gian hàng hoặc doanh nghiệp, địa chỉ nhận hàng và ảnh CCCD hai mặt của người đại diện.',
  },
  { step: '03', title: 'Duyệt nhanh & mở bảng giá sỉ', body: null },
] as const;

const LIST_CARD =
  'grid divide-y divide-[var(--color-border-subtle)] rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] [box-shadow:var(--elevation-1)] md:grid-cols-3 md:divide-x md:divide-y-0';

/**
 * Màn giới thiệu Kênh đại lý cho khách chưa đăng nhập. Không hook, không 'use client': trang `/dai-ly` dựng nó ở máy chủ với chiết khấu tối đa
 * và giờ duyệt lấy từ cấu hình công khai, nên HTML đầu đã có nội dung thật (không khung chờ đăng nhập). Số thiếu (API lỗi, API cũ) thì câu nói chung.
 */
export function DealerGuestLanding({ maxDiscountPct, reviewHours, orderingPaused = false }: { maxDiscountPct: number | null; reviewHours: number | null; orderingPaused?: boolean }) {
  return (
    <div className="space-y-6" data-testid="dealer-guest-landing">
      <section className="rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-6 [box-shadow:var(--elevation-1)]">
        <div className="inline-flex items-center gap-2 rounded-pill bg-[var(--color-bg-subtle)] px-3 py-1 text-xs font-semibold tracking-wider text-[var(--color-text-brand)]">
          <Store className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ĐỐI TÁC B2B · PHÂN PHỐI CHÍNH HÃNG
        </div>
        <h2 className="mt-3 font-display text-2xl font-semibold leading-snug text-[var(--color-text-primary)]">
          Nhập sỉ hệ sinh thái tiêu dùng xanh Việt Nam với đặc quyền Đại lý Tubu Tree
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--color-text-secondary)]">
          {applyPitch(maxDiscountPct, orderingPaused)} {dealerReviewLine(reviewHours)}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Link href={loginHref('/dai-ly')} className={ui.btnPrimary}>
            Đăng nhập để đăng ký Đại lý
          </Link>
          <Link href="/ctv" className={ui.btnSecondary}>
            Xem kênh Cộng tác viên (0đ vốn)
          </Link>
        </div>
      </section>

      <section aria-label="Đặc quyền Đại lý">
        <h2 className={`${ui.sectionTitle} mb-3`}>Đặc quyền dành riêng cho Đại lý sỉ</h2>
        <div data-testid="dealer-pillars" className={LIST_CARD}>
          {DEALER_PILLARS.map(({ Icon, title }) => (
            <div key={title} className="flex items-center gap-3 px-4 py-3">
              <span className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-control bg-[var(--color-bg-subtle)] text-[var(--color-text-brand)]">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <h3 className="font-display text-base font-semibold text-[var(--color-text-primary)]">{orderingPaused ? title.replace(' & đặt sỉ siêu tốc', '') : title}</h3>
            </div>
          ))}
        </div>
      </section>

      <section aria-label="Quy trình mở tài khoản đại lý">
        <h2 className={`${ui.sectionTitle} mb-3`}>Quy trình 3 bước mở tài khoản Đại lý</h2>
        <div data-testid="dealer-steps" className={LIST_CARD}>
          {DEALER_STEPS.map((s) => (
            <div key={s.step} className="flex items-center gap-3 px-4 py-3">
              <span className="shrink-0 font-display text-xs font-semibold tracking-widest text-[var(--color-text-brand)]">
                BƯỚC {s.step}
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">{s.title}</h3>
                {s.body ? <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-secondary)]">{s.body}</p> : null}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Đọc chiết khấu tối đa và giờ duyệt từ cấu hình công khai (kiểu `unknown` vì đến từ máy chủ); sai kiểu thì null. */
export function dealerLandingNumbers(config: unknown): { maxDiscountPct: number | null; reviewHours: number | null; orderingPaused?: boolean } {
  const c = config as { dealer?: { maxDiscountPct?: unknown; reviewHours?: unknown }; orderingPaused?: unknown } | null | undefined;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  return { maxDiscountPct: num(c?.dealer?.maxDiscountPct), reviewHours: num(c?.dealer?.reviewHours), ...(c?.orderingPaused === true ? { orderingPaused: true } : {}) };
}
