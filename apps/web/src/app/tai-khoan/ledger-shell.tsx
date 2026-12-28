import { PageHeader } from '@/components/ui/page-header';
import { PAGE_WIDE } from '@/lib/page-frame';

/** Khung chung của các trang sổ cái trong tài khoản (Điểm Xanh, Ví Tubu). */
export function LedgerShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className={`${PAGE_WIDE} py-6 max-md:pt-0 tabular-nums`}>
      <PageHeader title={title} backHref="/tai-khoan" backLabel="Tài khoản" />
      <div className="mt-4">{children}</div>
    </main>
  );
}

/** Một dòng số tiền/số điểm có dấu: dấu trừ typographic (−) cho khoản ra, + cho khoản vào. */
export function SignedAmount({ delta, text }: { delta: number; text: string }) {
  return (
    <span className={`font-semibold tabular-nums ${delta > 0 ? 'text-success-fg' : 'text-[color:var(--color-text-primary)]'}`}>
      {delta > 0 ? '+' : '−'}
      {text}
    </span>
  );
}
